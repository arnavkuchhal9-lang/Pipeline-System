import React from 'react';
import { BarChart3, Loader2, Play, ShieldCheck, X } from 'lucide-react';
import { BenchmarkReport } from '../types';

interface BenchmarkModalProps {
  open: boolean;
  societyName: string;
  report: BenchmarkReport | null;
  running: boolean;
  onRun: () => void;
  onClose: () => void;
}

export const BenchmarkModal: React.FC<BenchmarkModalProps> = ({
  open,
  societyName,
  report,
  running,
  onRun,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-3xl rounded-2xl panel-card overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700/60">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Controlled Validation Benchmark</h2>
              <p className="text-xs text-slate-400">
                Hidden-leak Monte Carlo evaluation on <span className="text-cyan-300">{societyName}</span>
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-900/70 border border-slate-800 px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Injects random hidden leaks across pipes, hides the ground truth from the localizer, and reports Top-1 / Top-3 / Top-5 accuracy & false alarms.
              </span>
            </div>
            <button
              onClick={onRun}
              disabled={running}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold text-xs transition shrink-0"
            >
              {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {running ? 'Running Trials…' : report ? 'Re-Run Suite' : 'Run Evaluation'}
            </button>
          </div>

          {report ? (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-900/90 text-slate-400 uppercase tracking-wider text-[10px]">
                  <tr>
                    <th className="px-3.5 py-2.5">Measurement Regime</th>
                    <th className="px-3 py-2.5 text-center">Sensors</th>
                    <th className="px-3 py-2.5 text-right">Top-1</th>
                    <th className="px-3 py-2.5 text-right">Top-3</th>
                    <th className="px-3 py-2.5 text-right">Top-5</th>
                    <th className="px-3 py-2.5 text-right">Mean Rank</th>
                    <th className="px-3 py-2.5 text-right">False Alarms</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80 bg-slate-950/50">
                  {report.regimes.map((r) => (
                    <tr key={r.regime} className="hover:bg-slate-900/60">
                      <td className="px-3.5 py-2.5 font-medium text-slate-200">{r.regime}</td>
                      <td className="px-3 py-2.5 text-center font-mono text-slate-400">{r.sensorCount}</td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-cyan-300">{r.top1Pct}%</td>
                      <td className="px-3 py-2.5 text-right font-mono font-semibold text-emerald-300">{r.top3Pct}%</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-200">{r.top5Pct}%</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-300">{r.meanRank.toFixed(2)}</td>
                      <td
                        className={`px-3 py-2.5 text-right font-mono font-semibold ${
                          r.falseAlarmPct > 20 ? 'text-amber-300' : 'text-emerald-300'
                        }`}
                      >
                        {r.falseAlarmPct}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="py-12 text-center text-sm text-slate-400 border border-dashed border-slate-800 rounded-xl">
              Click <strong className="text-emerald-300">Run Evaluation</strong> to benchmark localization accuracy across clean, noisy, and sparse sensor setups on {societyName}.
            </div>
          )}

          {report && (
            <p className="text-[11px] text-slate-500">
              Note: Evaluated across {report.pipeCount} open pipe sections using uniform prior (no pipe-age bias) so scores reflect pure hydraulic observability.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
