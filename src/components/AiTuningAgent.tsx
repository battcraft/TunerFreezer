import React, { useState } from 'react';
import { Bot, Send, CheckCircle2, AlertTriangle } from 'lucide-react';
import { LoopMetrics } from '../hooks/useRefrigeratorClient';
import { ControlMode, LoopTelemetrySnapshot } from '../protocol/registerMap';

interface RecommendedChange {
  parameter: string;
  value: number;
  reason: string;
}

interface AiTuneResponse {
  diagnosis: string;
  summary: string;
  confidence: string;
  recommendedChanges: RecommendedChange[];
}

interface AiTuningAgentProps {
  deviceName: string;
  telemetry: LoopTelemetrySnapshot | null;
  history: LoopTelemetrySnapshot[];
  metrics: LoopMetrics;
  connected: boolean;
  onApplyRecommendations: (params: Partial<{
    mode: ControlMode;
    setpointTemp: number;
    manualValveCmd: number;
    kp: number;
    ki: number;
    kd: number;
    deadband: number;
    derivativeTau: number;
    antiWindup: boolean;
  }>) => boolean;
}

const QUICK_PROMPTS = [
  'Analyze live telemetry & recommend optimal PID gains',
  'Reduce temperature oscillation & valve hunting',
  'Optimize for rapid batch pull-down to setpoint',
  'Evaluate steady-state error & integral windup',
];

export const AiTuningAgent: React.FC<AiTuningAgentProps> = ({
  deviceName,
  telemetry,
  history,
  metrics,
  connected,
  onApplyRecommendations,
}) => {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiTuneResponse | null>(null);
  const [appliedBanner, setAppliedBanner] = useState(false);

  const runAnalysis = async (queryText: string) => {
    const clean = queryText.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setAppliedBanner(false);

    try {
      const recentSamples = history.slice(-45).map((s) => ({
        tSec: Number(((s.timestamp - (history[0]?.timestamp ?? s.timestamp)) / 1000).toFixed(1)),
        pv: s.processTemp,
        sp: s.setpointTemp,
        valve: s.valveOutput,
        p: s.pTerm,
        i: s.iTerm,
        d: s.dTerm,
        evap: s.evapCoilTemp,
        loadW: s.heatLoadWatts,
      }));

      const res = await fetch('/api/ai/tune', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: clean,
          deviceName,
          currentTelemetry: telemetry,
          metrics,
          recentSamples,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Server returned ${res.status}`);
      }
      setResult(data as AiTuneResponse);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI Tuning Agent.');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyAll = () => {
    if (!result || !connected) return;
    const patch: Record<string, number | boolean> = {};
    for (const ch of result.recommendedChanges) {
      if (ch.parameter === 'antiWindup') {
        patch.antiWindup = ch.value >= 0.5;
      } else if (ch.parameter === 'mode') {
        patch.mode = Math.max(0, Math.min(3, Math.round(ch.value))) as ControlMode;
      } else {
        patch[ch.parameter] = ch.value;
      }
    }
    const ok = onApplyRecommendations(patch);
    if (ok) {
      setAppliedBanner(true);
    }
  };

  return (
    <div className="bg-[#0C121D] border border-slate-800/90 rounded-lg p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-slate-100">
            AI Control Systems Tuning Agent
          </h3>
        </div>
        <span className="text-xs font-mono text-slate-400">
          Analyzes live PV/SP/PID traces · Direct 0x05 register writes
        </span>
      </div>

      {/* Quick Diagnostic Actions */}
      <div className="flex flex-wrap gap-1.5">
        {QUICK_PROMPTS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading || !telemetry}
            onClick={() => {
              setPrompt(q);
              runAnalysis(q);
            }}
            className="px-2.5 py-1.5 rounded bg-[#080C14] border border-slate-800 text-xs text-slate-300 hover:border-cyan-500/50 hover:text-cyan-100 transition-colors disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Custom Prompt Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          runAnalysis(prompt);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ask the tuning agent (e.g., 'Overshoot is 12% after defrost, adjust Kd and Ki')..."
          className="flex-1 bg-[#080C14] border border-slate-700 rounded px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-500"
        />
        <button
          type="submit"
          disabled={loading || !prompt.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          {loading ? 'Analyzing...' : 'Analyze Loop'}
        </button>
      </form>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded bg-rose-500/10 border border-rose-500/40 text-xs text-rose-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="bg-[#080C14] border border-slate-800 rounded-md p-3.5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-cyan-300">{result.summary}</span>
            <span className="text-[11px] font-mono text-slate-400">
              Confidence: {result.confidence}
            </span>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
            {result.diagnosis}
          </p>

          {result.recommendedChanges.length > 0 && (
            <div className="border-t border-slate-800 pt-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-300">
                  Proposed Register Writes
                </span>
                <button
                  type="button"
                  disabled={!connected}
                  onClick={handleApplyAll}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-emerald-500/20 border border-emerald-500/50 text-emerald-200 text-xs font-semibold hover:bg-emerald-500/30 transition-colors disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Apply Recommended Registers
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {result.recommendedChanges.map((ch, idx) => (
                  <div
                    key={`${ch.parameter}-${idx}`}
                    className="flex flex-col gap-0.5 px-2.5 py-2 rounded bg-[#0C121D] border border-slate-800/80 text-xs"
                  >
                    <div className="flex items-center justify-between font-mono">
                      <span className="text-slate-300">{ch.parameter}</span>
                      <span className="text-cyan-400 font-semibold">{ch.value}</span>
                    </div>
                    <span className="text-[11px] text-slate-400">{ch.reason}</span>
                  </div>
                ))}
              </div>

              {appliedBanner && (
                <p className="text-xs font-mono text-emerald-400">
                  Sent 0x05 Write Request with {result.recommendedChanges.length} register update(s).
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
