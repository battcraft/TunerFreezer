import React from 'react';
import { CONTROL_MODE_INFO, LoopTelemetrySnapshot } from '../protocol/registerMap';

interface PlantSchematicProps {
  telemetry: LoopTelemetrySnapshot | null;
}

export const PlantSchematic: React.FC<PlantSchematicProps> = ({ telemetry }) => {
  const pv = telemetry?.processTemp ?? 0;
  const sp = telemetry?.setpointTemp ?? -18;
  const evap = telemetry?.evapCoilTemp ?? -22;
  const ret = telemetry?.returnTemp ?? -15;
  const amb = telemetry?.ambientTemp ?? 25;
  const valve = telemetry?.valveOutput ?? 0;
  const comp = telemetry?.compressorLoad ?? 0;
  const load = telemetry?.heatLoadWatts ?? 0;
  const defrost = telemetry?.defrostActive ?? false;
  const run = telemetry?.systemRun ?? false;
  const modeLabel = telemetry ? CONTROL_MODE_INFO[telemetry.mode].short : 'Standby';

  const refrigerantActive = run && !defrost && valve > 2;

  return (
    <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h3 className="text-sm font-semibold text-slate-100">
          Refrigeration Loop P&amp;ID Schematic
        </h3>
        <div className="flex items-center gap-2 text-xs text-slate-400 font-mono">
          <span>{modeLabel}</span>
          <span aria-hidden="true">·</span>
          <span className={defrost ? 'text-amber-400' : run ? 'text-emerald-400' : 'text-slate-500'}>
            {defrost ? 'Defrost Heater Active' : run ? 'Compressor Enabled' : 'System Standby'}
          </span>
        </div>
      </div>

      <svg viewBox="0 0 820 205" className="w-full h-auto block select-none">
        {/* Piping loop background */}
        <path
          d="M 110 62 L 320 62 L 320 148 L 110 148 Z"
          fill="none"
          stroke="#1E293B"
          strokeWidth="8"
          strokeLinejoin="round"
        />
        <path
          d="M 320 62 L 620 62 L 620 148 L 320 148"
          fill="none"
          stroke="#1E293B"
          strokeWidth="8"
          strokeLinejoin="round"
        />

        {/* Active Refrigerant Flow Line */}
        <path
          d="M 110 62 L 620 62 L 620 148 L 110 148 Z"
          fill="none"
          stroke={defrost ? '#F59E0B' : refrigerantActive ? '#06B6D4' : '#334155'}
          strokeWidth="2.5"
          strokeDasharray={refrigerantActive ? '8 6' : undefined}
          strokeLinejoin="round"
        />

        {/* Condenser / Ambient Reject Block (Top Left) */}
        <g transform="translate(30, 32)">
          <rect width="128" height="60" rx="6" fill="#0F172A" stroke="#334155" strokeWidth="1.2" />
          <text x="12" y="21" className="fill-slate-400 text-[10px] font-mono">
            CONDENSER
          </text>
          <text x="12" y="42" className="fill-slate-100 text-[14px] font-mono font-semibold">
            {amb.toFixed(1)} °C
          </text>
          <text x="12" y="54" className="fill-slate-500 text-[9px] font-mono">
            AMBIENT SINK
          </text>
        </g>

        {/* Electronic Expansion Valve (EEV) Center Top */}
        <g transform="translate(274, 30)">
          <rect width="112" height="64" rx="6" fill="#0F172A" stroke="#10B981" strokeOpacity="0.6" strokeWidth="1.4" />
          {/* Bowtie valve glyph */}
          <polygon points="44,24 56,31 44,38" fill="#10B981" fillOpacity="0.85" />
          <polygon points="68,24 56,31 68,38" fill="#10B981" fillOpacity="0.85" />
          <line x1="56" y1="18" x2="56" y2="31" stroke="#10B981" strokeWidth="1.5" />
          <text x="56" y="14" textAnchor="middle" className="fill-slate-400 text-[9px] font-mono">
            EEV VALVE (OP)
          </text>
          <text x="56" y="55" textAnchor="middle" className="fill-emerald-400 text-[13px] font-mono font-bold">
            {valve.toFixed(1)}%
          </text>
        </g>

        {/* Insulated Cold Chamber + Evaporator Coil (Right) */}
        <g transform="translate(490, 22)">
          <rect
            width="298"
            height="160"
            rx="8"
            fill="#0A1322"
            stroke={telemetry?.highTempAlarm ? '#F43F5E' : '#1E3A5F'}
            strokeWidth="1.6"
          />
          <text x="14" y="22" className="fill-slate-400 text-[10px] font-mono">
            INSULATED CHAMBER · THERMAL ZONE
          </text>

          {/* Evaporator Coil serpentine */}
          <g transform="translate(18, 42)">
            <rect width="112" height="98" rx="5" fill="#0F172A" stroke="#334155" strokeWidth="1" />
            <path
              d="M 16 24 H 96 V 40 H 16 V 56 H 96 V 72 H 16"
              fill="none"
              stroke={defrost ? '#F59E0B' : '#818CF8'}
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <text x="10" y="15" className="fill-indigo-300 text-[9px] font-mono">
              EVAP COIL
            </text>
            <text x="10" y="90" className="fill-indigo-300 text-[12px] font-mono font-semibold">
              {evap.toFixed(2)} °C
            </text>
          </g>

          {/* Chamber PV / SP Readout */}
          <g transform="translate(144, 42)">
            <text x="0" y="14" className="fill-slate-400 text-[10px] font-mono">
              CABINET PV
            </text>
            <text x="0" y="42" className="fill-cyan-400 text-[24px] font-mono font-bold">
              {pv.toFixed(2)}°C
            </text>
            <text x="0" y="64" className="fill-amber-400 text-[12px] font-mono">
              SP: {sp.toFixed(2)} °C
            </text>
            <text x="0" y="84" className="fill-slate-400 text-[11px] font-mono">
              Return: {ret.toFixed(2)} °C
            </text>
            <text x="0" y="102" className="fill-slate-400 text-[11px] font-mono">
              Load: {Math.round(load)} W
            </text>
          </g>
        </g>

        {/* Compressor Block (Bottom Left) */}
        <g transform="translate(152, 118)">
          <rect width="150" height="60" rx="6" fill="#0F172A" stroke="#334155" strokeWidth="1.2" />
          <circle cx="28" cy="30" r="14" fill="none" stroke={run ? '#06B6D4' : '#475569'} strokeWidth="1.8" />
          <path d="M 22 22 L 38 30 L 22 38 Z" fill={run ? '#06B6D4' : '#475569'} />
          <text x="52" y="23" className="fill-slate-400 text-[10px] font-mono">
            COMPRESSOR
          </text>
          <text x="52" y="43" className="fill-slate-100 text-[14px] font-mono font-semibold">
            {comp.toFixed(1)}%
          </text>
        </g>
      </svg>
    </div>
  );
};
