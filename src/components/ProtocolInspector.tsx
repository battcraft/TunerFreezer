import React, { useMemo, useState } from 'react';
import { Terminal, Plug, Send, Play, CheckCircle2, XCircle, RotateCcw, KeyRound, Copy } from 'lucide-react';
import { Esp32TestReport, PacketLogEntry } from '../hooks/useRefrigeratorClient';
import { WireRegister } from '../protocol/refrigeratorProtocol';
import {
  REGISTER_MAP,
  RegisterBindingMap,
  decodeRegisterValue,
  isCustomHardwareMap,
  resolveRegisterMeta,
} from '../protocol/registerMap';
import {
  signInFirebaseEmail,
  signInFirebaseGoogle,
} from '../firebase/authClient';

interface ProtocolInspectorProps {
  wsUrl: string;
  setWsUrl: (v: string) => void;
  authToken: string;
  setAuthToken: (v: string) => void;
  connStatus: string;
  connState: 0 | 1;
  authMessage: string;
  espTestReport: Esp32TestReport;
  onRunEsp32Test: () => void;
  onConnect: (url?: string, token?: string) => void;
  onDisconnect: () => void;
  registers: Record<number, WireRegister>;
  registerBindings: RegisterBindingMap;
  onUpdateRegisterBinding: (logicalAddr: number, wireAddress: number, scale?: number) => void;
  onResetRegisterBindings: () => void;
  packetLog: PacketLogEntry[];
  onWriteSingleRegister: (address: number, value: number) => boolean;
}

const LOGICAL_BINDING_OPTIONS = Object.keys(REGISTER_MAP)
  .map(Number)
  .sort((a, b) => a - b)
  .map((addr) => ({
    logicalAddr: addr,
    label: REGISTER_MAP[addr].name,
    defaultScale: REGISTER_MAP[addr].scale,
  }));

export const ProtocolInspector: React.FC<ProtocolInspectorProps> = ({
  wsUrl,
  setWsUrl,
  authToken,
  setAuthToken,
  connStatus,
  connState,
  authMessage,
  espTestReport,
  onRunEsp32Test,
  onConnect,
  onDisconnect,
  registers,
  registerBindings,
  onUpdateRegisterBinding,
  onResetRegisterBindings,
  packetLog,
  onWriteSingleRegister,
}) => {
  const [writeAddr, setWriteAddr] = useState<string>('0x0002');
  const [writeVal, setWriteVal] = useState<string>('-18.0');
  const [scaleDrafts, setScaleDrafts] = useState<Record<number, number>>({});
  const [fbEmail, setFbEmail] = useState<string>('craftybatteryjourney@gmail.com');
  const [fbPassword, setFbPassword] = useState<string>('');
  const [fbBusy, setFbBusy] = useState<boolean>(false);
  const [fbStatus, setFbStatus] = useState<string>('');
  const [copiedRegs, setCopiedRegs] = useState<boolean>(false);

  const handleCopyLiveRegisters = async () => {
    const live = Object.values(registers)
      .sort((a, b) => a.address - b.address)
      .map((r) => {
        const signed = !r.isDigital && r.value > 0x7fff ? r.value - 0x10000 : r.value;
        return `0x${r.address.toString(16).padStart(4, '0').toUpperCase()} (${r.isDigital ? 'Coil' : 'Hold'}): raw=${r.value} signed=${signed} hex=0x${r.value.toString(16).padStart(r.isDigital ? 2 : 4, '0').toUpperCase()}`;
      })
      .join('\n');
    try {
      await navigator.clipboard.writeText(live || 'No live registers received');
      setCopiedRegs(true);
      setTimeout(() => setCopiedRegs(false), 2000);
    } catch {
      // clipboard blocked
    }
  };

  const RENDER_WS_URL = 'wss://refrigerator-server-bbyi.onrender.com/v1';
  const localWsUrl =
    typeof window !== 'undefined'
      ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/v1`
      : 'ws://localhost:3000/v1';

  const handleFirebaseGoogle = async () => {
    setFbBusy(true);
    setFbStatus('');
    try {
      const { user, idToken } = await signInFirebaseGoogle();
      setAuthToken(idToken);
      setWsUrl(RENDER_WS_URL);
      setFbStatus(`Signed in as ${user.email ?? 'Firebase user'} · JWT loaded`);
      onConnect(RENDER_WS_URL, idToken);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('unauthorized-domain') && typeof window !== 'undefined') {
        setFbStatus(
          `Add "${window.location.hostname}" in Firebase Console -> Authentication -> Settings -> Authorized domains, or sign in via Email/Password or paste a Firebase JWT above.`
        );
      } else {
        setFbStatus(msg);
      }
    } finally {
      setFbBusy(false);
    }
  };

  const handleFirebaseEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fbEmail.trim() || !fbPassword) return;
    setFbBusy(true);
    setFbStatus('');
    try {
      const { user, idToken } = await signInFirebaseEmail(fbEmail, fbPassword);
      setAuthToken(idToken);
      setWsUrl(RENDER_WS_URL);
      setFbStatus(`Signed in as ${user.email ?? fbEmail} · JWT loaded`);
      onConnect(RENDER_WS_URL, idToken);
    } catch (err: unknown) {
      setFbStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setFbBusy(false);
    }
  };

  const handleManualWrite = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = writeAddr.trim().toLowerCase().startsWith('0x')
      ? writeAddr.trim()
      : `0x${writeAddr.trim()}`;
    const addr = parseInt(cleaned, 16);
    const val = parseFloat(writeVal);
    if (!Number.isFinite(addr) || !Number.isFinite(val)) return;
    onWriteSingleRegister(addr, val);
  };

  const orderedAddresses = useMemo(() => {
    const set = new Set<number>([
      ...Object.keys(REGISTER_MAP).map(Number),
      ...Object.keys(registers).map(Number),
    ]);
    return Array.from(set).sort((a, b) => {
      const aLive = registers[a] !== undefined ? 1 : 0;
      const bLive = registers[b] !== undefined ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive; // Live ESP32 registers first
      const aCustom = !REGISTER_MAP[a] ? 1 : 0;
      const bCustom = !REGISTER_MAP[b] ? 1 : 0;
      if (aCustom !== bCustom) return bCustom - aCustom; // Custom registers at the very top
      return a - b;
    });
  }, [registers]);

  // Reverse lookup: wire address -> bound logical address(es)
  const wireToLogical = useMemo(() => {
    const map = new Map<number, number>();
    for (const logicalStr of Object.keys(REGISTER_MAP)) {
      const logicalAddr = Number(logicalStr);
      const ov = registerBindings[logicalAddr];
      if (ov) {
        map.set(ov.address, logicalAddr);
      }
    }
    return map;
  }, [registerBindings]);

  const hasCustomBindings = Object.keys(registerBindings).length > 0;
  const customHw = useMemo(() => isCustomHardwareMap(registers), [registers]);

  return (
    <div className="flex flex-col gap-5">
      {/* Connection & Auth Handshake Card */}
      <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Plug className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Refrigerator Server v1 Endpoint &amp; ESP32 Connection (State {connState})
            </h2>
          </div>
          <span className="text-xs font-mono text-slate-400">{authMessage}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-xs text-slate-400">WebSocket /v1 Endpoint</label>
              <div className="flex items-center gap-1.5 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => setWsUrl(localWsUrl)}
                  className={`px-1.5 py-0.5 rounded border ${
                    wsUrl === localWsUrl
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-700 bg-[#080C14] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Local Sim
                </button>
                <button
                  type="button"
                  onClick={() => setWsUrl(RENDER_WS_URL)}
                  className={`px-1.5 py-0.5 rounded border ${
                    wsUrl === RENDER_WS_URL
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-700 bg-[#080C14] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Render Live
                </button>
              </div>
            </div>
            <input
              type="text"
              value={wsUrl}
              onChange={(e) => setWsUrl(e.target.value)}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div className="md:col-span-5">
            <label className="block text-xs text-slate-400 mb-1">
              Firebase ID Token (JWT) or Local Lab Identity (0x00 Web Auth)
            </label>
            <input
              type="text"
              value={authToken}
              onChange={(e) => setAuthToken(e.target.value)}
              placeholder="Paste Firebase JWT (eyJ...) for Render server"
              className="w-full bg-[#080C14] border border-slate-700 rounded px-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div className="md:col-span-2 flex gap-2">
            <button
              type="button"
              onClick={() => onConnect(wsUrl, authToken)}
              className="flex-1 py-2 px-3 rounded bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 transition-colors whitespace-nowrap"
            >
              {connStatus === 'connected' ? 'Reconnect' : 'Connect'}
            </button>
            {connStatus === 'connected' && (
              <button
                type="button"
                onClick={onDisconnect}
                className="py-2 px-3 rounded bg-slate-800 text-slate-200 text-xs font-medium hover:bg-slate-700 transition-colors"
              >
                Close
              </button>
            )}
          </div>
        </div>

        {/* Optional Firebase JWT Auth Helper for Render Production Server */}
        <div className="border-t border-slate-800/80 pt-3 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              <span>
                Render Production Auth (<span className="font-mono text-slate-400">refrigerator-server</span>) — sign in to fetch a verified Firebase ID Token
              </span>
            </div>
            <button
              type="button"
              disabled={fbBusy}
              onClick={handleFirebaseGoogle}
              className="px-3 py-1 rounded bg-slate-800 border border-slate-700 text-slate-100 text-xs font-medium hover:bg-slate-700 disabled:opacity-50"
            >
              Sign in with Google
            </button>
          </div>
          <form onSubmit={handleFirebaseEmail} className="flex flex-wrap items-center gap-2">
            <input
              type="email"
              value={fbEmail}
              onChange={(e) => setFbEmail(e.target.value)}
              placeholder="Firebase user email"
              className="w-60 bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
            />
            <input
              type="password"
              value={fbPassword}
              onChange={(e) => setFbPassword(e.target.value)}
              placeholder="Firebase password"
              className="w-44 bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-slate-100 focus:outline-none focus:border-cyan-500"
            />
            <button
              type="submit"
              disabled={fbBusy || !fbEmail.trim() || !fbPassword}
              className="px-3 py-1.5 rounded bg-amber-500/20 border border-amber-500/50 text-amber-200 text-xs font-medium hover:bg-amber-500/30 disabled:opacity-50"
            >
              {fbBusy ? 'Signing in...' : 'Get Token & Connect Render'}
            </button>
            {fbStatus && (
              <span className="text-xs font-mono text-amber-300">{fbStatus}</span>
            )}
          </form>
        </div>

        {/* Live ESP32 Protocol & Control Verification Suite */}
        <div className="border-t border-slate-800/80 pt-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold text-slate-200">
                Live ESP32 Hardware &amp; Loop Verification Test
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Tests real-time 0x03/0x04 telemetry, Manual Valve Override (0x05 → 0x07), and Auto PID closed-loop engagement on the active ESP32 unit.
              </p>
            </div>
            <button
              type="button"
              disabled={espTestReport.running || connStatus !== 'connected'}
              onClick={onRunEsp32Test}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-emerald-500/20 border border-emerald-500/50 text-emerald-200 text-xs font-semibold hover:bg-emerald-500/30 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {espTestReport.running ? 'Running ESP32 Test...' : 'Run Live ESP32 Test'}
            </button>
          </div>

          {espTestReport.steps.length > 0 && (
            <div className="bg-[#080C14] border border-slate-800 rounded p-3 flex flex-col gap-2 text-xs font-mono">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-1.5">
                <span className="text-slate-300">
                  Target ESP32: {espTestReport.mac ?? '—'}
                </span>
                <span
                  className={
                    espTestReport.running
                      ? 'text-cyan-400'
                      : espTestReport.passed
                      ? 'text-emerald-400 font-semibold'
                      : 'text-rose-400 font-semibold'
                  }
                >
                  {espTestReport.running
                    ? 'TESTING...'
                    : espTestReport.passed
                    ? 'ALL CHECKS PASSED'
                    : 'TEST FAILED'}
                </span>
              </div>
              {espTestReport.steps.map((step, i) => (
                <div key={i} className="flex items-start gap-2">
                  {step.passed ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="text-slate-200">{step.name}</div>
                    <div className="text-[11px] text-slate-400">{step.detail}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Register Map + Binary Packet Stream */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Register Map Table */}
        <div className="xl:col-span-7 bg-[#0C121D] border border-slate-800/90 rounded-lg p-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-semibold text-slate-100">
                Live Register Table ({Object.keys(registers).length} Live)
              </h3>
              {Object.keys(registers).length > 0 && (
                <button
                  type="button"
                  onClick={handleCopyLiveRegisters}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[11px] hover:bg-slate-700"
                >
                  <Copy className="w-3 h-3" />
                  {copiedRegs ? 'Copied!' : 'Copy Live Registers'}
                </button>
              )}
              {hasCustomBindings && (
                <button
                  type="button"
                  onClick={onResetRegisterBindings}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-slate-300 text-[11px] hover:bg-slate-700"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Mapping
                </button>
              )}
            </div>
            <form onSubmit={handleManualWrite} className="flex flex-wrap items-center gap-1.5">
              <select
                value={
                  REGISTER_MAP[parseInt(writeAddr, 16)]?.writable ? writeAddr : '__custom__'
                }
                onChange={(e) => {
                  if (e.target.value !== '__custom__') setWriteAddr(e.target.value);
                }}
                className="bg-[#080C14] border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-200 max-w-[180px]"
              >
                {Object.keys(REGISTER_MAP)
                  .map(Number)
                  .sort((a, b) => a - b)
                  .filter((a) => REGISTER_MAP[a].writable)
                  .map((a) => (
                    <option key={a} value={`0x${a.toString(16).padStart(4, '0')}`}>
                      0x{a.toString(16).padStart(4, '0').toUpperCase()} · {REGISTER_MAP[a].name}
                    </option>
                  ))}
                <option value="__custom__">Custom Hex Addr...</option>
              </select>
              <input
                type="text"
                value={writeAddr}
                onChange={(e) => setWriteAddr(e.target.value)}
                placeholder="0x0002"
                className="w-20 bg-[#080C14] border border-slate-700 rounded px-2 py-1 text-xs font-mono text-cyan-300"
              />
              <input
                type="text"
                value={writeVal}
                onChange={(e) => setWriteVal(e.target.value)}
                className="w-20 bg-[#080C14] border border-slate-700 rounded px-2 py-1 text-xs font-mono text-slate-100"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-cyan-500/20 border border-cyan-500/50 text-cyan-200 text-xs font-medium hover:bg-cyan-500/30"
              >
                <Send className="w-3 h-3" />
                0x05 Write
              </button>
            </form>
          </div>

          <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 bg-[#0C121D] border-b border-slate-800 text-slate-400 font-mono">
                <tr>
                  <th className="py-2 pr-2">Addr</th>
                  <th className="py-2 px-2">Type</th>
                  <th className="py-2 px-2">Register / Mapping</th>
                  <th className="py-2 px-2 text-right">Raw Wire</th>
                  <th className="py-2 pl-2 text-right">Scaled / Int</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                {orderedAddresses.map((addr) => {
                  const defaultMeta = customHw ? undefined : REGISTER_MAP[addr];
                  const boundLogicalAddr = wireToLogical.get(addr);
                  const boundMeta =
                    boundLogicalAddr !== undefined
                      ? resolveRegisterMeta(boundLogicalAddr, registerBindings)
                      : undefined;
                  const effectiveMeta = boundMeta ?? defaultMeta;
                  const wire = registers[addr];
                  const isCustomWire = customHw ? boundMeta === undefined : !REGISTER_MAP[addr];
                  const scaled =
                    wire && effectiveMeta
                      ? decodeRegisterValue(wire.value, effectiveMeta)
                      : null;
                  const signedRaw =
                    wire && !wire.isDigital && wire.value > 0x7fff
                      ? wire.value - 0x10000
                      : wire?.value;

                  const activeScale =
                    scaleDrafts[addr] ??
                    (boundLogicalAddr !== undefined
                      ? registerBindings[boundLogicalAddr]?.scale
                      : undefined) ??
                    effectiveMeta?.scale ??
                    (customHw ? 0.1 : 0.01);

                  return (
                    <tr
                      key={addr}
                      className={`hover:bg-slate-800/30 ${
                        isCustomWire && wire ? 'bg-amber-500/[0.04]' : ''
                      }`}
                    >
                      <td className="py-1.5 pr-2 text-cyan-400">
                        0x{addr.toString(16).padStart(4, '0').toUpperCase()}
                      </td>
                      <td className="py-1.5 px-2 text-slate-400">
                        {wire
                          ? wire.isDigital
                            ? 'Coil'
                            : 'Hold'
                          : REGISTER_MAP[addr]?.isDigital
                          ? 'Coil'
                          : 'Hold'}
                      </td>
                      <td className="py-1.5 px-2 font-sans text-slate-200">
                        {wire || isCustomWire ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {boundMeta ? (
                              <span className="text-amber-300 font-medium text-[11px]">
                                Mapped →
                              </span>
                            ) : defaultMeta ? (
                              <span className="text-slate-200">{defaultMeta.name}</span>
                            ) : (
                              <span className="text-amber-300 text-[11px]">ESP32 Reg</span>
                            )}
                            <select
                              value={boundLogicalAddr !== undefined ? String(boundLogicalAddr) : ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === '0') {
                                  onUpdateRegisterBinding(0, addr);
                                  return;
                                }
                                const logical = Number(val);
                                if (Number.isFinite(logical) && logical > 0) {
                                  const preferredScale =
                                    scaleDrafts[addr] ??
                                    (customHw ? 0.1 : REGISTER_MAP[logical]?.scale ?? 0.01);
                                  onUpdateRegisterBinding(logical, addr, preferredScale);
                                }
                              }}
                              className="bg-[#080C14] border border-slate-700 rounded px-1.5 py-0.5 text-[11px] text-slate-200 max-w-[185px]"
                            >
                              <option value="">
                                {defaultMeta ? 'Override Metric...' : 'Bind to Metric...'}
                              </option>
                              {boundLogicalAddr !== undefined && (
                                <option value="0">-- Unbind Override --</option>
                              )}
                              {LOGICAL_BINDING_OPTIONS.map((opt) => (
                                <option key={opt.logicalAddr} value={opt.logicalAddr}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                            {(isCustomWire || boundLogicalAddr !== undefined || customHw) && (
                              <select
                                value={activeScale}
                                onChange={(e) => {
                                  const nextScale = Number(e.target.value);
                                  setScaleDrafts((prev) => ({ ...prev, [addr]: nextScale }));
                                  if (boundLogicalAddr !== undefined) {
                                    onUpdateRegisterBinding(boundLogicalAddr, addr, nextScale);
                                  }
                                }}
                                className="bg-[#080C14] border border-slate-700 rounded px-1 py-0.5 text-[11px] font-mono text-slate-300"
                              >
                                <option value={1}>×1</option>
                                <option value={0.1}>×0.1</option>
                                <option value={0.01}>×0.01</option>
                                <option value={0.001}>×0.001</option>
                              </select>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-500">{REGISTER_MAP[addr]?.name}</span>
                        )}
                      </td>
                      <td className="py-1.5 px-2 text-right text-slate-400">
                        {wire
                          ? `0x${wire.value
                              .toString(16)
                              .padStart(wire.isDigital ? 2 : 4, '0')
                              .toUpperCase()}`
                          : '—'}
                      </td>
                      <td className="py-1.5 pl-2 text-right text-slate-100">
                        {scaled !== null && effectiveMeta ? (
                          `${scaled.toFixed(effectiveMeta.decimals)} ${effectiveMeta.unit}`
                        ) : wire ? (
                          signedRaw === -7777 ? (
                            <span className="text-slate-500">N/A (-7777)</span>
                          ) : wire.isDigital ? (
                            wire.value ? 'ON (1)' : 'OFF (0)'
                          ) : (
                            <span>
                              {signedRaw}{' '}
                              <span className="text-slate-400 text-[11px]">
                                (×0.1: {((signedRaw ?? 0) * 0.1).toFixed(1)})
                              </span>
                            </span>
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Live Binary Packet Log */}
        <div className="xl:col-span-5 bg-[#0C121D] border border-slate-800/90 rounded-lg p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-slate-100">
                Big-Endian Wire Frame Log (Last {packetLog.length} Frames)
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-400">
              [Code 1B][Len 2B][Payload NB]
            </span>
          </div>

          <div className="overflow-y-auto max-h-[460px] flex flex-col divide-y divide-slate-800/70 font-mono text-xs">
            {packetLog.length === 0 ? (
              <div className="py-8 text-center text-slate-500">No packets captured yet.</div>
            ) : (
              packetLog.map((pkt) => (
                <div key={pkt.id} className="py-2 flex flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={
                          pkt.direction === 'TX'
                            ? 'text-amber-400 font-semibold'
                            : 'text-cyan-400 font-semibold'
                        }
                      >
                        {pkt.direction}
                      </span>
                      <span className="text-slate-200">{pkt.label}</span>
                      <span className="text-slate-500">({pkt.length}B)</span>
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      {new Date(pkt.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  {pkt.summary && <div className="text-[11px] text-slate-300">{pkt.summary}</div>}
                  <div className="text-[10px] text-slate-500 break-all">{pkt.hex}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
