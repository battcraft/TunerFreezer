import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AUTH_RESPONSE_LABELS,
  AuthClientboundCode,
  AuthResponseCode,
  AuthServerboundCode,
  BinaryReader,
  ConnectionState,
  DataClientboundCode,
  DataServerboundCode,
  WireDevice,
  WireRegister,
  bytesToCompactHex,
  bytesToHex,
  decodePacketHeader,
  describePacket,
  encodePacket,
} from '../protocol/refrigeratorProtocol';
import {
  ControlMode,
  LoopTelemetrySnapshot,
  REGISTER_MAP,
  RegisterAddr,
  RegisterBindingMap,
  encodeRegisterValue,
  isCustomHardwareMap,
  registersToTelemetry,
  resolveRegisterMeta,
} from '../protocol/registerMap';

export interface PacketLogEntry {
  id: number;
  timestamp: number;
  direction: 'TX' | 'RX';
  state: ConnectionState;
  code: number;
  label: string;
  length: number;
  hex: string;
  summary: string;
}

export interface LoopMetrics {
  error: number;
  absError: number;
  overshootPct: number;
  settlingTimeSec: number | null;
  riseTimeSec: number | null;
  iae: number;
  oscillationIndex: number;
  inTolerance: boolean;
}

export interface OtaInfoState {
  mac: string;
  currentVersion: string;
  latestVersion: string;
}

export interface AdminDeviceDetails {
  device: WireDevice;
  secretKeyHex: string;
  firmwareVersion: string;
  assignedEmails: string[];
}

export interface AdminUserDetails {
  email: string;
  isAdmin: boolean;
  devices: WireDevice[];
}

export interface Esp32TestStep {
  name: string;
  passed: boolean;
  detail: string;
}

export interface Esp32TestReport {
  running: boolean;
  mac: string | null;
  startedAt: number | null;
  completedAt: number | null;
  passed: boolean | null;
  steps: Esp32TestStep[];
}

function getDefaultWsUrl(): string {
  if (typeof window === 'undefined') return 'ws://localhost:3000/v1';
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/v1`;
}

export function useRefrigeratorClient() {
  const [wsUrl, setWsUrl] = useState<string>(getDefaultWsUrl);
  const [authToken, setAuthToken] = useState<string>('craftybatteryjourney@gmail.com');
  const [espTestReport, setEspTestReport] = useState<Esp32TestReport>({
    running: false,
    mac: null,
    startedAt: null,
    completedAt: null,
    passed: null,
    steps: [],
  });
  const [connStatus, setConnStatus] = useState<'disconnected' | 'connecting' | 'authenticating' | 'connected' | 'error'>('disconnected');
  const [connState, setConnState] = useState<ConnectionState>(0);
  const [authMessage, setAuthMessage] = useState<string>('');
  const [userEmail, setUserEmail] = useState<string>('');
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [devices, setDevices] = useState<WireDevice[]>([]);
  const [selectedMac, setSelectedMac] = useState<string | null>(null);
  const [registers, setRegisters] = useState<Record<number, WireRegister>>({});
  const [telemetryHistory, setTelemetryHistory] = useState<LoopTelemetrySnapshot[]>([]);
  const [packetLog, setPacketLog] = useState<PacketLogEntry[]>([]);
  const [writeFeedback, setWriteFeedback] = useState<{ ok: number; fail: number; ts: number } | null>(null);
  const [otaInfo, setOtaInfo] = useState<OtaInfoState | null>(null);

  // Admin state
  const [adminUsers, setAdminUsers] = useState<string[]>([]);
  const [adminSelectedUser, setAdminSelectedUser] = useState<AdminUserDetails | null>(null);
  const [adminAllDevices, setAdminAllDevices] = useState<WireDevice[]>([]);
  const [adminDeviceDetails, setAdminDeviceDetails] = useState<AdminDeviceDetails | null>(null);
  const [lastRegisteredSecret, setLastRegisteredSecret] = useState<{ device: WireDevice; secretKeyHex: string } | null>(null);

  const [registerBindings, setRegisterBindings] = useState<RegisterBindingMap>({});

  const wsRef = useRef<WebSocket | null>(null);
  const stateRef = useRef<ConnectionState>(0);
  const selectedMacRef = useRef<string | null>(null);
  const packetSeqRef = useRef<number>(1);
  const registersRef = useRef<Record<number, WireRegister>>({});
  const latestSnapshotRef = useRef<LoopTelemetrySnapshot | undefined>(undefined);
  const writeFeedbackRef = useRef<{ ok: number; fail: number; ts: number } | null>(null);
  const bindingsRef = useRef<RegisterBindingMap>({});
  const devicesRef = useRef<WireDevice[]>([]);
  const manualDisconnectRef = useRef<boolean>(false);
  const authErrorRef = useRef<boolean>(false);
  const reconnectTimerRef = useRef<number | null>(null);

  const appendLog = useCallback(
    (
      direction: 'TX' | 'RX',
      state: ConnectionState,
      code: number,
      raw: Uint8Array,
      summary: string,
      redactPayload = false
    ) => {
      const hexPreview = redactPayload
        ? `${bytesToHex(raw.slice(0, 5))} [TOKEN REDACTED ${Math.max(0, raw.length - 5)}B]`
        : bytesToHex(raw.slice(0, 64)) + (raw.length > 64 ? ' ...' : '');
      const entry: PacketLogEntry = {
        id: packetSeqRef.current++,
        timestamp: Date.now(),
        direction,
        state,
        code,
        label: describePacket(state, direction, code, 'web'),
        length: Math.max(0, raw.length - 3),
        hex: hexPreview,
        summary,
      };
      setPacketLog((prev) => [entry, ...prev].slice(0, 120));
    },
    []
  );

  const sendBinary = useCallback(
    (
      code: number,
      buildPayload?: (w: import('../protocol/refrigeratorProtocol').BinaryWriter) => void,
      summary = '',
      redactPayload = false
    ) => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return false;
      const pkt = encodePacket(code, buildPayload);
      ws.send(pkt.buffer as ArrayBuffer);
      appendLog('TX', stateRef.current, code, pkt, summary, redactPayload);
      return true;
    },
    [appendLog]
  );

  const loadBindingsForMac = useCallback((mac: string): RegisterBindingMap => {
    try {
      const raw = localStorage.getItem(`cryoloop_bindings_${mac}`);
      if (raw) {
        const parsed = JSON.parse(raw) as RegisterBindingMap;
        bindingsRef.current = parsed;
        setRegisterBindings(parsed);
        return parsed;
      }
    } catch {
      // ignore storage errors
    }
    bindingsRef.current = {};
    setRegisterBindings({});
    return {};
  }, []);

  const updateRegisterBinding = useCallback(
    (logicalAddr: number, wireAddress: number, scale?: number) => {
      const next: RegisterBindingMap = { ...bindingsRef.current };
      // Remove any previous logical metric bound to this wireAddress so bindings stay 1-to-1
      for (const k of Object.keys(next)) {
        const keyNum = Number(k);
        if (next[keyNum]?.address === wireAddress) {
          delete next[keyNum];
        }
      }
      if (logicalAddr > 0) {
        next[logicalAddr] = { address: wireAddress, ...(scale !== undefined ? { scale } : {}) };
      }
      bindingsRef.current = next;
      setRegisterBindings(next);
      if (selectedMacRef.current) {
        try {
          localStorage.setItem(`cryoloop_bindings_${selectedMacRef.current}`, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      // Immediately recompute telemetry from current raw registers
      if (Object.keys(registersRef.current).length > 0) {
        const snap = registersToTelemetry(registersRef.current, latestSnapshotRef.current, next);
        latestSnapshotRef.current = snap;
        setTelemetryHistory((prev) => [...prev, snap].slice(-600));
      }
    },
    []
  );

  const resetRegisterBindings = useCallback(() => {
    bindingsRef.current = {};
    setRegisterBindings({});
    if (selectedMacRef.current) {
      try {
        localStorage.removeItem(`cryoloop_bindings_${selectedMacRef.current}`);
      } catch {
        // ignore
      }
    }
    if (Object.keys(registersRef.current).length > 0) {
      const snap = registersToTelemetry(registersRef.current, latestSnapshotRef.current, {});
      latestSnapshotRef.current = snap;
      setTelemetryHistory((prev) => [...prev, snap].slice(-600));
    }
  }, []);

  const subscribeToDevice = useCallback(
    (mac: string) => {
      selectedMacRef.current = mac;
      setSelectedMac(mac);
      loadBindingsForMac(mac);
      setTelemetryHistory([]);
      setRegisters({});
      registersRef.current = {};
      latestSnapshotRef.current = undefined;
      setOtaInfo(null);
      sendBinary(
        DataServerboundCode.SUBSCRIBE_REQUEST,
        (w) => w.writeMac(mac),
        `MAC ${mac}`
      );
    },
    [loadBindingsForMac, sendBinary]
  );

  const connect = useCallback(
    (overrideUrl?: string, overrideToken?: string) => {
      manualDisconnectRef.current = false;
      authErrorRef.current = false;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      const targetUrl = (overrideUrl ?? wsUrl).trim();
      const targetToken = (overrideToken ?? authToken).trim();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }

      setConnStatus('connecting');
      setConnState(0);
      stateRef.current = 0;
      setAuthMessage('Opening WebSocket /v1...');

      const ws = new WebSocket(targetUrl);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        setConnStatus('authenticating');
        setAuthMessage('Sending 0x00 Protocol Version (Web)...');
        sendBinary(
          AuthServerboundCode.PROTOCOL_VERSION,
          (w) => {
            w.writeUint8(0x00); // v1
            w.writeUint8(0x01); // Device Type = 1 (Web)
            w.writeString(targetToken || 'factory-engineer');
          },
          `v1 Web Client (${targetToken.includes('.') ? 'Firebase JWT' : 'Lab Identity'})`,
          true
        );
      };

      ws.onmessage = (ev) => {
        if (!(ev.data instanceof ArrayBuffer)) return;
        const raw = new Uint8Array(ev.data);
        try {
          const header = decodePacketHeader(raw);
          const reader = new BinaryReader(header.payload);
          const curState = stateRef.current;

          if (curState === 0) {
            if (header.code === AuthClientboundCode.AUTH_RESPONSE) {
              const code = reader.readUint8();
              const info = AUTH_RESPONSE_LABELS[code] ?? { name: `Code 0x${code.toString(16)}`, description: 'Unknown response' };
              appendLog('RX', 0, header.code, raw, `${info.name} (0x${code.toString(16).padStart(2, '0')})`);
              if (code === AuthResponseCode.SUCCESS) {
                authErrorRef.current = false;
                stateRef.current = 1;
                setConnState(1);
                setConnStatus('connected');
                setAuthMessage('Authenticated (State 1: Data)');
                sendBinary(DataServerboundCode.USER_INFO_REQUEST, undefined, 'Request profile & devices');
              } else {
                authErrorRef.current = true;
                setConnStatus('error');
                setAuthMessage(`${info.name}: ${info.description}`);
              }
            } else {
              appendLog('RX', 0, header.code, raw, `Auth packet ${header.length}B`);
            }
            return;
          }

          // State 1 = data
          switch (header.code) {
            case DataClientboundCode.USER_INFO_RESPONSE: {
              const adminFlag = reader.readUint8() === 1;
              const email = reader.readString();
              const devs = reader.readDeviceArray();
              setIsAdmin(adminFlag);
              setUserEmail(email);
              devicesRef.current = devs;
              setDevices(devs);
              appendLog('RX', 1, header.code, raw, `${email} · ${devs.length} device(s)`);

              const currentSub = selectedMacRef.current;
              const match = devs.find((d) => d.mac === currentSub);
              const target = match ?? devs.find((d) => d.online) ?? devs[0];
              if (target) {
                subscribeToDevice(target.mac);
              }
              if (adminFlag) {
                sendBinary(DataServerboundCode.ADMIN_LIST_DEVICES_REQUEST, undefined, 'Fetch fleet list');
                sendBinary(DataServerboundCode.ADMIN_LIST_USERS_REQUEST, undefined, 'Fetch users list');
              }
              break;
            }
            case DataClientboundCode.SENSOR_DUMP_RELAY:
            case DataClientboundCode.SENSOR_DELTA_RELAY: {
              const incoming = reader.readRegisterArray();
              const nextMap = { ...registersRef.current };
              for (const r of incoming) {
                nextMap[r.address] = r;
              }
              registersRef.current = nextMap;
              setRegisters(nextMap);

              const snap = registersToTelemetry(nextMap, latestSnapshotRef.current, bindingsRef.current);
              latestSnapshotRef.current = snap;
              setTelemetryHistory((prev) => [...prev, snap].slice(-600));

              const isDump = header.code === DataClientboundCode.SENSOR_DUMP_RELAY;
              appendLog(
                'RX',
                1,
                header.code,
                raw,
                `${isDump ? 'Full dump' : 'Delta'}: ${incoming.length} reg(s) · PV ${snap.processTemp.toFixed(2)}°C`
              );
              break;
            }
            case DataClientboundCode.DEVICE_INFO_UPDATE: {
              const updated = reader.readDeviceArray();
              const prevByMac = new Map<string, WireDevice>();
              for (const d of devicesRef.current) prevByMac.set(d.mac, d);

              const mergedMap = new Map<string, WireDevice>(prevByMac);
              for (const d of updated) mergedMap.set(d.mac, d);
              const mergedList = Array.from(mergedMap.values());
              devicesRef.current = mergedList;
              setDevices(mergedList);

              setAdminAllDevices((prev) => {
                if (prev.length === 0) return prev;
                const map = new Map<string, WireDevice>();
                for (const d of prev) map.set(d.mac, d);
                for (const d of updated) map.set(d.mac, d);
                return Array.from(map.values());
              });

              // Auto-resubscribe only when the active unit transitions to online or no unit was selected yet
              for (const d of updated) {
                const wasOnline = prevByMac.get(d.mac)?.online ?? false;
                if (d.online && ((!wasOnline && d.mac === selectedMacRef.current) || !selectedMacRef.current)) {
                  subscribeToDevice(d.mac);
                  break;
                }
              }
              appendLog('RX', 1, header.code, raw, `${updated.length} device update(s)`);
              break;
            }
            case DataClientboundCode.WRITE_RESPONSE_RELAY: {
              const okRegs = reader.readRegisterArray();
              const failRegs = reader.readRegisterArray();
              const fb = { ok: okRegs.length, fail: failRegs.length, ts: Date.now() };
              writeFeedbackRef.current = fb;
              setWriteFeedback(fb);
              if (okRegs.length > 0) {
                const nextMap = { ...registersRef.current };
                for (const r of okRegs) nextMap[r.address] = r;
                registersRef.current = nextMap;
                setRegisters(nextMap);
                const snap = registersToTelemetry(nextMap, latestSnapshotRef.current, bindingsRef.current);
                latestSnapshotRef.current = snap;
                setTelemetryHistory((prev) => [...prev, snap].slice(-600));
              }
              appendLog('RX', 1, header.code, raw, `OK: ${okRegs.length}, Failed: ${failRegs.length}`);
              break;
            }
            case DataClientboundCode.OTA_INFO: {
              const mac = reader.readMac();
              const currentVersion = reader.readString();
              const latestVersion = reader.readString();
              setOtaInfo({ mac, currentVersion, latestVersion });
              appendLog('RX', 1, header.code, raw, `FW ${currentVersion} -> ${latestVersion}`);
              break;
            }
            case DataClientboundCode.ADMIN_LIST_USERS_RESPONSE: {
              const emails = reader.readStringArray();
              setAdminUsers(emails);
              appendLog('RX', 1, header.code, raw, `${emails.length} user(s)`);
              break;
            }
            case DataClientboundCode.ADMIN_USER_DETAILS_RESPONSE: {
              const email = reader.readString();
              const userAdmin = reader.readUint8() === 1;
              const devs = reader.readDeviceArray();
              setAdminSelectedUser({ email, isAdmin: userAdmin, devices: devs });
              appendLog('RX', 1, header.code, raw, `${email} (${devs.length} devices)`);
              break;
            }
            case DataClientboundCode.ADMIN_DEVICE_REGISTERED_RESPONSE: {
              const device = reader.readDevice();
              const secretKey = reader.readBytes(32);
              const secretKeyHex = bytesToCompactHex(secretKey);
              setLastRegisteredSecret({ device, secretKeyHex });
              sendBinary(DataServerboundCode.ADMIN_LIST_DEVICES_REQUEST, undefined, 'Refresh devices');
              sendBinary(DataServerboundCode.USER_INFO_REQUEST, undefined, 'Refresh user devices');
              appendLog('RX', 1, header.code, raw, `Registered ${device.name}`);
              break;
            }
            case DataClientboundCode.ADMIN_LIST_DEVICES_RESPONSE: {
              const devs = reader.readDeviceArray();
              setAdminAllDevices(devs);
              appendLog('RX', 1, header.code, raw, `${devs.length} registered device(s)`);
              break;
            }
            case DataClientboundCode.ADMIN_DEVICE_DETAILS_RESPONSE: {
              const device = reader.readDevice();
              const secretKey = reader.readBytes(32);
              const firmwareVersion = reader.readString();
              const assignedEmails = reader.readStringArray();
              setAdminDeviceDetails({
                device,
                secretKeyHex: bytesToCompactHex(secretKey),
                firmwareVersion,
                assignedEmails,
              });
              appendLog('RX', 1, header.code, raw, `Details for ${device.name}`);
              break;
            }
            default: {
              appendLog('RX', 1, header.code, raw, `${header.length} bytes`);
            }
          }
        } catch (err) {
          console.error('[WS Decode Error]', err);
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) {
          setConnStatus((prev) => (prev === 'error' ? 'error' : 'disconnected'));
          setConnState(0);
          stateRef.current = 0;
          if (!manualDisconnectRef.current && !authErrorRef.current) {
            reconnectTimerRef.current = window.setTimeout(() => {
              connect(targetUrl, targetToken);
            }, 2500);
          }
        }
      };

      ws.onerror = () => {
        setConnStatus('error');
        setAuthMessage('WebSocket connection failed. Check endpoint URL and server availability.');
      };
    },
    [appendLog, authToken, sendBinary, subscribeToDevice, wsUrl]
  );

  const disconnect = useCallback(() => {
    manualDisconnectRef.current = true;
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setConnStatus('disconnected');
    setConnState(0);
    stateRef.current = 0;
  }, []);

  useEffect(() => {
    connect();
    return () => {
      manualDisconnectRef.current = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      wsRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const writeRegisters = useCallback(
    (updates: Array<{ address: number; value: number }>, summary = 'Register write') => {
      const wireRegs: WireRegister[] = [];
      for (const u of updates) {
        let meta = resolveRegisterMeta(u.address, bindingsRef.current);
        if (!meta) {
          // Also check if u.address is a custom-bound wire address
          for (const k of Object.keys(bindingsRef.current)) {
            const logical = Number(k);
            if (bindingsRef.current[logical]?.address === u.address) {
              meta = resolveRegisterMeta(logical, bindingsRef.current);
              break;
            }
          }
        }
        if (meta) {
          wireRegs.push(encodeRegisterValue(u.value, meta));
        } else {
          // Allow raw 16-bit write to unmapped register address
          const existing = registersRef.current[u.address];
          const rounded = Math.round(u.value);
          const safeUint16 = existing?.isDigital
            ? rounded ? 1 : 0
            : (rounded < 0 ? 0x10000 + rounded : rounded) & 0xffff;
          wireRegs.push({
            address: u.address,
            isDigital: existing?.isDigital ?? false,
            value: safeUint16,
          });
        }
      }
      if (wireRegs.length === 0) return false;
      return sendBinary(
        DataServerboundCode.WRITE_REQUEST,
        (w) => w.writeRegisterArray(wireRegs),
        summary
      );
    },
    [sendBinary]
  );

  const writeParameters = useCallback(
    (params: Partial<{
      mode: ControlMode;
      setpointTemp: number;
      manualValveCmd: number;
      kp: number;
      ki: number;
      kd: number;
      deadband: number;
      derivativeTau: number;
      heatLoadWatts: number;
      systemRun: boolean;
      defrostActive: boolean;
      antiWindup: boolean;
    }>) => {
      const updates: Array<{ address: number; value: number }> = [];
      const labels: string[] = [];

      if (params.mode !== undefined) {
        updates.push({ address: RegisterAddr.CONTROL_MODE, value: params.mode });
        labels.push(`Mode=${params.mode}`);
      }
      if (params.setpointTemp !== undefined) {
        updates.push({ address: RegisterAddr.SETPOINT_TEMP, value: params.setpointTemp });
        labels.push(`SP=${params.setpointTemp.toFixed(2)}°C`);
      }
      if (params.manualValveCmd !== undefined) {
        updates.push({ address: RegisterAddr.MANUAL_VALVE_CMD, value: params.manualValveCmd });
        labels.push(`ManualValve=${params.manualValveCmd.toFixed(1)}%`);
      }
      if (params.kp !== undefined) {
        updates.push({ address: RegisterAddr.PID_KP, value: params.kp });
        labels.push(`Kp=${params.kp.toFixed(2)}`);
      }
      if (params.ki !== undefined) {
        updates.push({ address: RegisterAddr.PID_KI, value: params.ki });
        labels.push(`Ki=${params.ki.toFixed(3)}`);
      }
      if (params.kd !== undefined) {
        updates.push({ address: RegisterAddr.PID_KD, value: params.kd });
        labels.push(`Kd=${params.kd.toFixed(2)}`);
      }
      if (params.deadband !== undefined) {
        updates.push({ address: RegisterAddr.DEADBAND, value: params.deadband });
        labels.push(`DB=${params.deadband.toFixed(2)}°C`);
      }
      if (params.derivativeTau !== undefined) {
        updates.push({ address: RegisterAddr.DERIVATIVE_TAU, value: params.derivativeTau });
        labels.push(`Tau=${params.derivativeTau.toFixed(1)}s`);
      }
      if (params.heatLoadWatts !== undefined) {
        updates.push({ address: RegisterAddr.HEAT_LOAD_WATTS, value: params.heatLoadWatts });
        labels.push(`Load=${Math.round(params.heatLoadWatts)}W`);
      }
      if (params.systemRun !== undefined) {
        updates.push({ address: RegisterAddr.COIL_SYSTEM_RUN, value: params.systemRun ? 1 : 0 });
        labels.push(`Run=${params.systemRun ? 'ON' : 'OFF'}`);
      }
      if (params.defrostActive !== undefined) {
        updates.push({ address: RegisterAddr.COIL_DEFROST, value: params.defrostActive ? 1 : 0 });
        labels.push(`Defrost=${params.defrostActive ? 'ON' : 'OFF'}`);
      }
      if (params.antiWindup !== undefined) {
        updates.push({ address: RegisterAddr.COIL_ANTI_WINDUP, value: params.antiWindup ? 1 : 0 });
        labels.push(`AntiWindup=${params.antiWindup ? 'ON' : 'OFF'}`);
      }

      const customHw = isCustomHardwareMap(registersRef.current);
      const safeUpdates = customHw
        ? updates.filter((u) => Boolean(bindingsRef.current[u.address]))
        : updates;

      if (customHw && safeUpdates.length === 0) {
        setWriteFeedback({ ok: 0, fail: updates.length, ts: Date.now() });
        setAuthMessage('Bind target Setpoint/Valve/PID register in Protocol v1 before writing from Loop Control.');
        return false;
      }

      return writeRegisters(safeUpdates, labels.join(', '));
    },
    [writeRegisters]
  );

  // Admin & Device Actions
  const renameDevice = useCallback(
    (mac: string, name: string) =>
      sendBinary(
        DataServerboundCode.RENAME_DEVICE,
        (w) => {
          w.writeMac(mac);
          w.writeString(name);
        },
        `Rename ${mac} -> ${name}`
      ),
    [sendBinary]
  );

  const triggerOta = useCallback(
    () => sendBinary(DataServerboundCode.OTA_TRIGGER, undefined, 'Trigger OTA update'),
    [sendBinary]
  );

  const fetchAdminUsers = useCallback(
    () => sendBinary(DataServerboundCode.ADMIN_LIST_USERS_REQUEST, undefined, 'List users'),
    [sendBinary]
  );

  const fetchAdminUserDetails = useCallback(
    (email: string) =>
      sendBinary(DataServerboundCode.ADMIN_USER_DETAILS_REQUEST, (w) => w.writeString(email), `User ${email}`),
    [sendBinary]
  );

  const fetchAdminDevices = useCallback(
    () => sendBinary(DataServerboundCode.ADMIN_LIST_DEVICES_REQUEST, undefined, 'List all devices'),
    [sendBinary]
  );

  const fetchAdminDeviceDetails = useCallback(
    (mac: string) =>
      sendBinary(DataServerboundCode.ADMIN_DEVICE_DETAILS_REQUEST, (w) => w.writeMac(mac), `Device ${mac}`),
    [sendBinary]
  );

  const registerDevice = useCallback(
    (mac: string, name: string) =>
      sendBinary(
        DataServerboundCode.ADMIN_REGISTER_DEVICE,
        (w) => {
          w.writeMac(mac);
          w.writeString(name);
        },
        `Register ${name}`
      ),
    [sendBinary]
  );

  const unregisterDevice = useCallback(
    (mac: string) =>
      sendBinary(DataServerboundCode.ADMIN_UNREGISTER_DEVICE, (w) => w.writeMac(mac), `Unregister ${mac}`),
    [sendBinary]
  );

  const assignDeviceToUser = useCallback(
    (email: string, mac: string) =>
      sendBinary(
        DataServerboundCode.ADMIN_ASSIGN_DEVICE,
        (w) => {
          w.writeString(email);
          w.writeMac(mac);
        },
        `Assign ${mac} -> ${email}`
      ),
    [sendBinary]
  );

  const unassignDeviceFromUser = useCallback(
    (email: string, mac: string) =>
      sendBinary(
        DataServerboundCode.ADMIN_UNASSIGN_DEVICE,
        (w) => {
          w.writeString(email);
          w.writeMac(mac);
        },
        `Unassign ${mac} from ${email}`
      ),
    [sendBinary]
  );

  const latestTelemetry = telemetryHistory[telemetryHistory.length - 1] ?? null;

  const metrics: LoopMetrics = useMemo(() => {
    if (telemetryHistory.length < 2) {
      return {
        error: 0,
        absError: 0,
        overshootPct: 0,
        settlingTimeSec: null,
        riseTimeSec: null,
        iae: 0,
        oscillationIndex: 0,
        inTolerance: false,
      };
    }

    const latest = telemetryHistory[telemetryHistory.length - 1];
    const error = latest.processTemp - latest.setpointTemp;
    const absError = Math.abs(error);

    // Find last setpoint change or start of buffer
    let stepStartIdx = 0;
    for (let i = telemetryHistory.length - 1; i > 0; i--) {
      if (Math.abs(telemetryHistory[i].setpointTemp - telemetryHistory[i - 1].setpointTemp) > 0.05) {
        stepStartIdx = i;
        break;
      }
    }

    const segment = telemetryHistory.slice(stepStartIdx);
    const startSample = segment[0];
    const sp = latest.setpointTemp;
    const stepMag = Math.abs(startSample.processTemp - sp);

    // Overshoot past setpoint
    let maxOvershoot = 0;
    if (stepMag > 0.5) {
      const coolingDirection = startSample.processTemp > sp;
      for (const s of segment) {
        const over = coolingDirection ? sp - s.processTemp : s.processTemp - sp;
        if (over > maxOvershoot) maxOvershoot = over;
      }
    }
    const overshootPct = stepMag > 0.5 ? Math.max(0, (maxOvershoot / stepMag) * 100) : 0;

    // Rise time (10% -> 90% of step)
    let t10: number | null = null;
    let t90: number | null = null;
    if (stepMag > 0.5) {
      const p10 = startSample.processTemp + (sp - startSample.processTemp) * 0.1;
      const p90 = startSample.processTemp + (sp - startSample.processTemp) * 0.9;
      const cooling = startSample.processTemp > sp;
      for (const s of segment) {
        if (t10 === null && (cooling ? s.processTemp <= p10 : s.processTemp >= p10)) {
          t10 = s.timestamp;
        }
        if (t90 === null && (cooling ? s.processTemp <= p90 : s.processTemp >= p90)) {
          t90 = s.timestamp;
        }
      }
    }
    const riseTimeSec = t10 !== null && t90 !== null ? (t90 - t10) / 1000 : null;

    // Settling time (stays within ±0.35°C)
    const tol = Math.max(0.25, latest.deadband);
    let lastOutIdx = -1;
    for (let i = 0; i < segment.length; i++) {
      if (Math.abs(segment[i].processTemp - sp) > tol) {
        lastOutIdx = i;
      }
    }
    const settlingTimeSec =
      lastOutIdx < segment.length - 4 && lastOutIdx >= 0
        ? (segment[lastOutIdx + 1].timestamp - startSample.timestamp) / 1000
        : lastOutIdx === -1
        ? 0
        : null;

    // IAE & Oscillation index over last 40 samples
    const recent = telemetryHistory.slice(-40);
    let iae = 0;
    let signFlips = 0;
    let prevSign = 0;
    for (let i = 1; i < recent.length; i++) {
      const dt = (recent[i].timestamp - recent[i - 1].timestamp) / 1000;
      const e = recent[i].processTemp - recent[i].setpointTemp;
      iae += Math.abs(e) * dt;
      const sgn = Math.abs(e) < 0.03 ? 0 : Math.sign(e);
      if (sgn !== 0 && prevSign !== 0 && sgn !== prevSign) {
        signFlips += 1;
      }
      if (sgn !== 0) prevSign = sgn;
    }

    return {
      error,
      absError,
      overshootPct,
      settlingTimeSec,
      riseTimeSec,
      iae,
      oscillationIndex: signFlips,
      inTolerance: absError <= Math.max(0.3, latest.deadband),
    };
  }, [telemetryHistory]);

  const runEsp32Test = useCallback(async () => {
    const mac = selectedMacRef.current;
    const initialSnap = latestSnapshotRef.current;
    const startedAt = Date.now();
    const steps: Esp32TestStep[] = [];

    const pushStep = (step: Esp32TestStep) => {
      steps.push(step);
      setEspTestReport({
        running: true,
        mac,
        startedAt,
        completedAt: null,
        passed: null,
        steps: [...steps],
      });
    };

    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN || stateRef.current !== 1 || !mac || !initialSnap) {
      setEspTestReport({
        running: false,
        mac,
        startedAt,
        completedAt: Date.now(),
        passed: false,
        steps: [
          {
            name: 'ESP32 Stream & Auth State',
            passed: false,
            detail: 'WebSocket is not in Data (1) state or no ESP32 unit is subscribed.',
          },
        ],
      });
      return;
    }

    const regCount = Object.keys(registersRef.current).length;
    const customHw = isCustomHardwareMap(registersRef.current);

    pushStep({
      name: '1. WebSocket State 1 & Live Telemetry',
      passed: regCount > 0,
      detail: `Connected to ${mac} · ${regCount} live register(s) · PV=${initialSnap.processTemp.toFixed(2)}°C, SP=${initialSnap.setpointTemp.toFixed(2)}°C`,
    });

    if (
      customHw &&
      (!bindingsRef.current[RegisterAddr.CONTROL_MODE] ||
        !bindingsRef.current[RegisterAddr.MANUAL_VALVE_CMD])
    ) {
      pushStep({
        name: '2. Control Write Safety Guard (Custom Hardware)',
        passed: true,
        detail:
          'Skipped closed-loop 0x05 write-back test because Control Mode / Manual Valve are not yet bound in Protocol v1. Live 0x03/0x04 binary telemetry is verified.',
      });
      setEspTestReport({
        running: false,
        mac,
        startedAt,
        completedAt: Date.now(),
        passed: regCount > 0,
        steps,
      });
      return;
    }

    const waitMs = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const waitForAckAfter = async (afterTs: number, timeoutMs = 2500) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const fb = writeFeedbackRef.current;
        if (fb && fb.ts > afterTs) return fb;
        await waitMs(60);
      }
      return null;
    };

    // Step 2: Test Manual Valve Override (Mode 0 -> 70.0%)
    const t2 = Date.now();
    writeParameters({ mode: 0, manualValveCmd: 70.0, systemRun: true });
    const ack2 = await waitForAckAfter(t2);
    await waitMs(1100);
    const snap2 = latestSnapshotRef.current;
    const manualOk = Boolean(ack2 && ack2.ok >= 2 && ack2.fail === 0 && snap2 && snap2.mode === 0 && snap2.valveOutput > initialSnap.valveOutput - 1);
    pushStep({
      name: '2. Manual Valve Override (0x05 Write -> 0x07 ACK)',
      passed: manualOk,
      detail: ack2
        ? `ACK ${ack2.ok} OK, ${ack2.fail} Failed · Mode=${snap2?.mode}, Valve=${snap2?.valveOutput.toFixed(1)}% (Cmd 70.0%)`
        : 'Timed out waiting for ESP32 0x07 Write Response',
    });

    // Step 3: Test Auto PID Standard Mode & Gains Write
    const t3 = Date.now();
    writeParameters({ mode: 1, kp: 7.5, ki: 0.16, kd: 14.0, setpointTemp: initialSnap.setpointTemp });
    const ack3 = await waitForAckAfter(t3);
    await waitMs(1100);
    const snap3 = latestSnapshotRef.current;
    const pidOk = Boolean(ack3 && ack3.ok >= 4 && ack3.fail === 0 && snap3 && snap3.mode === 1);
    pushStep({
      name: '3. Auto PID Loop Engagement (Kp/Ki/Kd Write & Delta)',
      passed: pidOk,
      detail: ack3
        ? `ACK ${ack3.ok} OK · Mode=${snap3?.mode}, P=${snap3?.pTerm.toFixed(1)}%, I=${snap3?.iTerm.toFixed(1)}%, D=${snap3?.dTerm.toFixed(1)}%`
        : 'Timed out waiting for ESP32 PID 0x07 Write Response',
    });

    // Step 4: Restore initial control mode & gains
    const t4 = Date.now();
    writeParameters({
      mode: initialSnap.mode,
      manualValveCmd: initialSnap.manualValveCmd,
      kp: initialSnap.kp,
      ki: initialSnap.ki,
      kd: initialSnap.kd,
      setpointTemp: initialSnap.setpointTemp,
      systemRun: initialSnap.systemRun,
    });
    const ack4 = await waitForAckAfter(t4);
    pushStep({
      name: '4. Restore Original Plant Configuration',
      passed: Boolean(ack4 && ack4.fail === 0),
      detail: ack4
        ? `Restored Mode=${initialSnap.mode}, SP=${initialSnap.setpointTemp.toFixed(2)}°C`
        : 'Restore write timed out',
    });

    const allPassed = steps.every((s) => s.passed);
    setEspTestReport({
      running: false,
      mac,
      startedAt,
      completedAt: Date.now(),
      passed: allPassed,
      steps,
    });
  }, [writeParameters]);

  return {
    wsUrl,
    setWsUrl,
    authToken,
    setAuthToken,
    espTestReport,
    registerBindings,
    updateRegisterBinding,
    resetRegisterBindings,
    connStatus,
    connState,
    authMessage,
    userEmail,
    isAdmin,
    devices,
    selectedMac,
    registers,
    telemetryHistory,
    latestTelemetry,
    metrics,
    packetLog,
    writeFeedback,
    otaInfo,
    adminUsers,
    adminSelectedUser,
    adminAllDevices,
    adminDeviceDetails,
    lastRegisteredSecret,
    connect,
    disconnect,
    runEsp32Test,
    subscribeToDevice,
    writeRegisters,
    writeParameters,
    renameDevice,
    triggerOta,
    fetchAdminUsers,
    fetchAdminUserDetails,
    fetchAdminDevices,
    fetchAdminDeviceDetails,
    registerDevice,
    unregisterDevice,
    assignDeviceToUser,
    unassignDeviceFromUser,
  };
}
