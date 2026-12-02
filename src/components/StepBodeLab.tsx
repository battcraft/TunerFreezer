import React, { useMemo, useState } from 'react';
import { Activity, Play, Check } from 'lucide-react';
import { LoopMetrics } from '../hooks/useRefrigeratorClient';
import { ControlMode, LoopTelemetrySnapshot } from '../protocol/registerMap';

interface StepBodeLabProps {
  telemetry: LoopTelemetrySnapshot | null;
  history: LoopTelemetrySnapshot[];
  metrics: LoopMetrics;
  connected: boolean;
  onWriteParams: (params: Partial<{
    mode: ControlMode;
    setpointTemp: number;
    manualValveCmd: number;
    kp: number;
    ki: number;
    kd: number;
  }>) => boolean;
}

export const StepBodeLab: React.FC<StepBodeLabProps> = ({
  telemetry,
  history,
  metrics,
  connected,
  onWriteParams,
}) => {
  // Process Identification Inputs (can be auto-estimated from step history or manually refined)
  const [processGainK, setProcessGainK] = useState<string>('0.32'); // °C / % valve
  const [timeConstantTau, setTimeConstantTau] = useState<string>('48.0'); // seconds
  const [deadTimeL, setDeadTimeL] = useState<string>('4.5'); // seconds
  const [lambdaFactor, setLambdaFactor] = useState<string>('25.0'); // desired closed-loop tau

  const computedTunings = useMemo(() => {
    const K = Math.max(0.01, parseFloat(processGainK) || 0.32);
    const tau = Math.max(1, parseFloat(timeConstantTau) || 48);
    const L = Math.max(0.5, parseFloat(deadTimeL) || 4.5);
    const lambda = Math.max(2, parseFloat(lambdaFactor) || 25);

    // Ziegler-Nichols Open-Loop PID
    const znKp = (1.2 * tau) / (K * L);
    const znTi = 2 * L;
    const znTd = 0.5 * L;

    // Cohen-Coon PID
    const r = L / tau;
    const ccKp = (1 / (K * r)) * (4 / 3 + r / 4);
    const ccTi = L * ((32 + 6 * r) / (13 + 8 * r));
    const ccTd = L * (4 / (11 + 2 * r));

    // Lambda / IMC Tuning (smooth, zero-overshoot industrial favorite)
    const imcKp = tau / (K * (lambda + L));
    const imcTi = tau;
    const imcTd = 0.5 * L;

    const toRow = (name: string, note: string, kp: number, ti: number, td: number) => ({
      name,
      note,
      kp: Number(Math.min(99, kp).toFixed(2)),
      ki: Number(Math.min(5, kp / Math.max(0.5, ti)).toFixed(3)),
      kd: Number(Math.min(180, kp * td).toFixed(2)),
    });

    return [
      toRow('Lambda / IMC (Recommended)', 'Zero-overshoot smooth industrial hold', imcKp, imcTi, imcTd),
      toRow('Cohen-Coon', 'Handles dead-time dominant thermal lags', ccKp, ccTi, ccTd),
      toRow('Ziegler-Nichols', 'Fast quarter-decay step response', znKp, znTi, znTd),
    ];
  }, [processGainK, timeConstantTau, deadTimeL, lambdaFactor]);

  // Phase-plane trajectory (Error e vs dE/dt)
  const phasePoints = useMemo(() => {
    const recent = history.slice(-120);
    if (recent.length < 3) return [];
    const pts: Array<{ e: number; de: number }> = [];
    for (let i = 1; i < recent.length; i++) {
      const dt = Math.max(0.1, (recent[i].timestamp - recent[i - 1].timestamp) / 1000);
      const e1 = recent[i - 1].processTemp - recent[i - 1].setpointTemp;
      const e2 = recent[i].processTemp - recent[i].setpointTemp;
      pts.push({ e: e2, de: (e2 - e1) / dt });
    }
    return pts;
  }, [history]);

  const W = 440;
  const H = 260;
  const maxE = Math.max(5, ...phasePoints.map((p) => Math.abs(p.e)));
  const maxDe = Math.max(0.5, ...phasePoints.map((p) => Math.abs(p.de)));

  const px = (e: number) => W / 2 + (e / maxE) * (W / 2 - 28);
  const py = (de: number) => H / 2 - (de / maxDe) * (H / 2 - 24);

  const phasePath = phasePoints
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${px(p.e).toFixed(1)},${py(p.de).toFixed(1)}`)
    .join(' ');

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left: FOPDT Model & Tuning Synthesis */}
      <div className="lg:col-span-7 bg-[#0C121D] border border-slate-800/90 rounded-lg p-5 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Classical FOPDT PID Synthesis &amp; Step Tests
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Inject controlled setpoint or open-loop valve steps, then compute Lambda, Cohen-Coon, or Ziegler-Nichols gains.
            </p>
          </div>
        </div>

        {/* Controlled Step Injection Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            disabled={!connected || !telemetry}
            onClick={() =>
              telemetry && onWriteParams({ mode: 1, setpointTemp: Number((telemetry.setpointTemp - 3).toFixed(1)) })
            }
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#080C14] border border-slate-700 text-xs font-medium text-cyan-200 hover:border-cyan-500/60 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            Step SP -3.0 °C
          </button>
          <button
            type="button"
            disabled={!connected || !telemetry}
            onClick={() =>
              telemetry && onWriteParams({ mode: 1, setpointTemp: Number((telemetry.setpointTemp + 3).toFixed(1)) })
            }
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#080C14] border border-slate-700 text-xs font-medium text-amber-200 hover:border-amber-500/60 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            Step SP +3.0 °C
          </button>
          <button
            type="button"
            disabled={!connected}
            onClick={() => onWriteParams({ mode: 0, manualValveCmd: 65 })}
            className="flex items-center justify-center gap-1.5 px-3 py-2 rounded bg-[#080C14] border border-slate-700 text-xs font-medium text-emerald-200 hover:border-emerald-500/60 transition-colors"
          >
            <Play className="w-3.5 h-3.5" />
            Open-Loop Step 65%
          </button>
        </div>

        {/* FOPDT Parameters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">
              Process Gain K (°C/%)
            </label>
            <input
              type="number"
              step="0.02"
              value={processGainK}
              onChange={(e) => setProcessGainK(e.target.value)}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">
              Time Constant τ (s)
            </label>
            <input
              type="number"
              step="1"
              value={timeConstantTau}
              onChange={(e) => setTimeConstantTau(e.target.value)}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">
              Dead Time L (s)
            </label>
            <input
              type="number"
              step="0.5"
              value={deadTimeL}
              onChange={(e) => setDeadTimeL(e.target.value)}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">
              IMC Lambda λ (s)
            </label>
            <input
              type="number"
              step="1"
              value={lambdaFactor}
              onChange={(e) => setLambdaFactor(e.target.value)}
              className="w-full bg-[#080C14] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-100"
            />
          </div>
        </div>

        {/* Computed Tuning Matrix */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400 font-mono">
                <th className="py-2 pr-3 font-medium">Method</th>
                <th className="py-2 px-3 font-medium text-right">Kp</th>
                <th className="py-2 px-3 font-medium text-right">Ki</th>
                <th className="py-2 px-3 font-medium text-right">Kd</th>
                <th className="py-2 pl-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {computedTunings.map((row) => (
                <tr key={row.name} className="hover:bg-slate-800/30">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-slate-100">{row.name}</div>
                    <div className="text-[11px] text-slate-400">{row.note}</div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-cyan-300">
                    {row.kp.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-300">
                    {row.ki.toFixed(3)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-300">
                    {row.kd.toFixed(2)}
                  </td>
                  <td className="py-2.5 pl-3 text-right">
                    <button
                      type="button"
                      disabled={!connected}
                      onClick={() =>
                        onWriteParams({ mode: 1, kp: row.kp, ki: row.ki, kd: row.kd })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-cyan-500/15 border border-cyan-500/40 text-cyan-200 hover:bg-cyan-500/25 transition-colors whitespace-nowrap"
                    >
                      <Check className="w-3 h-3" />
                      Apply
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Right: Phase-Plane Stability Trajectory */}
      <div className="lg:col-span-5 bg-[#0C121D] border border-slate-800/90 rounded-lg p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Phase-Plane Stability Portrait
            </h2>
          </div>
          <span className="text-xs font-mono text-slate-400">Error (e) vs Rate (de/dt)</span>
        </div>

        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto bg-[#080C14] border border-slate-800/70 rounded">
          {/* Crosshair origin (0,0) = perfect equilibrium */}
          <line x1={W / 2} y1={14} x2={W / 2} y2={H - 14} stroke="#1E293B" strokeWidth="1" />
          <line x1={14} y1={H / 2} x2={W - 14} y2={H / 2} stroke="#1E293B" strokeWidth="1" />
          <circle cx={W / 2} cy={H / 2} r="18" fill="none" stroke="#10B981" strokeOpacity="0.35" strokeDasharray="3 3" />

          <text x={W - 18} y={H / 2 - 6} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
            +Error (°C)
          </text>
          <text x={W / 2 + 6} y={24} className="fill-slate-500 text-[10px] font-mono">
            +dE/dt (°C/s)
          </text>

          {phasePath && <path d={phasePath} fill="none" stroke="#06B6D4" strokeWidth="1.75" strokeOpacity="0.85" />}

          {phasePoints.length > 0 && (
            <circle
              cx={px(phasePoints[phasePoints.length - 1].e)}
              cy={py(phasePoints[phasePoints.length - 1].de)}
              r="4.5"
              fill="#F59E0B"
              stroke="#070B12"
              strokeWidth="1.5"
            />
          )}
        </svg>

        <div className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
          <div className="p-2.5 rounded bg-[#080C14] border border-slate-800/70">
            <div className="text-slate-400 text-[11px]">IAE (Last 20s)</div>
            <div className="text-base font-semibold text-slate-100 mt-0.5">{metrics.iae.toFixed(2)} °C·s</div>
          </div>
          <div className="p-2.5 rounded bg-[#080C14] border border-slate-800/70">
            <div className="text-slate-400 text-[11px]">Zero-Crossings</div>
            <div className="text-base font-semibold text-slate-100 mt-0.5">{metrics.oscillationIndex} cycles</div>
          </div>
          <div className="p-2.5 rounded bg-[#080C14] border border-slate-800/70">
            <div className="text-slate-400 text-[11px]">Rise Time (10–90%)</div>
            <div className="text-base font-semibold text-slate-100 mt-0.5">
              {metrics.riseTimeSec !== null ? `${metrics.riseTimeSec.toFixed(1)} s` : '—'}
            </div>
          </div>
          <div className="p-2.5 rounded bg-[#080C14] border border-slate-800/70">
            <div className="text-slate-400 text-[11px]">Settling Time</div>
            <div className="text-base font-semibold text-slate-100 mt-0.5">
              {metrics.settlingTimeSec !== null ? `${metrics.settlingTimeSec.toFixed(1)} s` : 'Settling...'}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
