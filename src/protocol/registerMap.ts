import { WireRegister } from './refrigeratorProtocol';

export const RegisterAddr = {
  PROCESS_TEMP: 0x0001,       // signed int16 * 0.01 °C (PV)
  SETPOINT_TEMP: 0x0002,      // signed int16 * 0.01 °C (SP) [R/W]
  VALVE_OUTPUT: 0x0003,       // uint16 * 0.1 % (OP)
  MANUAL_VALVE_CMD: 0x0004,   // uint16 * 0.1 % [R/W]
  CONTROL_MODE: 0x0005,       // uint16: 0=Manual, 1=Auto PID Std, 2=Auto PID Cascade, 3=Auto PID Eco [R/W]
  PID_KP: 0x0006,             // uint16 * 0.01 [R/W]
  PID_KI: 0x0007,             // uint16 * 0.001 [R/W]
  PID_KD: 0x0008,             // uint16 * 0.01 [R/W]
  EVAP_COIL_TEMP: 0x0009,     // signed int16 * 0.01 °C
  RETURN_TEMP: 0x000a,        // signed int16 * 0.01 °C
  AMBIENT_TEMP: 0x000b,       // signed int16 * 0.01 °C
  COMPRESSOR_LOAD: 0x000c,    // uint16 * 0.1 %
  PID_P_TERM: 0x000d,         // signed int16 * 0.1 %
  PID_I_TERM: 0x000e,         // signed int16 * 0.1 %
  PID_D_TERM: 0x000f,         // signed int16 * 0.1 %
  DEADBAND: 0x0010,           // uint16 * 0.01 °C [R/W]
  DERIVATIVE_TAU: 0x0011,     // uint16 * 0.1 s [R/W]
  HEAT_LOAD_WATTS: 0x0012,    // uint16 * 1 W [R/W]
  COIL_SYSTEM_RUN: 0x0100,    // digital coil: 0=Standby, 1=Running [R/W]
  COIL_DEFROST: 0x0101,       // digital coil: 0=Normal, 1=Defrost [R/W]
  COIL_ANTI_WINDUP: 0x0102,   // digital coil: 0=Off, 1=On [R/W]
  COIL_HIGH_TEMP_ALARM: 0x0103, // digital coil: 0=Clear, 1=Alarm
} as const;

export type ControlMode = 0 | 1 | 2 | 3;

export const CONTROL_MODE_INFO: Record<ControlMode, { label: string; short: string; description: string }> = {
  0: {
    label: 'Manual Valve Control',
    short: 'Manual Valve',
    description: 'Direct open-loop expansion valve positioning (0.0%–100.0%). PID loop suspended.',
  },
  1: {
    label: 'Auto PID · Standard Loop',
    short: 'PID Standard',
    description: 'Balanced industrial PID loop with anti-windup clamping for steady chamber hold.',
  },
  2: {
    label: 'Auto PID · Cascade Pull-Down',
    short: 'PID Cascade',
    description: 'Aggressive evaporator-coupled gain scheduling for rapid batch pull-down.',
  },
  3: {
    label: 'Auto PID · Eco Trim Hold',
    short: 'PID Eco Hold',
    description: 'Low-hunting trim mode with deadband hysteresis to minimize valve actuator wear.',
  },
};

export interface RegisterMetadata {
  address: number;
  name: string;
  unit: string;
  isDigital: boolean;
  signed: boolean;
  scale: number;
  decimals: number;
  writable: boolean;
}

export const REGISTER_MAP: Record<number, RegisterMetadata> = {
  [RegisterAddr.PROCESS_TEMP]: {
    address: RegisterAddr.PROCESS_TEMP,
    name: 'Cabinet Process Temp (PV)',
    unit: '°C',
    isDigital: false,
    signed: true,
    scale: 0.01,
    decimals: 2,
    writable: false,
  },
  [RegisterAddr.SETPOINT_TEMP]: {
    address: RegisterAddr.SETPOINT_TEMP,
    name: 'Target Setpoint (SP)',
    unit: '°C',
    isDigital: false,
    signed: true,
    scale: 0.01,
    decimals: 2,
    writable: true,
  },
  [RegisterAddr.VALVE_OUTPUT]: {
    address: RegisterAddr.VALVE_OUTPUT,
    name: 'EEV Valve Opening (OP)',
    unit: '%',
    isDigital: false,
    signed: false,
    scale: 0.1,
    decimals: 1,
    writable: false,
  },
  [RegisterAddr.MANUAL_VALVE_CMD]: {
    address: RegisterAddr.MANUAL_VALVE_CMD,
    name: 'Manual Valve Command',
    unit: '%',
    isDigital: false,
    signed: false,
    scale: 0.1,
    decimals: 1,
    writable: true,
  },
  [RegisterAddr.CONTROL_MODE]: {
    address: RegisterAddr.CONTROL_MODE,
    name: 'Loop Control Mode',
    unit: 'mode',
    isDigital: false,
    signed: false,
    scale: 1,
    decimals: 0,
    writable: true,
  },
  [RegisterAddr.PID_KP]: {
    address: RegisterAddr.PID_KP,
    name: 'Proportional Gain (Kp)',
    unit: '%/°C',
    isDigital: false,
    signed: false,
    scale: 0.01,
    decimals: 2,
    writable: true,
  },
  [RegisterAddr.PID_KI]: {
    address: RegisterAddr.PID_KI,
    name: 'Integral Gain (Ki)',
    unit: '1/s',
    isDigital: false,
    signed: false,
    scale: 0.001,
    decimals: 3,
    writable: true,
  },
  [RegisterAddr.PID_KD]: {
    address: RegisterAddr.PID_KD,
    name: 'Derivative Gain (Kd)',
    unit: 's',
    isDigital: false,
    signed: false,
    scale: 0.01,
    decimals: 2,
    writable: true,
  },
  [RegisterAddr.EVAP_COIL_TEMP]: {
    address: RegisterAddr.EVAP_COIL_TEMP,
    name: 'Evaporator Coil Temp',
    unit: '°C',
    isDigital: false,
    signed: true,
    scale: 0.01,
    decimals: 2,
    writable: false,
  },
  [RegisterAddr.RETURN_TEMP]: {
    address: RegisterAddr.RETURN_TEMP,
    name: 'Suction Return Temp',
    unit: '°C',
    isDigital: false,
    signed: true,
    scale: 0.01,
    decimals: 2,
    writable: false,
  },
  [RegisterAddr.AMBIENT_TEMP]: {
    address: RegisterAddr.AMBIENT_TEMP,
    name: 'Ambient / Condenser Temp',
    unit: '°C',
    isDigital: false,
    signed: true,
    scale: 0.01,
    decimals: 2,
    writable: false,
  },
  [RegisterAddr.COMPRESSOR_LOAD]: {
    address: RegisterAddr.COMPRESSOR_LOAD,
    name: 'Compressor Load',
    unit: '%',
    isDigital: false,
    signed: false,
    scale: 0.1,
    decimals: 1,
    writable: false,
  },
  [RegisterAddr.PID_P_TERM]: {
    address: RegisterAddr.PID_P_TERM,
    name: 'PID P-Term Output',
    unit: '%',
    isDigital: false,
    signed: true,
    scale: 0.1,
    decimals: 1,
    writable: false,
  },
  [RegisterAddr.PID_I_TERM]: {
    address: RegisterAddr.PID_I_TERM,
    name: 'PID I-Term Output',
    unit: '%',
    isDigital: false,
    signed: true,
    scale: 0.1,
    decimals: 1,
    writable: false,
  },
  [RegisterAddr.PID_D_TERM]: {
    address: RegisterAddr.PID_D_TERM,
    name: 'PID D-Term Output',
    unit: '%',
    isDigital: false,
    signed: true,
    scale: 0.1,
    decimals: 1,
    writable: false,
  },
  [RegisterAddr.DEADBAND]: {
    address: RegisterAddr.DEADBAND,
    name: 'Control Deadband',
    unit: '°C',
    isDigital: false,
    signed: false,
    scale: 0.01,
    decimals: 2,
    writable: true,
  },
  [RegisterAddr.DERIVATIVE_TAU]: {
    address: RegisterAddr.DERIVATIVE_TAU,
    name: 'Derivative Filter Tau',
    unit: 's',
    isDigital: false,
    signed: false,
    scale: 0.1,
    decimals: 1,
    writable: true,
  },
  [RegisterAddr.HEAT_LOAD_WATTS]: {
    address: RegisterAddr.HEAT_LOAD_WATTS,
    name: 'Thermal Load Disturbance',
    unit: 'W',
    isDigital: false,
    signed: false,
    scale: 1,
    decimals: 0,
    writable: true,
  },
  [RegisterAddr.COIL_SYSTEM_RUN]: {
    address: RegisterAddr.COIL_SYSTEM_RUN,
    name: 'System Run Enable',
    unit: 'coil',
    isDigital: true,
    signed: false,
    scale: 1,
    decimals: 0,
    writable: true,
  },
  [RegisterAddr.COIL_DEFROST]: {
    address: RegisterAddr.COIL_DEFROST,
    name: 'Defrost Cycle Active',
    unit: 'coil',
    isDigital: true,
    signed: false,
    scale: 1,
    decimals: 0,
    writable: true,
  },
  [RegisterAddr.COIL_ANTI_WINDUP]: {
    address: RegisterAddr.COIL_ANTI_WINDUP,
    name: 'Anti-Windup Clamping',
    unit: 'coil',
    isDigital: true,
    signed: false,
    scale: 1,
    decimals: 0,
    writable: true,
  },
  [RegisterAddr.COIL_HIGH_TEMP_ALARM]: {
    address: RegisterAddr.COIL_HIGH_TEMP_ALARM,
    name: 'High Temp Deviation Alarm',
    unit: 'coil',
    isDigital: true,
    signed: false,
    scale: 1,
    decimals: 0,
    writable: false,
  },
};

export function decodeRegisterValue(rawValue: number, meta: RegisterMetadata): number {
  if (meta.isDigital) {
    return rawValue ? 1 : 0;
  }
  const intVal = meta.signed && rawValue > 0x7fff ? rawValue - 0x10000 : rawValue;
  return Number((intVal * meta.scale).toFixed(meta.decimals));
}

export function encodeRegisterValue(physicalValue: number, meta: RegisterMetadata): WireRegister {
  if (meta.isDigital) {
    return {
      address: meta.address,
      isDigital: true,
      value: physicalValue ? 1 : 0,
    };
  }
  const scaled = Math.round(physicalValue / meta.scale);
  const clamped = meta.signed
    ? Math.max(-32768, Math.min(32767, scaled))
    : Math.max(0, Math.min(65535, scaled));
  const rawUint16 = clamped < 0 ? clamped + 0x10000 : clamped;
  return {
    address: meta.address,
    isDigital: false,
    value: rawUint16,
  };
}

export interface LoopTelemetrySnapshot {
  timestamp: number;
  processTemp: number;
  setpointTemp: number;
  valveOutput: number;
  manualValveCmd: number;
  mode: ControlMode;
  kp: number;
  ki: number;
  kd: number;
  evapCoilTemp: number;
  returnTemp: number;
  ambientTemp: number;
  compressorLoad: number;
  pTerm: number;
  iTerm: number;
  dTerm: number;
  deadband: number;
  derivativeTau: number;
  heatLoadWatts: number;
  systemRun: boolean;
  defrostActive: boolean;
  antiWindup: boolean;
  highTempAlarm: boolean;
}

export interface RegisterBindingOverride {
  address: number;
  scale?: number;
  signed?: boolean;
}

export type RegisterBindingMap = Partial<Record<number, RegisterBindingOverride>>;

export function isCustomHardwareMap(regs: Record<number, WireRegister>): boolean {
  const keys = Object.keys(regs);
  if (keys.length === 0) return false;
  return keys.some((k) => REGISTER_MAP[Number(k)] === undefined);
}

export function resolveRegisterMeta(logicalAddr: number, bindings?: RegisterBindingMap): RegisterMetadata | undefined {
  const base = REGISTER_MAP[logicalAddr];
  if (!base) return undefined;
  const ov = bindings?.[logicalAddr];
  if (!ov) return base;
  return {
    ...base,
    address: ov.address,
    scale: ov.scale ?? base.scale,
    signed: ov.signed ?? base.signed,
  };
}

export function registersToTelemetry(
  regs: Record<number, WireRegister>,
  prev?: LoopTelemetrySnapshot,
  bindings?: RegisterBindingMap
): LoopTelemetrySnapshot {
  const customHw = isCustomHardwareMap(regs);

  const get = (logicalAddr: number, fallback: number): number => {
    // On custom ESP32 hardware (e.g. Carel EVD bridge), never assume simulator default addresses
    if (customHw && !bindings?.[logicalAddr]) {
      return fallback;
    }
    const meta = resolveRegisterMeta(logicalAddr, bindings);
    if (!meta) return fallback;
    const r = regs[meta.address];
    if (!r) return fallback;
    return decodeRegisterValue(r.value, meta);
  };

  return {
    timestamp: Date.now(),
    processTemp: get(RegisterAddr.PROCESS_TEMP, prev?.processTemp ?? 0),
    setpointTemp: get(RegisterAddr.SETPOINT_TEMP, prev?.setpointTemp ?? -18.0),
    valveOutput: get(RegisterAddr.VALVE_OUTPUT, prev?.valveOutput ?? 0),
    manualValveCmd: get(RegisterAddr.MANUAL_VALVE_CMD, prev?.manualValveCmd ?? 0),
    mode: Math.min(3, Math.max(0, get(RegisterAddr.CONTROL_MODE, prev?.mode ?? 1))) as ControlMode,
    kp: get(RegisterAddr.PID_KP, prev?.kp ?? 6.5),
    ki: get(RegisterAddr.PID_KI, prev?.ki ?? 0.08),
    kd: get(RegisterAddr.PID_KD, prev?.kd ?? 12.0),
    evapCoilTemp: get(RegisterAddr.EVAP_COIL_TEMP, prev?.evapCoilTemp ?? 0),
    returnTemp: get(RegisterAddr.RETURN_TEMP, prev?.returnTemp ?? 0),
    ambientTemp: get(RegisterAddr.AMBIENT_TEMP, prev?.ambientTemp ?? 25.0),
    compressorLoad: get(RegisterAddr.COMPRESSOR_LOAD, prev?.compressorLoad ?? 0),
    pTerm: get(RegisterAddr.PID_P_TERM, prev?.pTerm ?? 0),
    iTerm: get(RegisterAddr.PID_I_TERM, prev?.iTerm ?? 0),
    dTerm: get(RegisterAddr.PID_D_TERM, prev?.dTerm ?? 0),
    deadband: get(RegisterAddr.DEADBAND, prev?.deadband ?? 0.2),
    derivativeTau: get(RegisterAddr.DERIVATIVE_TAU, prev?.derivativeTau ?? 2.0),
    heatLoadWatts: get(RegisterAddr.HEAT_LOAD_WATTS, prev?.heatLoadWatts ?? 0),
    systemRun: get(RegisterAddr.COIL_SYSTEM_RUN, prev?.systemRun ? 1 : 0) === 1,
    defrostActive: get(RegisterAddr.COIL_DEFROST, prev?.defrostActive ? 1 : 0) === 1,
    antiWindup: get(RegisterAddr.COIL_ANTI_WINDUP, prev?.antiWindup ? 1 : 0) === 1,
    highTempAlarm: get(RegisterAddr.COIL_HIGH_TEMP_ALARM, prev?.highTempAlarm ? 1 : 0) === 1,
  };
}


