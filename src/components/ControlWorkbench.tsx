import React, { useEffect, useState } from 'react';
import { Sliders, Check, RotateCcw } from 'lucide-react';
import { CONTROL_MODE_INFO, ControlMode, LoopTelemetrySnapshot } from '../protocol/registerMap';

interface ControlWorkbenchProps {
  telemetry: LoopTelemetrySnapshot | null;
  connected: boolean;
  onWriteParams: (params: Partial<{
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
  }>) => boolean;
}

export const ControlWorkbench: React.FC<ControlWorkbenchProps> = ({
  telemetry,
  connected,
  onWriteParams,
}) => {
  const [spDraft, setSpDraft] = useState<string>('-18.0');
  const [valveDraft, setValveDraft] = useState<number>(35);
  const [kpDraft, setKpDraft] = useState<string>('6.50');
  const [kiDraft, setKiDraft] = useState<string>('0.140');
  const [kdDraft, setKdDraft] = useState<string>('14.00');
  const [deadbandDraft, setDeadbandDraft] = useState<string>('0.20');
  const [tauDraft, setTauDraft] = useState<string>('2.0');
  const [loadDraft, setLoadDraft] = useState<number>(420);
  const [dirtyPid, setDirtyPid] = useState(false);

  // Sync from incoming device telemetry when not actively editing PID gains
  useEffect(() => {
    if (!telemetry) return;
    setSpDraft(telemetry.setpointTemp.toFixed(2));
    setValveDraft(telemetry.manualValveCmd);
    setLoadDraft(telemetry.heatLoadWatts);
    if (!dirtyPid) {
      setKpDraft(telemetry.kp.toFixed(2));
      setKiDraft(telemetry.ki.toFixed(3));
      setKdDraft(telemetry.kd.toFixed(2));
      setDeadbandDraft(telemetry.deadband.toFixed(2));
      setTauDraft(telemetry.derivativeTau.toFixed(1));
    }
  }, [telemetry, dirtyPid]);

  const activeMode: ControlMode = telemetry?.mode ?? 1;
  const isManual = activeMode === 0;

  const commitSetpoint = (val?: number) => {
    const parsed = val ?? parseFloat(spDraft);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.max(-45, Math.min(30, parsed));
    setSpDraft(clamped.toFixed(2));
    onWriteParams({ setpointTemp: clamped });
  };

  const commitPid = () => {
    const kp = parseFloat(kpDraft);
    const ki = parseFloat(kiDraft);
    const kd = parseFloat(kdDraft);
    const deadband = parseFloat(deadbandDraft);
    const derivativeTau = parseFloat(tauDraft);
    if ([kp, ki, kd, deadband, derivativeTau].some((v) => !Number.isFinite(v))) return;
    onWriteParams({ kp, ki, kd, deadband, derivativeTau });
    setDirtyPid(false);
  };

  const applyPreset = (preset: 'conservative' | 'balanced' | 'aggressive') => {
    const table = {
      conservative: { kp: 3.8, ki: 0.06, kd: 18.0, deadband: 0.35, derivativeTau: 3.0 },
      balanced: { kp: 6.5, ki: 0.14, kd: 14.0, deadband: 0.2, derivativeTau: 2.0 },
      aggressive: { kp: 11.5, ki: 0.26, kd: 9.5, deadband: 0.1, derivativeTau: 1.2 },
    }[preset];
    setKpDraft(table.kp.toFixed(2));
    setKiDraft(table.ki.toFixed(3));
    setKdDraft(table.kd.toFixed(2));
    setDeadbandDraft(table.deadband.toFixed(2));
    setTauDraft(table.derivativeTau.toFixed(1));
    setDirtyPid(false);
    onWriteParams(table);
  };

  return (
    <aside className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-4 flex flex-col gap-5">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Sliders className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-semibold text-slate-100">Loop &amp; Valve Tuning</h2>
        </div>
        <span className="text-xs font-mono text-slate-400">
          {connected ? 'Reg 0x05 R/W' : 'Offline'}
        </span>
      </div>

      {/* Control Mode Matrix */}
      <div className="flex flex-col gap-2">
        <label className="text-xs font-medium text-slate-300">Control Mode (Reg 0x0005)</label>
        <div className="grid grid-cols-2 gap-1.5">
          {([0, 1, 2, 3] as ControlMode[]).map((m) => {
            const info = CONTROL_MODE_INFO[m];
            const active = activeMode === m;
            return (
              <button
                key={m}
                type="button"
                disabled={!connected}
                onClick={() => onWriteParams({ mode: m })}
                className={`px-2.5 py-2 rounded text-xs font-medium text-left border transition-colors whitespace-nowrap truncate ${
                  active
                    ? m === 0
                      ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
                      : 'bg-cyan-500/15 border-cyan-500/60 text-cyan-200'
                    : 'bg-[#080C14] border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                {info.short}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          {CONTROL_MODE_INFO[activeMode].description}
        </p>
      </div>

      {/* Target Setpoint Control */}
      <div className="border-t border-slate-800/80 pt-4 flex flex-col gap-2.5">
        <div className="flex items-center justify-between">
          <label htmlFor="setpoint-input" className="text-xs font-medium text-slate-300">
            Target Setpoint (Reg 0x0002)
          </label>
          <span className="text-xs font-mono text-amber-400 tabular-nums">
            Live: {(telemetry?.setpointTemp ?? -18).toFixed(2)} °C
          </span>
        </div>

        <div className="flex items-center gap-2">
          <input
            id="setpoint-input"
            type="number"
            step="0.5"
            min="-45"
            max="30"
            value={spDraft}
            onChange={(e) => setSpDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && commitSetpoint()}
            className="w-full bg-[#080C14] border border-slate-700 rounded px-3 py-1.5 text-sm font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
          />
          <button
            type="button"
            disabled={!connected}
            onClick={() => commitSetpoint()}
            className="px-3 py-1.5 rounded bg-amber-500/20 border border-amber-500/50 text-amber-200 text-xs font-medium hover:bg-amber-500/30 transition-colors whitespace-nowrap shrink-0"
          >
            Set SP
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {[-25, -18, -4, 4].map((presetSp) => (
            <button
              key={presetSp}
              type="button"
              disabled={!connected}
              onClick={() => commitSetpoint(presetSp)}
              className="py-1 px-2 rounded bg-[#080C14] border border-slate-800 text-xs font-mono text-slate-300 hover:border-slate-600 transition-colors"
            >
              {presetSp}°C
            </button>
          ))}
        </div>
      </div>

      {/* Manual Valve Control Section */}
      <div
        className={`border-t border-slate-800/80 pt-4 flex flex-col gap-2.5 ${
          isManual ? '' : 'opacity-75'
        }`}
      >
        <div className="flex items-center justify-between">
          <label htmlFor="manual-valve-slider" className="text-xs font-medium text-slate-300">
            Manual Valve Opening (Reg 0x0004)
          </label>
          <span className="text-xs font-mono text-emerald-400 tabular-nums">
            {valveDraft.toFixed(1)}%
          </span>
        </div>

        <input
          id="manual-valve-slider"
          type="range"
          min="0"
          max="100"
          step="0.5"
          disabled={!connected}
          value={valveDraft}
          onChange={(e) => setValveDraft(parseFloat(e.target.value))}
          onMouseUp={() => onWriteParams({ manualValveCmd: valveDraft })}
          onTouchEnd={() => onWriteParams({ manualValveCmd: valveDraft })}
          className="w-full accent-emerald-400 cursor-pointer"
        />

        <div className="grid grid-cols-5 gap-1">
          {[0, 25, 50, 75, 100].map((pct) => (
            <button
              key={pct}
              type="button"
              disabled={!connected}
              onClick={() => {
                setValveDraft(pct);
                onWriteParams({ mode: 0, manualValveCmd: pct });
              }}
              className="py-1 rounded bg-[#080C14] border border-slate-800 text-xs font-mono text-slate-300 hover:border-emerald-500/50 transition-colors"
            >
              {pct}%
            </button>
          ))}
        </div>
        {!isManual && (
          <button
            type="button"
            disabled={!connected}
            onClick={() => onWriteParams({ mode: 0, manualValveCmd: valveDraft })}
            className="w-full py-1.5 rounded bg-amber-500/10 border border-amber-500/40 text-amber-200 text-xs font-medium hover:bg-amber-500/20 transition-colors"
          >
            Switch to Manual Override ({valveDraft.toFixed(1)}%)
          </button>
        )}
      </div>

      {/* Auto PID Gains Tuning */}
      <div className="border-t border-slate-800/80 pt-4 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-300">Auto PID Parameters</span>
          <div className="flex items-center gap-1">
            {dirtyPid && (
              <button
                type="button"
                onClick={() => setDirtyPid(false)}
                className="p-1 text-slate-400 hover:text-slate-200"
                title="Reset draft to live device values"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Kp (%/°C)</label>
            <input
              type="number"
              step="0.1"
              min="0"
              max="100"
              value={kpDraft}
              onChange={(e) => {
                setDirtyPid(true);
                setKpDraft(e.target.value);
              }}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Ki (1/s)</label>
            <input
              type="number"
              step="0.005"
              min="0"
              max="5"
              value={kiDraft}
              onChange={(e) => {
                setDirtyPid(true);
                setKiDraft(e.target.value);
              }}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Kd (s)</label>
            <input
              type="number"
              step="0.5"
              min="0"
              max="200"
              value={kdDraft}
              onChange={(e) => {
                setDirtyPid(true);
                setKdDraft(e.target.value);
              }}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Deadband (°C)</label>
            <input
              type="number"
              step="0.05"
              min="0"
              max="5"
              value={deadbandDraft}
              onChange={(e) => {
                setDirtyPid(true);
                setDeadbandDraft(e.target.value);
              }}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Deriv Tau (s)</label>
            <input
              type="number"
              step="0.2"
              min="0.2"
              max="30"
              value={tauDraft}
              onChange={(e) => {
                setDirtyPid(true);
                setTauDraft(e.target.value);
              }}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono tabular-nums text-slate-100 focus:outline-none focus:border-cyan-500"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={!connected}
          onClick={commitPid}
          className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded bg-cyan-500/20 border border-cyan-500/50 text-cyan-100 text-xs font-semibold hover:bg-cyan-500/30 transition-colors"
        >
          <Check className="w-3.5 h-3.5" />
          Write PID Gains to ESP32
        </button>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={!connected}
            onClick={() => applyPreset('conservative')}
            className="py-1 px-2 rounded bg-[#080C14] border border-slate-800 text-[11px] text-slate-300 hover:border-slate-600 whitespace-nowrap truncate"
          >
            Damped
          </button>
          <button
            type="button"
            disabled={!connected}
            onClick={() => applyPreset('balanced')}
            className="py-1 px-2 rounded bg-[#080C14] border border-slate-800 text-[11px] text-slate-300 hover:border-slate-600 whitespace-nowrap truncate"
          >
            Balanced
          </button>
          <button
            type="button"
            disabled={!connected}
            onClick={() => applyPreset('aggressive')}
            className="py-1 px-2 rounded bg-[#080C14] border border-slate-800 text-[11px] text-slate-300 hover:border-slate-600 whitespace-nowrap truncate"
          >
            Fast Pull
          </button>
        </div>
      </div>

      {/* Coils & Load Disturbance Testing */}
      <div className="border-t border-slate-800/80 pt-4 flex flex-col gap-3">
        <span className="text-xs font-medium text-slate-300">Digital Coils &amp; Plant Load</span>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={!connected}
            onClick={() => onWriteParams({ systemRun: !(telemetry?.systemRun ?? true) })}
            className={`py-1.5 px-2 rounded border text-xs font-medium transition-colors whitespace-nowrap ${
              telemetry?.systemRun
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-200'
                : 'bg-rose-500/15 border-rose-500/50 text-rose-200'
            }`}
          >
            {telemetry?.systemRun ? 'Run: ON' : 'Run: OFF'}
          </button>

          <button
            type="button"
            disabled={!connected}
            onClick={() => onWriteParams({ antiWindup: !(telemetry?.antiWindup ?? true) })}
            className={`py-1.5 px-2 rounded border text-xs font-medium transition-colors whitespace-nowrap ${
              telemetry?.antiWindup
                ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200'
                : 'bg-[#080C14] border-slate-800 text-slate-400'
            }`}
          >
            Windup: {telemetry?.antiWindup ? 'Clamp' : 'Off'}
          </button>

          <button
            type="button"
            disabled={!connected}
            onClick={() => onWriteParams({ defrostActive: !(telemetry?.defrostActive ?? false) })}
            className={`py-1.5 px-2 rounded border text-xs font-medium transition-colors whitespace-nowrap ${
              telemetry?.defrostActive
                ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                : 'bg-[#080C14] border-slate-800 text-slate-400'
            }`}
          >
            Defrost: {telemetry?.defrostActive ? 'ON' : 'OFF'}
          </button>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Heat Load Disturbance (Reg 0x0012)</span>
            <span className="font-mono text-slate-200 tabular-nums">{Math.round(loadDraft)} W</span>
          </div>
          <input
            type="range"
            min="0"
            max="3000"
            step="50"
            disabled={!connected}
            value={loadDraft}
            onChange={(e) => setLoadDraft(parseFloat(e.target.value))}
            onMouseUp={() => onWriteParams({ heatLoadWatts: loadDraft })}
            onTouchEnd={() => onWriteParams({ heatLoadWatts: loadDraft })}
            className="w-full accent-cyan-400 cursor-pointer"
          />
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              disabled={!connected}
              onClick={() => {
                setLoadDraft(350);
                onWriteParams({ heatLoadWatts: 350 });
              }}
              className="py-1 rounded bg-[#080C14] border border-slate-800 text-[11px] text-slate-400 hover:text-slate-200"
            >
              Nominal 350W
            </button>
            <button
              type="button"
              disabled={!connected}
              onClick={() => {
                setLoadDraft(1400);
                onWriteParams({ heatLoadWatts: 1400 });
              }}
              className="py-1 rounded bg-[#080C14] border border-slate-800 text-[11px] text-slate-400 hover:text-slate-200"
            >
              Door Open 1.4kW
            </button>
            <button
              type="button"
              disabled={!connected}
              onClick={() => {
                setLoadDraft(2400);
                onWriteParams({ heatLoadWatts: 2400 });
              }}
              className="py-1 rounded bg-[#080C14] border border-slate-800 text-[11px] text-slate-400 hover:text-slate-200"
            >
              Warm Batch 2.4kW
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
