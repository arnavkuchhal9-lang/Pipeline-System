import React from 'react';
import { DIURNAL_CURVE_24H } from '../engine/hydraulics';
import { CandidatePipe, SensorAnomaly } from '../types';

export const DiurnalDemandChart: React.FC<{
  hour: number;
  onChangeHour: (h: number) => void;
}> = ({ hour, onChangeHour }) => {
  const W = 380;
  const H = 128;
  const padL = 28;
  const padR = 12;
  const padT = 14;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxV = 2.0;

  const pts = DIURNAL_CURVE_24H.map((v, i) => {
    const x = padL + (i / 23) * plotW;
    const y = padT + plotH - (v / maxV) * plotH;
    return [x, y] as const;
  });

  const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const areaD = `${lineD} L ${pts[pts.length - 1][0].toFixed(1)} ${(padT + plotH).toFixed(1)} L ${padL} ${(padT + plotH).toFixed(1)} Z`;

  const selX = padL + (hour / 23) * plotW;
  const i0 = Math.floor(hour) % 24;
  const i1 = (i0 + 1) % 24;
  const frac = hour - Math.floor(hour);
  const selV = DIURNAL_CURVE_24H[i0] * (1 - frac) + DIURNAL_CURVE_24H[i1] * frac;
  const selY = padT + plotH - (selV / maxV) * plotH;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-slate-400">24-Hr Society Demand Profile</span>
        <span className="font-mono text-cyan-300">
          {String(Math.floor(hour)).padStart(2, '0')}:00 · {selV.toFixed(2)}× base
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto cursor-pointer select-none"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = ((e.clientX - rect.left) / rect.width) * W;
          const h = Math.round(((x - padL) / plotW) * 23);
          onChangeHour(Math.max(0, Math.min(23, h)));
        }}
      >
        <defs>
          <linearGradient id="diurnalGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.38" />
            <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0.5, 1.0, 1.5].map((tick) => {
          const y = padT + plotH - (tick / maxV) * plotH;
          return (
            <g key={tick}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#1e293b" strokeDasharray="3 3" />
              <text x={padL - 5} y={y + 3} textAnchor="end" fill="#64748b" fontSize="9" fontFamily="monospace">
                {tick.toFixed(1)}
              </text>
            </g>
          );
        })}
        <path d={areaD} fill="url(#diurnalGrad)" />
        <path d={lineD} fill="none" stroke="#22d3ee" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        <line x1={selX} y1={padT} x2={selX} y2={padT + plotH} stroke="#f59e0b" strokeWidth="1.5" strokeDasharray="3 2" />
        <circle cx={selX} cy={selY} r="4.5" fill="#f59e0b" stroke="#0f172a" strokeWidth="2" />
        {[0, 6, 12, 18, 23].map((t) => {
          const x = padL + (t / 23) * plotW;
          return (
            <text key={t} x={x} y={H - 5} textAnchor="middle" fill="#64748b" fontSize="9" fontFamily="monospace">
              {String(t).padStart(2, '0')}h
            </text>
          );
        })}
      </svg>
    </div>
  );
};

export const CandidateProbabilityChart: React.FC<{
  candidates: CandidatePipe[];
  revealedPipeId?: string | null;
  onSelectPipe: (pipeId: string) => void;
}> = ({ candidates, revealedPipeId, onSelectPipe }) => {
  const top = candidates.slice(0, 6);
  if (top.length === 0) {
    return <div className="text-xs text-slate-500 py-4 text-center">Run detection to rank candidate pipe sections.</div>;
  }
  const maxP = Math.max(25, ...top.map((c) => c.probability));

  return (
    <div className="space-y-2">
      {top.map((c) => {
        const isTrue = revealedPipeId === c.pipeId;
        const barW = Math.max(3, (c.probability / maxP) * 100);
        const barColor =
          c.rank === 1 ? 'from-rose-500 to-orange-400' : c.rank <= 3 ? 'from-amber-500 to-yellow-400' : 'from-cyan-500 to-sky-400';
        return (
          <button
            key={c.pipeId}
            onClick={() => onSelectPipe(c.pipeId)}
            className={`w-full text-left rounded-lg px-2.5 py-1.5 transition hover:bg-slate-800/70 ${
              isTrue ? 'ring-1 ring-emerald-400/70 bg-emerald-950/20' : ''
            }`}
          >
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="truncate text-slate-200 font-medium">
                <span className="font-mono text-slate-400 mr-1.5">#{c.rank}</span>
                {c.label}
                {isTrue && <span className="ml-1.5 text-[10px] text-emerald-300 font-mono">✓ TRUE</span>}
              </span>
              <span className="font-mono font-semibold text-white">{c.probability.toFixed(1)}%</span>
            </div>
            <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full rounded-full bg-gradient-to-r ${barColor} transition-all duration-500`}
                style={{ width: `${barW}%` }}
              />
            </div>
          </button>
        );
      })}
    </div>
  );
};

export const SensorResidualChart: React.FC<{ anomalies: SensorAnomaly[] }> = ({ anomalies }) => {
  if (anomalies.length === 0) return null;
  const maxAbsZ = Math.max(3, ...anomalies.map((a) => Math.abs(a.zScore)));

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-slate-400">
        <span>Sensor Residuals (Observed − Baseline)</span>
        <span className="font-mono">threshold ±2.2σ</span>
      </div>
      {anomalies.map((a) => {
        const pct = Math.min(50, (Math.abs(a.zScore) / maxAbsZ) * 48);
        const positive = a.zScore >= 0;
        const barColor = a.flagged ? 'bg-rose-500' : 'bg-emerald-400';
        return (
          <div key={a.sensorId} className="grid grid-cols-[78px_1fr_54px] items-center gap-2 text-[11px]">
            <span className="font-mono text-slate-300 truncate" title={a.label}>
              {a.sensorId}
            </span>
            <div className="relative h-3 rounded bg-slate-800/90 overflow-hidden">
              {/* Zero line */}
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-500/80" />
              <div
                className={`absolute top-0.5 bottom-0.5 rounded-sm transition-all duration-500 ${barColor}`}
                style={{
                  left: positive ? '50%' : `${50 - pct}%`,
                  width: `${pct}%`,
                }}
              />
            </div>
            <span
              className={`text-right font-mono font-semibold ${
                a.flagged ? 'text-rose-300' : 'text-emerald-300'
              }`}
            >
              {a.zScore >= 0 ? '+' : ''}
              {a.zScore.toFixed(1)}σ
            </span>
          </div>
        );
      })}
    </div>
  );
};
