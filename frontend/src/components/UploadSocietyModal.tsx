import React, { useRef, useState } from 'react';
import {
  Download,
  FileCode2,
  FileSpreadsheet,
  ImagePlus,
  Loader2,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { exportNetworkToEpanetInp } from '../engine/societies';
import { SocietyNetwork } from '../types';

interface UploadSocietyModalProps {
  open: boolean;
  currentNetwork: SocietyNetwork;
  observedReadings: Record<string, number>;
  busy: boolean;
  onClose: () => void;
  onUploadImage: (file: File, dataUrl: string, widthMeters: number) => Promise<void>;
  onUploadNetworkFile: (filename: string, content: string) => Promise<void>;
  onUploadReadingsCsv: (csvText: string) => void;
}

type TabId = 'image' | 'network' | 'csv';

function downloadText(filename: string, content: string, mime = 'text/plain') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const UploadSocietyModal: React.FC<UploadSocietyModalProps> = ({
  open,
  currentNetwork,
  observedReadings,
  busy,
  onClose,
  onUploadImage,
  onUploadNetworkFile,
  onUploadReadingsCsv,
}) => {
  const [tab, setTab] = useState<TabId>('image');
  const [widthMeters, setWidthMeters] = useState<number>(160);
  const [error, setError] = useState<string | null>(null);
  const [previewName, setPreviewName] = useState<string | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const networkInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const handleImageFile = (file: File) => {
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Please select a PNG, JPG, WEBP, or SVG society layout image.');
      return;
    }
    setPreviewName(file.name);
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        try {
          await onUploadImage(file, reader.result, widthMeters);
          onClose();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Failed to analyze image.');
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handleNetFile = (file: File) => {
    setError(null);
    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        try {
          await onUploadNetworkFile(file.name, reader.result);
          onClose();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not parse network file.');
        }
      }
    };
    reader.readAsText(file);
  };

  const handleCsvFile = (file: File) => {
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUploadReadingsCsv(reader.result);
        onClose();
      }
    };
    reader.readAsText(file);
  };

  const handleDownloadSampleCsv = () => {
    const rows = ['sensorId,value,unit'];
    currentNetwork.sensors.forEach((s) => {
      const val = observedReadings[s.id] ?? (s.type === 'pressure' ? 14.5 : 35.2);
      rows.push(`${s.id},${val.toFixed(2)},${s.type === 'pressure' ? 'm' : 'L/min'}`);
    });
    downloadText(`${currentNetwork.id}-readings.csv`, rows.join('\n'), 'text/csv');
  };

  const handleDownloadSampleJson = () => {
    const clone = { ...currentNetwork, backgroundImage: null };
    downloadText(`${currentNetwork.id}-network.json`, JSON.stringify(clone, null, 2), 'application/json');
  };

  const handleDownloadSampleInp = () => {
    downloadText(`${currentNetwork.id}.inp`, exportNetworkToEpanetInp(currentNetwork), 'text/plain');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl rounded-2xl panel-card overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-700/60">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-400/30 text-cyan-300">
              <UploadCloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Upload Your Society</h2>
              <p className="text-xs text-slate-400">
                Drop a society layout photo, blueprint, EPANET `.inp`, JSON network, or meter CSV
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex gap-1 p-2 mx-5 mt-4 rounded-xl bg-slate-900/80 border border-slate-800">
          {[
            { id: 'image' as TabId, label: 'Society Map / Photo', icon: <ImagePlus className="w-3.5 h-3.5" /> },
            { id: 'network' as TabId, label: 'JSON / EPANET .inp', icon: <FileCode2 className="w-3.5 h-3.5" /> },
            { id: 'csv' as TabId, label: 'Readings CSV', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg text-xs font-medium transition ${
                tab === t.id
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {tab === 'image' && (
            <>
              <div className="flex items-center justify-between gap-3 bg-slate-900/70 border border-slate-800 rounded-xl px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-medium text-slate-200">Society Plot Width (approx.)</div>
                  <div className="text-[11px] text-slate-400">Used to calibrate real pipe lengths in meters</div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={40}
                    max={800}
                    value={widthMeters}
                    onChange={(e) => setWidthMeters(Math.max(40, Number(e.target.value) || 160))}
                    className="w-20 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-right font-mono text-xs text-cyan-200 focus:outline-none focus:border-cyan-400"
                  />
                  <span className="text-xs text-slate-400 font-mono">m</span>
                </div>
              </div>

              <div
                onClick={() => imageInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleImageFile(f);
                }}
                className="group cursor-pointer rounded-2xl border-2 border-dashed border-slate-700 hover:border-cyan-400/70 bg-slate-900/40 hover:bg-cyan-950/20 p-8 text-center transition"
              >
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleImageFile(f);
                  }}
                />
                {busy ? (
                  <div className="flex flex-col items-center gap-2 text-cyan-300">
                    <Loader2 className="w-8 h-8 animate-spin" />
                    <span className="text-sm font-medium">Detecting society blocks & building pipe graph…</span>
                    {previewName && <span className="text-xs text-slate-400">{previewName}</span>}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <div className="p-3 rounded-2xl bg-cyan-500/10 text-cyan-300 group-hover:scale-105 transition">
                      <Sparkles className="w-7 h-7" />
                    </div>
                    <div className="text-sm font-semibold text-white">
                      Click or drag your society map / blueprint here
                    </div>
                    <div className="text-xs text-slate-400 max-w-sm">
                      Works with Google Maps screenshots, CAD site plans, builder brochures, or hand-drawn layouts
                      (PNG, JPG, WEBP, SVG). LeakLens auto-places blocks, ring main & sensors on top.
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'network' && (
            <>
              <div
                onClick={() => networkInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleNetFile(f);
                }}
                className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-700 hover:border-cyan-400/70 bg-slate-900/40 hover:bg-cyan-950/20 p-8 text-center transition"
              >
                <input
                  ref={networkInputRef}
                  type="file"
                  accept=".json,.geojson,.inp,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleNetFile(f);
                  }}
                />
                <FileCode2 className="w-8 h-8 text-cyan-300 mx-auto mb-2" />
                <div className="text-sm font-semibold text-white">Upload LeakLens `.json` or EPANET `.inp`</div>
                <div className="text-xs text-slate-400 mt-1">
                  Automatically loads junctions, tanks, pipes, diameters, roughness, and coordinates.
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-[11px] text-slate-400">Download template:</span>
                <button
                  onClick={handleDownloadSampleJson}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition"
                >
                  <Download className="w-3.5 h-3.5 text-cyan-300" /> Sample `.json`
                </button>
                <button
                  onClick={handleDownloadSampleInp}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-300" /> Sample `.inp`
                </button>
              </div>
            </>
          )}

          {tab === 'csv' && (
            <>
              <div
                onClick={() => csvInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files?.[0];
                  if (f) handleCsvFile(f);
                }}
                className="cursor-pointer rounded-2xl border-2 border-dashed border-slate-700 hover:border-emerald-400/70 bg-slate-900/40 hover:bg-emerald-950/15 p-8 text-center transition"
              >
                <input
                  ref={csvInputRef}
                  type="file"
                  accept=".csv,.txt"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleCsvFile(f);
                  }}
                />
                <FileSpreadsheet className="w-8 h-8 text-emerald-300 mx-auto mb-2" />
                <div className="text-sm font-semibold text-white">Upload Pressure & Flow Meter CSV</div>
                <div className="text-xs text-slate-400 mt-1">
                  Supports `sensorId,value` rows or wide columns matching sensor IDs (`PR-1`, `FM-1`, …).
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handleDownloadSampleCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 transition"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-300" /> Download Current Readings CSV
                </button>
                <span className="text-[11px] text-slate-500">Edit values in Excel and re-upload to test!</span>
              </div>
            </>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
