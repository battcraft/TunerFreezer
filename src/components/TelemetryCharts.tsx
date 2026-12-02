import React, { useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { LoopTelemetrySnapshot } from '../protocol/registerMap';

interface TelemetryChartsProps {
  history: LoopTelemetrySnapshot[];
}

type TimeWindowSec = 30 | 120 | 300;

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({ history }) => {
  const [windowSec, setWindowSec] = useState<TimeWindowSec>(120);
  const [paused, setPaused] = useState(false);
  const [frozenSamples, setFrozenSamples] = useState<LoopTelemetrySnapshot[]>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showEvap, setShowEvap] = useState(true);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const togglePause = () => {
    if (!paused) {
      setFrozenSamples(history);
      setPaused(true);
    } else {
      setPaused(false);
    }
  };

  const activeSource = paused ? frozenSamples : history;

  const samples = useMemo(() => {
    if (activeSource.length === 0) return [];
    const latestTs = activeSource[activeSource.length - 1].timestamp;
    const cutoff = latestTs - windowSec * 1000;
    return activeSource.filter((s) => s.timestamp >= cutoff);
  }, [activeSource, windowSec]);

  // SVG coordinate layout
  const W = 860;
  const H1 = 270; // Temp & Valve chart
  const H2 = 155; // PID Term decomposition chart
  const PAD = { top: 20, right: 56, bottom: 26, left: 56 };
  const plotW = W - PAD.left - PAD.right;
  const plotH1 = H1 - PAD.top - PAD.bottom;
  const plotH2 = H2 - 16 - 24;

  const { minTemp, maxTemp } = useMemo(() => {
    if (samples.length === 0) return { minTemp: -28, maxTemp: 10 };
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of samples) {
      lo = Math.min(lo, s.processTemp, s.setpointTemp - s.deadband);
      hi = Math.max(hi, s.processTemp, s.setpointTemp + s.deadband);
      if (showEvap) {
        lo = Math.min(lo, s.evapCoilTemp);
        hi = Math.max(hi, s.evapCoilTemp);
      }
    }
    const span = Math.max(4, hi - lo);
    return {
      minTemp: Math.floor((lo - span * 0.14) * 2) / 2,
      maxTemp: Math.ceil((hi + span * 0.14) * 2) / 2,
    };
  }, [samples, showEvap]);

  const xForIdx = (i: number) => {
    if (samples.length <= 1) return PAD.left + plotW;
    return PAD.left + (i / (samples.length - 1)) * plotW;
  };

  const yTemp = (t: number) => {
    const norm = (t - minTemp) / Math.max(0.1, maxTemp - minTemp);
    return PAD.top + plotH1 - norm * plotH1;
  };

  const yPct = (p: number) => {
    const clamped = Math.max(0, Math.min(100, p));
    return PAD.top + plotH1 - (clamped / 100) * plotH1;
  };

  const yTerm = (v: number) => {
    const clamped = Math.max(-50, Math.min(110, v));
    const norm = (clamped - -50) / 160;
    return 16 + plotH2 - norm * plotH2;
  };

  const buildPath = (pts: Array<[number, number]>) => {
    if (pts.length === 0) return '';
    return pts.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  };

  const pvPath = useMemo(
    () => buildPath(samples.map((s, i) => [xForIdx(i), yTemp(s.processTemp)])),
    [samples, minTemp, maxTemp]
  );

  const spPath = useMemo(
    () => buildPath(samples.map((s, i) => [xForIdx(i), yTemp(s.setpointTemp)])),
    [samples, minTemp, maxTemp]
  );

  const evapPath = useMemo(
    () => buildPath(samples.map((s, i) => [xForIdx(i), yTemp(s.evapCoilTemp)])),
    [samples, minTemp, maxTemp]
  );

  const opPath = useMemo(
    () => buildPath(samples.map((s, i) => [xForIdx(i), yPct(s.valveOutput)])),
    [samples]
  );

  const opAreaPath = useMemo(() => {
    if (samples.length < 2) return '';
    const line = samples.map((s, i) => `${xForIdx(i).toFixed(1)},${yPct(s.valveOutput).toFixed(1)}`).join(' L');
    const firstX = xForIdx(0).toFixed(1);
    const lastX = xForIdx(samples.length - 1).toFixed(1);
    const baseY = (PAD.top + plotH1).toFixed(1);
    return `M${firstX},${baseY} L${line} L${lastX},${baseY} Z`;
  }, [samples]);

  const spBandPath = useMemo(() => {
    if (samples.length < 2) return '';
    const topPts = samples.map((s, i) => `${xForIdx(i).toFixed(1)},${yTemp(s.setpointTemp + Math.max(0.2, s.deadband)).toFixed(1)}`);
    const botPts = [...samples]
      .reverse()
      .map((s, revI) => {
        const i = samples.length - 1 - revI;
        return `${xForIdx(i).toFixed(1)},${yTemp(s.setpointTemp - Math.max(0.2, s.deadband)).toFixed(1)}`;
      });
    return `M${topPts.join(' L')} L${botPts.join(' L')} Z`;
  }, [samples, minTemp, maxTemp]);

  const pPath = useMemo(() => buildPath(samples.map((s, i) => [xForIdx(i), yTerm(s.pTerm)])), [samples]);
  const iPath = useMemo(() => buildPath(samples.map((s, i) => [xForIdx(i), yTerm(s.iTerm)])), [samples]);
  const dPath = useMemo(() => buildPath(samples.map((s, i) => [xForIdx(i), yTerm(s.dTerm)])), [samples]);

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (samples.length < 2 || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const norm = Math.max(0, Math.min(1, (relX - PAD.left) / plotW));
    const idx = Math.round(norm * (samples.length - 1));
    setHoverIdx(idx);
  };

  const inspected =
    hoverIdx !== null && samples[hoverIdx]
      ? samples[hoverIdx]
      : samples[samples.length - 1] ?? null;

  const tempTicks = useMemo(() => {
    const count = 5;
    const ticks: number[] = [];
    for (let i = 0; i <= count; i++) {
      ticks.push(minTemp + ((maxTemp - minTemp) * i) / count);
    }
    return ticks;
  }, [minTemp, maxTemp]);

  return (
    <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-4 flex flex-col gap-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <h2 className="text-sm font-semibold text-slate-100 tracking-tight">
            Thermal Response &amp; EEV Actuator Trace
          </h2>
          <div className="hidden sm:flex items-center gap-3 text-xs text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-cyan-400 inline-block" />
              PV Temp
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 border-t border-dashed border-amber-400 inline-block" />
              Setpoint
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-emerald-400 inline-block" />
              Valve OP %
            </span>
            {showEvap && (
              <span className="flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-indigo-400/80 inline-block" />
                Evap Coil
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowEvap((v) => !v)}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
              showEvap
                ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-200'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Evap Trace
          </button>

          <div className="flex items-center bg-slate-900/90 border border-slate-800 rounded p-0.5">
            {([30, 120, 300] as TimeWindowSec[]).map((sec) => (
              <button
                key={sec}
                type="button"
                onClick={() => setWindowSec(sec)}
                className={`px-2.5 py-1 text-xs font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                  windowSec === sec
                    ? 'bg-slate-700 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sec < 60 ? `${sec}s` : `${sec / 60}m`}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={togglePause}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
              paused
                ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
            }`}
          >
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {paused ? 'Resume' : 'Freeze'}
          </button>
        </div>
      </div>

      {/* Crosshair Readout Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-[#080C14] border border-slate-800/70 rounded text-xs font-mono tabular-nums">
        {inspected ? (
          <>
            <div className="flex flex-wrap items-center gap-4 text-slate-300">
              <span className="text-slate-500">
                {new Date(inspected.timestamp).toLocaleTimeString()}
              </span>
              <span>
                PV <strong className="text-cyan-400">{inspected.processTemp.toFixed(2)} °C</strong>
              </span>
              <span>
                SP <strong className="text-amber-400">{inspected.setpointTemp.toFixed(2)} °C</strong>
              </span>
              <span>
                ERR{' '}
                <strong
                  className={
                    Math.abs(inspected.processTemp - inspected.setpointTemp) > 0.5
                      ? 'text-rose-400'
                      : 'text-emerald-400'
                  }
                >
                  {(inspected.processTemp - inspected.setpointTemp >= 0 ? '+' : '') +
                    (inspected.processTemp - inspected.setpointTemp).toFixed(2)}{' '}
                  °C
                </strong>
              </span>
              <span>
                VALVE <strong className="text-emerald-400">{inspected.valveOutput.toFixed(1)}%</strong>
              </span>
            </div>
            <div className="flex items-center gap-3 text-slate-400">
              <span>P {inspected.pTerm.toFixed(1)}%</span>
              <span>I {inspected.iTerm.toFixed(1)}%</span>
              <span>D {inspected.dTerm.toFixed(1)}%</span>
            </div>
          </>
        ) : (
          <span className="text-slate-500">Awaiting binary sensor dump from Refrigerator Server v1...</span>
        )}
      </div>

      {/* Primary Temp + Valve Dual-Axis SVG */}
      <div className="relative w-full">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H1}`}
          className="w-full h-auto select-none cursor-crosshair block"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal grid lines & Left Temp / Right Valve % axis */}
          {tempTicks.map((t, idx) => {
            const y = yTemp(t);
            const pctLabel = Math.round((idx / (tempTicks.length - 1)) * 100);
            return (
              <g key={idx}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={W - PAD.right}
                  y2={y}
                  stroke="#1E293B"
                  strokeWidth="1"
                  strokeDasharray={idx === 0 || idx === tempTicks.length - 1 ? undefined : '2 3'}
                />
                <text
                  x={PAD.left - 8}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[10px] font-mono"
                >
                  {t.toFixed(1)}°
                </text>
                <text
                  x={W - PAD.right + 8}
                  y={yPct(pctLabel) + 3}
                  textAnchor="start"
                  className="fill-emerald-500/80 text-[10px] font-mono"
                >
                  {pctLabel}%
                </text>
              </g>
            );
          })}

          {/* Vertical time grid lines */}
          {[0.25, 0.5, 0.75].map((frac) => {
            const x = PAD.left + plotW * frac;
            return (
              <line
                key={frac}
                x1={x}
                y1={PAD.top}
                x2={x}
                y2={H1 - PAD.bottom}
                stroke="#1E293B"
                strokeWidth="1"
                strokeDasharray="2 4"
              />
            );
          })}

          {/* Setpoint Tolerance Band */}
          {spBandPath && <path d={spBandPath} fill="rgba(245, 158, 11, 0.08)" />}

          {/* Valve Output Area & Line */}
          {opAreaPath && <path d={opAreaPath} fill="rgba(16, 185, 129, 0.09)" />}
          {opPath && <path d={opPath} fill="none" stroke="#10B981" strokeWidth="1.5" strokeOpacity="0.85" />}

          {/* Evaporator Coil Line */}
          {showEvap && evapPath && (
            <path d={evapPath} fill="none" stroke="#818CF8" strokeWidth="1.25" strokeOpacity="0.65" />
          )}

          {/* Setpoint Reference Line */}
          {spPath && (
            <path
              d={spPath}
              fill="none"
              stroke="#F59E0B"
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
          )}

          {/* Primary Process Temp (PV) Curve */}
          {pvPath && <path d={pvPath} fill="none" stroke="#06B6D4" strokeWidth="2.25" />}

          {/* Axis Labels */}
          <text x={PAD.left} y={12} className="fill-slate-500 text-[10px] font-mono">
            TEMP (°C)
          </text>
          <text x={W - PAD.right} y={12} textAnchor="end" className="fill-emerald-500/70 text-[10px] font-mono">
            VALVE OP (%)
          </text>

          {/* Time axis labels */}
          {samples.length > 1 && (
            <>
              <text x={PAD.left} y={H1 - 7} className="fill-slate-500 text-[10px] font-mono">
                {new Date(samples[0].timestamp).toLocaleTimeString()}
              </text>
              <text x={PAD.left + plotW / 2} y={H1 - 7} textAnchor="middle" className="fill-slate-500 text-[10px] font-mono">
                Window: {windowSec}s ({samples.length} samples)
              </text>
              <text x={W - PAD.right} y={H1 - 7} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
                {new Date(samples[samples.length - 1].timestamp).toLocaleTimeString()}
              </text>
            </>
          )}

          {/* Hover Crosshair */}
          {hoverIdx !== null && samples[hoverIdx] && (
            <g>
              <line
                x1={xForIdx(hoverIdx)}
                y1={PAD.top}
                x2={xForIdx(hoverIdx)}
                y2={H1 - PAD.bottom}
                stroke="#94A3B8"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <circle
                cx={xForIdx(hoverIdx)}
                cy={yTemp(samples[hoverIdx].processTemp)}
                r="4"
                fill="#06B6D4"
                stroke="#070B12"
                strokeWidth="1.5"
              />
              <circle
                cx={xForIdx(hoverIdx)}
                cy={yPct(samples[hoverIdx].valveOutput)}
                r="3.5"
                fill="#10B981"
                stroke="#070B12"
                strokeWidth="1.5"
              />
            </g>
          )}
        </svg>
      </div>

      {/* Secondary Chart: PID Term Decomposition */}
      <div className="border-t border-slate-800/80 pt-3">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs font-semibold text-slate-300">
            PID Component Contribution (% Valve Effort)
          </span>
          <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400">
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-sky-400 inline-block" /> P-Term
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-amber-400 inline-block" /> I-Term
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2.5 h-0.5 bg-rose-400 inline-block" /> D-Term
            </span>
          </div>
        </div>

        <svg viewBox={`0 0 ${W} ${H2}`} className="w-full h-auto select-none block">
          {[-40, 0, 50, 100].map((v) => {
            const y = yTerm(v);
            return (
              <g key={v}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={W - PAD.right}
                  y2={y}
                  stroke={v === 0 ? '#334155' : '#1E293B'}
                  strokeWidth="1"
                  strokeDasharray={v === 0 ? undefined : '2 3'}
                />
                <text x={PAD.left - 8} y={y + 3} textAnchor="end" className="fill-slate-500 text-[10px] font-mono">
                  {v}%
                </text>
              </g>
            );
          })}
          {pPath && <path d={pPath} fill="none" stroke="#38BDF8" strokeWidth="1.5" />}
          {iPath && <path d={iPath} fill="none" stroke="#FBBF24" strokeWidth="1.5" />}
          {dPath && <path d={dPath} fill="none" stroke="#FB7185" strokeWidth="1.35" />}
          {hoverIdx !== null && samples[hoverIdx] && (
            <line
              x1={xForIdx(hoverIdx)}
              y1={16}
              x2={xForIdx(hoverIdx)}
              y2={H2 - 24}
              stroke="#64748B"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}
        </svg>
      </div>
    </div>
  );
};
