import crypto from 'crypto';
import WebSocket from 'ws';
import {
  AuthClientboundCode,
  AuthResponseCode,
  AuthServerboundCode,
  BinaryReader,
  DataClientboundCode,
  DataServerboundCode,
  WireRegister,
  decodePacketHeader,
  encodePacket,
  macStringToBigInt,
} from '../src/protocol/refrigeratorProtocol';
import {
  ControlMode,
  REGISTER_MAP,
  RegisterAddr,
  decodeRegisterValue,
  encodeRegisterValue,
} from '../src/protocol/registerMap';

export interface PlantPreset {
  mac: string;
  name: string;
  firmwareVersion: string;
  initialTemp: number;
  setpointTemp: number;
  ambientTemp: number;
  thermalMass: number; // higher = slower response
  coolingCapacityWatts: number;
  heatLeakCoeff: number; // W / °C
  initialHeatLoadWatts: number;
  kp: number;
  ki: number;
  kd: number;
  mode: ControlMode;
}

export class VirtualEsp32Plant {
  private ws: WebSocket | null = null;
  private state: 0 | 1 = 0;
  private subscribed = false;
  private tickTimer: NodeJS.Timeout | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  // Physical state variables
  private cabinetTemp: number;
  private evapTemp: number;
  private returnTemp: number;
  private ambientTemp: number;
  private setpointTemp: number;
  private valveOutput: number = 35; // 0..100 %
  private manualValveCmd: number = 35;
  private mode: ControlMode;
  private kp: number;
  private ki: number;
  private kd: number;
  private deadband: number = 0.2;
  private derivativeTau: number = 2.0;
  private heatLoadWatts: number;

  private systemRun: boolean = true;
  private defrostActive: boolean = false;
  private antiWindup: boolean = true;
  private highTempAlarm: boolean = false;

  // PID internal state
  private integralTerm: number = 25;
  private filteredDerivative: number = 0;
  private prevTemp: number;
  private pTerm: number = 0;
  private iTerm: number = 25;
  private dTerm: number = 0;
  private compressorLoad: number = 40;

  // Last transmitted wire registers for delta detection
  private lastSentWire: Map<number, WireRegister> = new Map();
  private tickCount = 0;

  constructor(
    private wsUrl: string,
    private preset: PlantPreset,
    private secretKey: Buffer
  ) {
    this.cabinetTemp = preset.initialTemp;
    this.prevTemp = preset.initialTemp;
    this.evapTemp = preset.initialTemp - 6;
    this.returnTemp = preset.initialTemp + 1.5;
    this.ambientTemp = preset.ambientTemp;
    this.setpointTemp = preset.setpointTemp;
    this.mode = preset.mode;
    this.kp = preset.kp;
    this.ki = preset.ki;
    this.kd = preset.kd;
    this.heatLoadWatts = preset.initialHeatLoadWatts;
  }

  start(): void {
    this.stopped = false;
    this.connect();
    // Run physics loop continuously at 500ms (2 Hz)
    if (!this.tickTimer) {
      this.tickTimer = setInterval(() => this.stepPhysics(0.5), 500);
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  private connect(): void {
    if (this.stopped) return;
    this.state = 0;
    this.subscribed = false;

    const ws = new WebSocket(this.wsUrl);
    ws.binaryType = 'nodebuffer';
    this.ws = ws;

    ws.on('open', () => {
      // Send 0x00 Protocol version (Device Type = 0 ESP32)
      const pkt = encodePacket(AuthServerboundCode.PROTOCOL_VERSION, (w) => {
        w.writeUint8(0x00); // v1
        w.writeUint8(0x00); // Device Type 0 = ESP32
        w.writeUint64BE(macStringToBigInt(this.preset.mac));
        w.writeString(this.preset.firmwareVersion);
      });
      ws.send(pkt);
    });

    ws.on('message', (data: Buffer) => {
      try {
        const bytes = new Uint8Array(data);
        const header = decodePacketHeader(bytes);
        this.handlePacket(header.code, header.payload);
      } catch (err) {
        console.error(`[ESP32 ${this.preset.name}] packet error:`, err);
      }
    });

    ws.on('close', () => {
      this.ws = null;
      this.subscribed = false;
      if (!this.stopped) {
        this.reconnectTimer = setTimeout(() => this.connect(), 2000);
      }
    });

    ws.on('error', () => {
      // Handled by close
    });
  }

  private handlePacket(code: number, payload: Uint8Array): void {
    const reader = new BinaryReader(payload);

    if (this.state === 0) {
      if (code === AuthClientboundCode.CHALLENGE) {
        const nonce = reader.readBytes(16);
        const hmac = crypto.createHmac('sha256', this.secretKey).update(nonce).digest();
        const resp = encodePacket(AuthServerboundCode.CHALLENGE_RESPONSE, (w) => {
          w.writeBytes(new Uint8Array(hmac));
        });
        this.ws?.send(resp);
      } else if (code === AuthClientboundCode.AUTH_RESPONSE) {
        const authCode = reader.readUint8();
        if (authCode === AuthResponseCode.SUCCESS) {
          this.state = 1;
        }
      }
      return;
    }

    // State 1 = data
    switch (code) {
      case DataClientboundCode.SUBSCRIBE_RELAY: {
        this.subscribed = true;
        this.sendFullDump();
        break;
      }
      case DataClientboundCode.UNSUBSCRIBE_RELAY: {
        this.subscribed = false;
        break;
      }
      case DataClientboundCode.WRITE_RELAY: {
        const regs = reader.readRegisterArray();
        const succeeded: WireRegister[] = [];
        const failed: WireRegister[] = [];

        for (const reg of regs) {
          const ok = this.applyRegisterWrite(reg);
          if (ok) {
            succeeded.push(this.readSingleRegister(reg.address) ?? reg);
          } else {
            failed.push(reg);
          }
        }

        const resp = encodePacket(DataServerboundCode.WRITE_RESPONSE, (w) => {
          w.writeRegisterArray(succeeded);
          w.writeRegisterArray(failed);
        });
        this.ws?.send(resp);

        if (this.subscribed && succeeded.length > 0) {
          this.sendDelta();
        }
        break;
      }
      case DataClientboundCode.OTA_RELAY: {
        const version = reader.readString();
        const _url = reader.readString();
        // Simulate fast firmware flash and reconnect with new version
        this.preset.firmwareVersion = version;
        this.ws?.close();
        break;
      }
    }
  }

  private applyRegisterWrite(reg: WireRegister): boolean {
    const meta = REGISTER_MAP[reg.address];
    if (!meta || !meta.writable) return false;
    const val = decodeRegisterValue(reg.value, meta);

    switch (reg.address) {
      case RegisterAddr.SETPOINT_TEMP:
        this.setpointTemp = Math.max(-45, Math.min(30, val));
        return true;
      case RegisterAddr.MANUAL_VALVE_CMD:
        this.manualValveCmd = Math.max(0, Math.min(100, val));
        return true;
      case RegisterAddr.CONTROL_MODE: {
        const nextMode = Math.max(0, Math.min(3, Math.round(val))) as ControlMode;
        // Bumpless transfer when entering Auto PID from Manual
        if (this.mode === 0 && nextMode !== 0) {
          this.integralTerm = this.valveOutput;
          this.iTerm = this.valveOutput;
          this.filteredDerivative = 0;
        }
        if (this.mode !== 0 && nextMode === 0) {
          this.manualValveCmd = Number(this.valveOutput.toFixed(1));
        }
        this.mode = nextMode;
        return true;
      }
      case RegisterAddr.PID_KP:
        this.kp = Math.max(0, Math.min(100, val));
        return true;
      case RegisterAddr.PID_KI:
        this.ki = Math.max(0, Math.min(5, val));
        return true;
      case RegisterAddr.PID_KD:
        this.kd = Math.max(0, Math.min(200, val));
        return true;
      case RegisterAddr.DEADBAND:
        this.deadband = Math.max(0, Math.min(5, val));
        return true;
      case RegisterAddr.DERIVATIVE_TAU:
        this.derivativeTau = Math.max(0.2, Math.min(30, val));
        return true;
      case RegisterAddr.HEAT_LOAD_WATTS:
        this.heatLoadWatts = Math.max(0, Math.min(5000, val));
        return true;
      case RegisterAddr.COIL_SYSTEM_RUN:
        this.systemRun = val === 1;
        return true;
      case RegisterAddr.COIL_DEFROST:
        this.defrostActive = val === 1;
        return true;
      case RegisterAddr.COIL_ANTI_WINDUP:
        this.antiWindup = val === 1;
        return true;
      default:
        return false;
    }
  }

  private stepPhysics(dt: number): void {
    this.tickCount += 1;

    // Subtle ambient sinusoidal drift
    const ambientWave = Math.sin(this.tickCount * 0.015) * 0.35;
    this.ambientTemp = this.preset.ambientTemp + ambientWave;

    // Error: positive when cabinet is warmer than setpoint -> need more cooling valve opening!
    const error = this.cabinetTemp - this.setpointTemp;

    let targetValve = 0;

    if (!this.systemRun || this.defrostActive) {
      targetValve = 0;
      this.pTerm = 0;
      this.dTerm = 0;
      // Hold integral during defrost so recovery is smooth
      if (!this.systemRun) {
        this.integralTerm = 0;
        this.iTerm = 0;
      }
    } else if (this.mode === 0) {
      // Manual Valve Control
      targetValve = this.manualValveCmd;
      this.pTerm = 0;
      this.iTerm = this.manualValveCmd;
      this.dTerm = 0;
      this.integralTerm = this.manualValveCmd; // bumpless tracking
    } else {
      // Auto PID modes (1 = Standard, 2 = Cascade, 3 = Eco Hold)
      let effectiveKp = this.kp;
      let effectiveKi = this.ki;
      let effectiveKd = this.kd;

      if (this.mode === 2) {
        // Cascade pull-down: boost gain when error is large, tighten damping near setpoint
        const boost = Math.abs(error) > 3.0 ? 1.35 : 1.0;
        effectiveKp *= boost;
        effectiveKi *= Math.abs(error) > 5.0 ? 0.65 : 1.1;
      } else if (this.mode === 3) {
        // Eco trim: deadband zone freezes actuator hunting
        if (Math.abs(error) <= this.deadband) {
          effectiveKp *= 0.25;
          effectiveKi *= 0.2;
        }
      }

      const deadbandError =
        this.mode === 3 && Math.abs(error) < this.deadband
          ? 0
          : error;

      this.pTerm = effectiveKp * deadbandError;

      // Filtered derivative on PV (-dPV/dt to avoid derivative kick on setpoint steps!)
      const dPvDt = (this.cabinetTemp - this.prevTemp) / dt;
      const alpha = dt / (this.derivativeTau + dt);
      this.filteredDerivative =
        this.filteredDerivative + alpha * (dPvDt - this.filteredDerivative);
      this.dTerm = effectiveKd * this.filteredDerivative;

      // Tentative integral update
      const candidateIntegral = this.integralTerm + effectiveKi * deadbandError * dt;
      const rawOutput = this.pTerm + candidateIntegral + this.dTerm;

      if (this.antiWindup) {
        // Conditional integration anti-windup clamping
        if ((rawOutput > 100 && deadbandError > 0) || (rawOutput < 0 && deadbandError < 0)) {
          // Freeze integral to prevent windup
        } else {
          this.integralTerm = Math.max(-20, Math.min(110, candidateIntegral));
        }
      } else {
        this.integralTerm = Math.max(-100, Math.min(200, candidateIntegral));
      }

      this.iTerm = this.integralTerm;
      targetValve = Math.max(0, Math.min(100, this.pTerm + this.iTerm + this.dTerm));
    }

    this.prevTemp = this.cabinetTemp;

    // Valve actuator slew rate dynamics (realistic EEV stepper response)
    const maxSlewPerSec = this.mode === 3 ? 12 : 28; // % per second
    const maxStep = maxSlewPerSec * dt;
    const diff = targetValve - this.valveOutput;
    if (Math.abs(diff) <= maxStep) {
      this.valveOutput = targetValve;
    } else {
      this.valveOutput += Math.sign(diff) * maxStep;
    }

    // Compressor tracks valve demand smoothly
    const targetComp = !this.systemRun || this.defrostActive ? 0 : Math.min(100, 15 + this.valveOutput * 0.85);
    this.compressorLoad += (targetComp - this.compressorLoad) * (dt / 3.5);

    // Evaporator coil thermodynamics
    const targetEvap = this.defrostActive
      ? 8.5
      : !this.systemRun
      ? this.cabinetTemp
      : this.cabinetTemp - (this.valveOutput / 100) * 16.5 - 1.5;
    this.evapTemp += (targetEvap - this.evapTemp) * (dt / 4.5);

    // Thermal energy balance in cabinet (W)
    const coolingWatts =
      !this.systemRun || this.defrostActive
        ? 0
        : this.preset.coolingCapacityWatts * Math.pow(this.valveOutput / 100, 0.88);
    const defrostWatts = this.defrostActive ? 950 : 0;
    const leakWatts = (this.ambientTemp - this.cabinetTemp) * this.preset.heatLeakCoeff;
    const netHeatWatts = leakWatts + this.heatLoadWatts + defrostWatts - coolingWatts;

    // dT/dt = netHeatWatts / thermalMass (J/°C)
    const sensorNoise = (Math.random() - 0.5) * 0.025;
    this.cabinetTemp += (netHeatWatts / this.preset.thermalMass) * dt + sensorNoise * 0.25;
    this.returnTemp = this.cabinetTemp + 1.8 - (this.valveOutput / 100) * 1.4;

    // High temp alarm if > +4.5 °C above setpoint when running
    this.highTempAlarm = this.systemRun && !this.defrostActive && this.cabinetTemp - this.setpointTemp > 4.5;

    if (this.subscribed && this.state === 1) {
      this.sendDelta();
    }
  }

  private getAllRegisters(): WireRegister[] {
    const entries: Array<[number, number]> = [
      [RegisterAddr.PROCESS_TEMP, this.cabinetTemp],
      [RegisterAddr.SETPOINT_TEMP, this.setpointTemp],
      [RegisterAddr.VALVE_OUTPUT, this.valveOutput],
      [RegisterAddr.MANUAL_VALVE_CMD, this.manualValveCmd],
      [RegisterAddr.CONTROL_MODE, this.mode],
      [RegisterAddr.PID_KP, this.kp],
      [RegisterAddr.PID_KI, this.ki],
      [RegisterAddr.PID_KD, this.kd],
      [RegisterAddr.EVAP_COIL_TEMP, this.evapTemp],
      [RegisterAddr.RETURN_TEMP, this.returnTemp],
      [RegisterAddr.AMBIENT_TEMP, this.ambientTemp],
      [RegisterAddr.COMPRESSOR_LOAD, this.compressorLoad],
      [RegisterAddr.PID_P_TERM, this.pTerm],
      [RegisterAddr.PID_I_TERM, this.iTerm],
      [RegisterAddr.PID_D_TERM, this.dTerm],
      [RegisterAddr.DEADBAND, this.deadband],
      [RegisterAddr.DERIVATIVE_TAU, this.derivativeTau],
      [RegisterAddr.HEAT_LOAD_WATTS, this.heatLoadWatts],
      [RegisterAddr.COIL_SYSTEM_RUN, this.systemRun ? 1 : 0],
      [RegisterAddr.COIL_DEFROST, this.defrostActive ? 1 : 0],
      [RegisterAddr.COIL_ANTI_WINDUP, this.antiWindup ? 1 : 0],
      [RegisterAddr.COIL_HIGH_TEMP_ALARM, this.highTempAlarm ? 1 : 0],
    ];

    return entries.map(([addr, val]) => encodeRegisterValue(val, REGISTER_MAP[addr]));
  }

  private readSingleRegister(addr: number): WireRegister | null {
    const all = this.getAllRegisters();
    return all.find((r) => r.address === addr) ?? null;
  }

  private sendFullDump(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const regs = this.getAllRegisters();
    this.lastSentWire.clear();
    for (const r of regs) {
      this.lastSentWire.set(r.address, r);
    }
    const pkt = encodePacket(DataServerboundCode.SENSOR_DUMP, (w) => {
      w.writeRegisterArray(regs);
    });
    this.ws.send(pkt);
  }

  private sendDelta(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const regs = this.getAllRegisters();
    const changed: WireRegister[] = [];
    for (const r of regs) {
      const prev = this.lastSentWire.get(r.address);
      if (!prev || prev.value !== r.value || prev.isDigital !== r.isDigital) {
        changed.push(r);
        this.lastSentWire.set(r.address, r);
      }
    }
    if (changed.length === 0) return;
    const pkt = encodePacket(DataServerboundCode.SENSOR_DELTA, (w) => {
      w.writeRegisterArray(changed);
    });
    this.ws.send(pkt);
  }
}
