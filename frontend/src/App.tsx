import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Cpu,
  Droplets,
  Eye,
  EyeOff,
  Gauge,
  Info,
  Layers,
  Loader2,
  Pencil,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  UploadCloud,
  Zap,
} from 'lucide-react';
import {
  checkBackendHealth,
  fetchSocieties,
  injectSecretDemoLeak,
  parseNetworkFile,
  revealSecretLeak,
  runBenchmarkSuite,
  runLocalization,
  runMLHybridScore,
  runSimulation,
  uploadSocietyImage,
} from './api';
import { BenchmarkModal } from './components/BenchmarkModal';
import { CandidateProbabilityChart, DiurnalDemandChart, SensorResidualChart } from './components/Charts';
import { SocietyMap } from './components/SocietyMap';
import { UploadSocietyModal } from './components/UploadSocietyModal';
import { parseReadingsCsv } from './engine/hydraulics';
import { BUILTIN_SOCIETIES } from './engine/societies';
import {
  BenchmarkReport,
  EditorTool,
  LocalizationResult,
  MLScoreResult,
  NetworkNode,
  RevealedLeak,
  SimulationResult,
  SocietyNetwork,
} from './types';

type RightTab = 'priority' | 'sensors' | 'model';

function computePipeLength(u: NetworkNode, v: NetworkNode, widthM: number, heightM: number): number {
  const dx = ((u.x - v.x) / 1000) * widthM;
  const dy = ((u.y - v.y) / 1000) * heightM;
  return Number(Math.max(8, Math.hypot(dx, dy)).toFixed(1));
}

export default function App() {
  const [societies, setSocieties] = useState<SocietyNetwork[]>(BUILTIN_SOCIETIES);
  const [network, setNetwork] = useState<SocietyNetwork>(BUILTIN_SOCIETIES[0]);
  const [hour, setHour] = useState<number>(8);
  const [noiseScale, setNoiseScale] = useState<number>(1.0);
  const [useAgePrior, setUseAgePrior] = useState<boolean>(true);
  const [robustHuber, setRobustHuber] = useState<boolean>(true);
  const [backendOnline, setBackendOnline] = useState<boolean>(false);

  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [observedReadings, setObservedReadings] = useState<Record<string, number>>({});
  const [localization, setLocalization] = useState<LocalizationResult | null>(null);
  const [mlResult, setMlResult] = useState<MLScoreResult | null>(null);
  const [mlLoading, setMlLoading] = useState<boolean>(false);

  const [demoToken, setDemoToken] = useState<string | null>(null);
  const [revealedLeak, setRevealedLeak] = useState<RevealedLeak | null>(null);
  const [demoStage, setDemoStage] = useState<number>(0); // 0=idle, 1=input, 2=model, 3=detect, 4=localize
  const [demoRunning, setDemoRunning] = useState<boolean>(false);

  const [rightTab, setRightTab] = useState<RightTab>('priority');
  const [selectedPipeId, setSelectedPipeId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState<boolean>(false);
  const [editorTool, setEditorTool] = useState<EditorTool>('select');
  const [mapOpacity, setMapOpacity] = useState<number>(0.55);

  const [uploadOpen, setUploadOpen] = useState<boolean>(false);
  const [uploadBusy, setUploadBusy] = useState<boolean>(false);
  const [benchmarkOpen, setBenchmarkOpen] = useState<boolean>(false);
  const [benchmarkRunning, setBenchmarkRunning] = useState<boolean>(false);
  const [benchmarkReport, setBenchmarkReport] = useState<BenchmarkReport | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const nodeSeqRef = useRef(1);
  const pipeSeqRef = useRef(1);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 4200);
  }, []);

  // Init backend health + societies
  useEffect(() => {
    (async () => {
      const ok = await checkBackendHealth();
      setBackendOnline(ok);
      const list = await fetchSocieties();
      if (list.length > 0) {
        setSocieties(list);
        setNetwork(list[0]);
      }
    })();
  }, []);

  // Keep baseline simulation synced whenever network or hour changes
  useEffect(() => {
    let cancelled = false;
    runSimulation(network, hour, null).then((sim) => {
      if (!cancelled) setSimulation(sim);
    });
    return () => {
      cancelled = true;
    };
  }, [network, hour]);

  // Seed baseline readings when switching to a fresh network
  const loadCleanBaseline = useCallback(
    async (net: SocietyNetwork, h: number) => {
      const sim = await runSimulation(net, h, null);
      const readings: Record<string, number> = {};
      net.sensors.forEach((s) => {
        readings[s.id] = Number((sim.sensorValues[s.id] ?? 0).toFixed(2));
      });
      setSimulation(sim);
      setObservedReadings(readings);
      setDemoToken(null);
      setRevealedLeak(null);
      setMlResult(null);
      const loc = await runLocalization(net, readings, h, { useAgePrior, robustHuber });
      setLocalization(loc);
      setDemoStage(0);
    },
    [robustHuber, useAgePrior]
  );

  // Run initial baseline on mount
  useEffect(() => {
    loadCleanBaseline(BUILTIN_SOCIETIES[0], 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Trigger the full 30-second Hackathon Demo workflow on whichever society is loaded (built-in OR uploaded!)
  const handleRunDemoLeak = useCallback(
    async (targetNet?: SocietyNetwork, specificPipeId?: string) => {
      const net = targetNet ?? network;
      if (net.pipes.filter((p) => p.status !== 'closed').length === 0) {
        showToast('Add at least one open pipe before simulating a leak.');
        return;
      }
      setDemoRunning(true);
      setRevealedLeak(null);
      setMlResult(null);
      setSelectedPipeId(null);
      setDemoStage(2);

      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
      await sleep(220);

      // Secretly inject leak in simulator — returns ONLY masked sensor readings + opaque token
      const { demoToken: tok, readings } = await injectSecretDemoLeak(net, hour, noiseScale, {
        pipeId: specificPipeId,
      });
      setDemoToken(tok);
      setObservedReadings(readings);
      setDemoStage(3);
      await sleep(260);

      // Localizer receives ZERO knowledge of the injected leak pipe!
      const loc = await runLocalization(net, readings, hour, { useAgePrior, robustHuber });
      setLocalization(loc);
      setDemoStage(4);
      setRightTab('priority');
      setDemoRunning(false);
      if (loc.candidates[0]) {
        showToast(`Secret leak injected! Detector ranked #1: ${loc.candidates[0].label} (${loc.candidates[0].probability}%)`);
      }
    },
    [hour, network, noiseScale, robustHuber, showToast, useAgePrior]
  );

  const handleRevealLeak = async () => {
    if (!demoToken) return;
    if (revealedLeak) {
      setRevealedLeak(null);
      return;
    }
    const secret = await revealSecretLeak(demoToken);
    if (secret) {
      setRevealedLeak(secret);
      const rank = localization?.candidates.find((c) => c.pipeId === secret.pipeId)?.rank;
      showToast(
        rank
          ? `True leak was on ${secret.pipeLabel} (${secret.trueLeakFlow} L/min) — ranked #${rank} by LeakLens!`
          : `True leak was on ${secret.pipeLabel} (${secret.trueLeakFlow} L/min).`
      );
    }
  };

  const handleReAnalyze = async (customReadings?: Record<string, number>, customNet?: SocietyNetwork) => {
    const net = customNet ?? network;
    const reads = customReadings ?? observedReadings;
    const loc = await runLocalization(net, reads, hour, { useAgePrior, robustHuber });
    setLocalization(loc);
    setDemoStage(4);
  };

  const handleSelectSociety = async (societyId: string) => {
    const found = societies.find((s) => s.id === societyId);
    if (!found) return;
    setNetwork(found);
    setBenchmarkReport(null);
    setSelectedPipeId(null);
    setEditMode(false);
    await loadCleanBaseline(found, hour);
  };

  const handleUploadImage = async (file: File, dataUrl: string, widthMeters: number) => {
    setUploadBusy(true);
    try {
      const { network: created, usedBackend } = await uploadSocietyImage(file, dataUrl, widthMeters);
      setSocieties((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      setNetwork(created);
      setMapOpacity(0.6);
      setBenchmarkReport(null);
      setEditMode(true);
      setEditorTool('select');
      await loadCleanBaseline(created, hour);
      showToast(
        `Loaded "${created.name}" (${usedBackend ? 'OpenCV' : 'Smart Edge'} auto-fit: ${
          created.detectionMeta?.detectedBlocks ?? 0
        } blocks). Drag nodes to align or click "30s Demo"!`
      );
    } finally {
      setUploadBusy(false);
    }
  };

  const handleUploadNetworkFile = async (filename: string, content: string) => {
    const net = await parseNetworkFile(filename, content);
    setSocieties((prev) => [net, ...prev.filter((s) => s.id !== net.id)]);
    setNetwork(net);
    setBenchmarkReport(null);
    await loadCleanBaseline(net, hour);
    showToast(`Imported "${net.name}" (${net.nodes.length} nodes, ${net.pipes.length} pipes).`);
  };

  const handleUploadReadingsCsv = async (csvText: string) => {
    const parsed = parseReadingsCsv(csvText);
    const matchedKeys = Object.keys(parsed);
    if (matchedKeys.length === 0) {
      showToast('No valid numeric sensor readings found in CSV.');
      return;
    }
    const merged = { ...observedReadings, ...parsed };
    const updatedNet: SocietyNetwork = { ...network, dataMode: 'real' };
    setNetwork(updatedNet);
    setObservedReadings(merged);
    setDemoToken(null);
    setRevealedLeak(null);
    await handleReAnalyze(merged, updatedNet);
    setRightTab('priority');
    showToast(`Applied ${matchedKeys.length} uploaded sensor readings and re-ran LeakLens.`);
  };

  const handleRunML = async () => {
    if (!backendOnline) {
      showToast('Start the Python backend (backend/app.py) to enable XGBoost / RandomForest cross-checking.');
      return;
    }
    setMlLoading(true);
    try {
      const res = await runMLHybridScore(network, observedReadings, hour);
      setMlResult(res);
      if (res) showToast(`${res.model} trained on ${res.trainingScenarios} scenarios in ${res.runtimeMs} ms.`);
    } finally {
      setMlLoading(false);
    }
  };

  const handleRunBenchmark = async () => {
    setBenchmarkRunning(true);
    // Let spinner paint before CPU work
    await new Promise((r) => setTimeout(r, 40));
    try {
      const rep = await runBenchmarkSuite(network, hour, 10);
      setBenchmarkReport(rep);
    } finally {
      setBenchmarkRunning(false);
    }
  };

  // --- Network Editing Actions (for aligning over uploaded society photo) ---
  const handleMoveNode = (nodeId: string, x: number, y: number) => {
    setNetwork((prev) => {
      const nextNodes = prev.nodes.map((n) => (n.id === nodeId ? { ...n, x, y } : n));
      const nm = new Map(nextNodes.map((n) => [n.id, n]));
      const nextPipes = prev.pipes.map((p) => {
        if (p.fromNode === nodeId || p.toNode === nodeId) {
          const nu = nm.get(p.fromNode);
          const nv = nm.get(p.toNode);
          if (nu && nv) {
            return { ...p, length: computePipeLength(nu, nv, prev.widthMeters, prev.heightMeters) };
          }
        }
        return p;
      });
      return { ...prev, nodes: nextNodes, pipes: nextPipes };
    });
  };

  const handleAddNode = (x: number, y: number, type: NetworkNode['type']) => {
    const num = nodeSeqRef.current++;
    const prefix = type === 'building' ? 'BLD' : type === 'tank' ? 'TK' : type === 'valve' ? 'V' : 'N';
    const id = `${prefix}${num}`;
    const newNode: NetworkNode = {
      id,
      label: type === 'building' ? `Block ${num}` : type === 'tank' ? `Tank ${num}` : type === 'valve' ? `Valve ${num}` : `J-${num}`,
      type,
      x,
      y,
      elevation: type === 'tank' ? 6 : 0.6,
      head: type === 'tank' ? 22 : undefined,
      baseDemand: type === 'building' ? 5.5 : type === 'tank' ? 0 : 1.0,
      flats: type === 'building' ? 24 : 0,
    };
    setNetwork((prev) => ({ ...prev, nodes: [...prev.nodes, newNode] }));
  };

  const handleAddPipe = (fromId: string, toId: string) => {
    setNetwork((prev) => {
      if (prev.pipes.some((p) => (p.fromNode === fromId && p.toNode === toId) || (p.fromNode === toId && p.toNode === fromId))) {
        return prev;
      }
      const nu = prev.nodes.find((n) => n.id === fromId);
      const nv = prev.nodes.find((n) => n.id === toId);
      if (!nu || !nv) return prev;
      const num = prev.pipes.length + pipeSeqRef.current++;
      const id = `PU${num}`;
      return {
        ...prev,
        pipes: [
          ...prev.pipes,
          {
            id,
            label: `P (${fromId}–${toId})`,
            fromNode: fromId,
            toNode: toId,
            length: computePipeLength(nu, nv, prev.widthMeters, prev.heightMeters),
            diameter: 90,
            roughness: 125,
            material: 'HDPE',
            ageYears: 6,
            status: 'open',
          },
        ],
      };
    });
  };

  const handleToggleSensor = async (sensorId: string) => {
    const nextNet: SocietyNetwork = {
      ...network,
      sensors: network.sensors.map((s) => (s.id === sensorId ? { ...s, active: !s.active } : s)),
    };
    setNetwork(nextNet);
    const loc = await runLocalization(nextNet, observedReadings, hour, { useAgePrior, robustHuber });
    setLocalization(loc);
  };

  const handleAddSensorOnNode = (nodeId: string) => {
    const node = network.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const id = `PR-${network.sensors.filter((s) => s.type === 'pressure').length + 1}`;
    const nextNet: SocietyNetwork = {
      ...network,
      sensors: [...network.sensors, { id, label: `${id} (${node.label})`, type: 'pressure', targetId: nodeId, noiseStd: 0.15, active: true }],
    };
    setNetwork(nextNet);
    setObservedReadings((prev) => ({ ...prev, [id]: Number((simulation?.nodePressures[nodeId] ?? 15).toFixed(2)) }));
    showToast(`Added pressure sensor ${id} on ${node.label}`);
  };

  const handleAddSensorOnPipe = (pipeId: string) => {
    const pipe = network.pipes.find((p) => p.id === pipeId);
    if (!pipe) return;
    const id = `FM-${network.sensors.filter((s) => s.type === 'flow').length + 1}`;
    const nextNet: SocietyNetwork = {
      ...network,
      sensors: [...network.sensors, { id, label: `${id} (${pipe.label})`, type: 'flow', targetId: pipeId, noiseStd: 0.7, active: true }],
    };
    setNetwork(nextNet);
    setObservedReadings((prev) => ({ ...prev, [id]: Number(Math.abs(simulation?.pipeFlows[pipeId] ?? 10).toFixed(2)) }));
    showToast(`Added flow meter ${id} on ${pipe.label}`);
  };

  const handleDeleteNode = (nodeId: string) => {
    setNetwork((prev) => ({
      ...prev,
      nodes: prev.nodes.filter((n) => n.id !== nodeId),
      pipes: prev.pipes.filter((p) => p.fromNode !== nodeId && p.toNode !== nodeId),
      sensors: prev.sensors.filter((s) => !(s.type === 'pressure' && s.targetId === nodeId)),
    }));
  };

  const handleDeletePipe = (pipeId: string) => {
    setNetwork((prev) => ({
      ...prev,
      pipes: prev.pipes.filter((p) => p.id !== pipeId),
      sensors: prev.sensors.filter((s) => !(s.type === 'flow' && s.targetId === pipeId)),
    }));
    if (selectedPipeId === pipeId) setSelectedPipeId(null);
  };

  const selectedPipe = useMemo(
    () => network.pipes.find((p) => p.id === selectedPipeId) ?? null,
    [network.pipes, selectedPipeId]
  );

  const revealRank = useMemo(() => {
    if (!revealedLeak || !localization) return null;
    return localization.candidates.find((c) => c.pipeId === revealedLeak.pipeId)?.rank ?? null;
  }, [localization, revealedLeak]);

  const stages = [
    { n: 1, title: 'Input Society', desc: 'Map / .inp / CSV' },
    { n: 2, title: 'Hydraulic Model', desc: 'Hazen-Williams' },
    { n: 3, title: 'Detect Anomaly', desc: 'Residuals & balance' },
    { n: 4, title: 'Localize & Rank', desc: 'Bayesian posterior' },
  ];

  return (
    <div className="min-h-screen bg-[#070d18] text-slate-100 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#070d18]/90 backdrop-blur-md">
        <div className="max-w-[1520px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 flex items-center justify-center shadow-lg shadow-cyan-500/25 shrink-0">
              <Droplets className="w-5 h-5 text-slate-950 stroke-[2.5]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-base tracking-tight text-white">LeakLens</span>
                <span
                  className={`hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono border ${
                    network.dataMode === 'real'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35'
                      : 'bg-amber-500/15 text-amber-200 border-amber-400/35'
                  }`}
                >
                  {network.dataMode === 'real' ? 'UPLOADED READINGS' : 'SIMULATED MODE'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate hidden md:block">
                AI-Assisted Society Pipeline Leak Localization
              </p>
            </div>
          </div>

          {/* Center Society Switcher */}
          <div className="hidden lg:flex items-center gap-2 bg-slate-900/90 border border-slate-700/70 rounded-xl px-2.5 py-1.5">
            <Layers className="w-3.5 h-3.5 text-cyan-400" />
            <select
              value={network.id}
              onChange={(e) => handleSelectSociety(e.target.value)}
              className="bg-transparent text-xs font-medium text-slate-100 focus:outline-none cursor-pointer pr-2"
            >
              {societies.map((s) => (
                <option key={s.id} value={s.id} className="bg-slate-900 text-slate-100">
                  {s.name} ({s.pipes.length} pipes)
                </option>
              ))}
            </select>
          </div>

          {/* Primary Actions */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs transition shadow-lg shadow-cyan-500/20"
            >
              <UploadCloud className="w-4 h-4" />
              <span>Upload Society</span>
            </button>
            <button
              onClick={() => handleRunDemoLeak()}
              disabled={demoRunning}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 disabled:opacity-60 text-white font-semibold text-xs transition shadow-lg shadow-rose-500/25"
            >
              {demoRunning ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
              <span className="hidden sm:inline">30s Demo Leak</span>
              <span className="sm:hidden">Demo</span>
            </button>
            <button
              onClick={() => setBenchmarkOpen(true)}
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium text-xs transition"
            >
              <BarChart3 className="w-4 h-4 text-emerald-400" />
              <span>Benchmark</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1520px] w-full mx-auto px-4 sm:px-6 py-4 space-y-4">
        {/* Stage pipeline ribbon + quick KPI strip */}
        <div className="flex flex-col xl:flex-row gap-3 items-stretch">
          <div className="panel-card rounded-2xl px-4 py-2.5 flex items-center gap-2 overflow-x-auto flex-1">
            {stages.map((st, idx) => {
              const active = demoStage >= st.n || (demoStage === 0 && st.n <= 2);
              return (
                <React.Fragment key={st.n}>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-mono font-bold transition ${
                        active
                          ? st.n === 4 && localization?.anomalyDetected
                            ? 'bg-rose-500 text-white'
                            : 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/50'
                          : 'bg-slate-800 text-slate-500'
                      }`}
                    >
                      {st.n}
                    </span>
                    <div>
                      <div className={`text-[11px] font-semibold leading-tight ${active ? 'text-slate-100' : 'text-slate-500'}`}>
                        {st.title}
                      </div>
                      <div className="text-[10px] text-slate-500 leading-tight">{st.desc}</div>
                    </div>
                  </div>
                  {idx < stages.length - 1 && <div className="h-px w-6 bg-slate-700 shrink-0" />}
                </React.Fragment>
              );
            })}
            <span className="ml-auto hidden sm:inline-flex items-center gap-1.5 text-[10px] font-mono text-slate-400 shrink-0 pl-3">
              <span className={`w-2 h-2 rounded-full ${backendOnline ? 'bg-emerald-400' : 'bg-sky-400'}`} />
              {backendOnline ? 'Python OpenCV + XGBoost API' : 'In-Browser Hydraulic Engine'}
            </span>
          </div>

          {/* Mobile society picker */}
          <div className="lg:hidden flex items-center gap-2 panel-card rounded-xl px-3 py-2">
            <Layers className="w-4 h-4 text-cyan-400" />
            <select
              value={network.id}
              onChange={(e) => handleSelectSociety(e.target.value)}
              className="flex-1 bg-transparent text-xs font-medium text-slate-100 focus:outline-none"
            >
              {societies.map((s) => (
                <option key={s.id} value={s.id} className="bg-slate-900">
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Hidden Demo Leak Status Banner */}
        {demoToken && (
          <div
            className={`rounded-2xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
              revealedLeak
                ? revealRank && revealRank <= 3
                  ? 'bg-emerald-500/10 border-emerald-400/40'
                  : 'bg-amber-500/10 border-amber-400/40'
                : 'bg-rose-500/10 border-rose-400/35'
            }`}
          >
            <div className="flex items-center gap-3 text-xs">
              {revealedLeak ? (
                <CheckCircle2 className={`w-5 h-5 shrink-0 ${revealRank && revealRank <= 3 ? 'text-emerald-400' : 'text-amber-300'}`} />
              ) : (
                <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
              )}
              <div>
                {revealedLeak ? (
                  <>
                    <span className="font-semibold text-white">
                      True Injected Leak: {revealedLeak.pipeLabel} ({Math.round(revealedLeak.position * 100)}% mark · {revealedLeak.trueLeakFlow} L/min)
                    </span>
                    <span className="ml-2 font-mono text-[11px] px-2 py-0.5 rounded-full bg-slate-900/70 text-emerald-300">
                      {revealRank ? `Ranked #${revealRank} by LeakLens` : 'Outside Top-10'}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="font-semibold text-rose-100">Secret Leak Injected in Simulator</span>
                    <span className="text-slate-300 ml-2">
                      The localization engine received <strong>only</strong> noisy pressure/flow readings—not the leak location.
                    </span>
                  </>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleRevealLeak}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-600 text-xs font-semibold text-white transition"
              >
                {revealedLeak ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5 text-emerald-400" />}
                {revealedLeak ? 'Hide True Leak' : 'Reveal True Leak'}
              </button>
              <button
                onClick={() => loadCleanBaseline(network, hour)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-300 hover:text-white hover:bg-slate-800/70 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Reset Clean
              </button>
            </div>
          </div>
        )}

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="panel-card rounded-2xl p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
              <span>Anomaly Score</span>
              <Activity className="w-3.5 h-3.5 text-rose-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span
                className={`text-2xl font-bold font-mono ${
                  localization?.anomalyDetected ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {localization ? `${localization.anomalyScore.toFixed(0)}%` : '—'}
              </span>
              <span className="text-[11px] text-slate-400">
                {localization?.anomalyDetected ? 'Leak Alert' : 'Normal'}
              </span>
            </div>
          </div>

          <div className="panel-card rounded-2xl p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
              <span>Est. Water Loss</span>
              <Droplets className="w-3.5 h-3.5 text-cyan-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono text-white">
                {localization?.anomalyDetected
                  ? `${Math.round(localization.estimatedDailyLossLiters / 1000).toLocaleString()} kL`
                  : '0 kL'}
              </span>
              <span className="text-[11px] text-amber-300 font-mono">
                {localization?.anomalyDetected
                  ? `₹${localization.estimatedDailyCostInr.toLocaleString()}/day`
                  : 'no imbalance'}
              </span>
            </div>
          </div>

          <div className="panel-card rounded-2xl p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
              <span>Identifiability</span>
              <Gauge className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono text-cyan-300">
                {localization ? `${localization.identifiabilityScore.toFixed(0)}%` : '—'}
              </span>
              <span className="text-[11px] text-slate-400 font-mono">
                {localization ? `95% CI: ${localization.credibleSet95Count} pipes` : ''}
              </span>
            </div>
          </div>

          <div className="panel-card rounded-2xl p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
              <span>Telemetry & Speed</span>
              <Cpu className="w-3.5 h-3.5 text-amber-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold font-mono text-white">
                {network.sensors.filter((s) => s.active).length}/{network.sensors.length}
              </span>
              <span className="text-[11px] text-slate-400 font-mono">
                sensors · {localization ? `${localization.runtimeMs.toFixed(0)} ms` : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Main Workspace Grid: Map + Right Inspector */}
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_410px] gap-4 items-start">
          {/* Left: Interactive Society Map Card */}
          <section className="panel-card rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h1 className="text-base font-semibold text-white flex items-center gap-2">
                  {network.name}
                  {network.detectionMeta && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                      {network.detectionMeta.detectedBlocks} blocks detected
                    </span>
                  )}
                </h1>
                <p className="text-xs text-slate-400">{network.description}</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setEditMode((v) => !v);
                    setEditorTool('select');
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                    editMode
                      ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/50'
                      : 'bg-slate-800/80 hover:bg-slate-700 text-slate-200 border-slate-700'
                  }`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                  {editMode ? 'Done Editing' : 'Edit / Align Pipes'}
                </button>
                <button
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-200 transition"
                >
                  <UploadCloud className="w-3.5 h-3.5 text-cyan-300" />
                  Replace Map
                </button>
              </div>
            </div>

            <SocietyMap
              network={network}
              simulation={simulation}
              localization={localization}
              revealedLeak={revealedLeak}
              selectedPipeId={selectedPipeId}
              editorTool={editorTool}
              mapOpacity={mapOpacity}
              editMode={editMode}
              onSelectTool={setEditorTool}
              onMapOpacityChange={setMapOpacity}
              onSelectPipe={(pid) => {
                setSelectedPipeId(pid);
                if (pid) setRightTab('model');
              }}
              onMoveNode={handleMoveNode}
              onAddNode={handleAddNode}
              onAddPipe={handleAddPipe}
              onToggleSensor={handleToggleSensor}
              onAddSensorOnNode={handleAddSensorOnNode}
              onAddSensorOnPipe={handleAddSensorOnPipe}
              onDeleteNode={handleDeleteNode}
              onDeletePipe={handleDeletePipe}
              onTriggerImageUpload={() => setUploadOpen(true)}
            />

            {/* Quick Summary Line */}
            {localization && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 bg-slate-900/60 border border-slate-800 rounded-xl px-3.5 py-2.5">
                <span>{localization.summary}</span>
                <span className="font-mono text-[11px] text-slate-400">
                  Tip: click any sensor pill (`PR-1`, `FM-1`) on the map to toggle it off and test sparse detection.
                </span>
              </div>
            )}
          </section>

          {/* Right: Priority Queue / Sensors / Model Inspector */}
          <aside className="panel-card rounded-2xl overflow-hidden flex flex-col xl:sticky xl:top-20">
            <div className="flex border-b border-slate-800 p-1.5 gap-1 bg-slate-950/50">
              {[
                { id: 'priority' as RightTab, label: 'Priority Ranking' },
                { id: 'sensors' as RightTab, label: 'Sensors & CSV' },
                { id: 'model' as RightTab, label: 'Model & Pipe' },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setRightTab(t.id)}
                  className={`flex-1 py-2 px-2 rounded-lg text-xs font-semibold transition ${
                    rightTab === t.id
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="p-4 space-y-4 max-h-[640px] overflow-y-auto">
              {rightTab === 'priority' && (
                <>
                  {/* Posterior bar chart */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                        Top Suspected Pipe Sections
                      </h3>
                      <span className="text-[10px] font-mono text-slate-500">
                        {localization?.testedPipeCount ?? 0} pipes tested
                      </span>
                    </div>
                    <CandidateProbabilityChart
                      candidates={localization?.candidates ?? []}
                      revealedPipeId={revealedLeak?.pipeId}
                      onSelectPipe={(pid) => setSelectedPipeId(pid)}
                    />
                  </div>

                  {/* Actionable Inspection Cards */}
                  {localization?.anomalyDetected && localization.candidates.slice(0, 3).map((c) => (
                    <div
                      key={c.pipeId}
                      className={`rounded-xl border p-3 space-y-2 ${
                        c.rank === 1
                          ? 'bg-rose-500/10 border-rose-500/40'
                          : 'bg-slate-900/70 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="font-semibold text-xs text-white flex items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                              c.rank === 1 ? 'bg-rose-500 text-white' : 'bg-slate-800 text-amber-300'
                            }`}
                          >
                            #{c.rank}
                          </span>
                          {c.label}
                        </div>
                        <span className="font-mono text-xs font-bold text-cyan-200">{c.probability}%</span>
                      </div>
                      <div className="flex flex-wrap gap-2 text-[10px] font-mono text-slate-300">
                        <span className="px-1.5 py-0.5 rounded bg-slate-950/70">
                          Est. {c.estimatedLeakFlow} L/min
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-950/70">
                          ~{c.estimatedLeakDayLiters.toLocaleString()} L/day
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-slate-950/70">
                          Pos {Math.round(c.estimatedPosition * 100)}%
                        </span>
                      </div>
                      <ul className="space-y-0.5 text-[11px] text-slate-300">
                        {c.evidence.map((ev, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="text-cyan-400 mt-0.5">•</span>
                            <span>{ev}</span>
                          </li>
                        ))}
                      </ul>
                      <div className="text-[11px] text-amber-200/90 bg-slate-950/60 border border-slate-800/80 rounded-lg px-2.5 py-2 leading-relaxed">
                        <strong className="text-amber-300">Inspect:</strong> {c.inspectionAction}
                      </div>
                    </div>
                  ))}

                  {/* Optional XGBoost Cross-Check */}
                  <div className="rounded-xl bg-slate-900/60 border border-slate-800 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                        ML Cross-Check (XGBoost)
                      </span>
                      <button
                        onClick={handleRunML}
                        disabled={mlLoading}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-medium text-cyan-200 transition disabled:opacity-50"
                      >
                        {mlLoading ? 'Training…' : 'Run ML'}
                      </button>
                    </div>
                    {mlResult ? (
                      <div className="space-y-1 text-[11px]">
                        <div className="text-slate-400 font-mono">
                          {mlResult.model} · {mlResult.trainingScenarios} scenarios · {mlResult.runtimeMs} ms
                        </div>
                        {mlResult.rankings.slice(0, 3).map((r, i) => (
                          <div key={r.pipeId} className="flex justify-between text-slate-200">
                            <span>#{i + 1} {r.label}</span>
                            <span className="font-mono text-cyan-300">{r.mlProbability}%</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500">
                        Compares Bayesian hydraulic posterior against an XGBoost/RandomForest classifier (requires Python API).
                      </p>
                    )}
                  </div>

                  {/* Confounder & Limitation Alerts */}
                  {localization && localization.confounderWarnings.length > 0 && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Confounders & Uncertainty Notes
                      </div>
                      <ul className="space-y-1 text-[11px] text-amber-100/85">
                        {localization.confounderWarnings.map((w, i) => (
                          <li key={i}>• {w}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}

              {rightTab === 'sensors' && (
                <>
                  <SensorResidualChart anomalies={localization?.sensorAnomalies ?? []} />

                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-300">Observed Meter Readings</span>
                      <button
                        onClick={() => handleReAnalyze()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-[11px] transition"
                      >
                        <RefreshCw className="w-3 h-3" /> Re-Analyze
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Type real meter values from your society or upload a CSV to run leak detection.
                    </p>
                    <div className="space-y-1.5">
                      {network.sensors.map((s) => {
                        const sa = localization?.sensorAnomalies.find((a) => a.sensorId === s.id);
                        return (
                          <div
                            key={s.id}
                            className={`flex items-center gap-2 rounded-lg px-2.5 py-2 border text-xs ${
                              !s.active
                                ? 'bg-slate-950/40 border-slate-800/60 opacity-55'
                                : sa?.flagged
                                ? 'bg-rose-500/10 border-rose-500/35'
                                : 'bg-slate-900/70 border-slate-800'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={s.active}
                              onChange={() => handleToggleSensor(s.id)}
                              className="accent-cyan-400 cursor-pointer"
                            />
                            <div className="flex-1 min-w-0">
                              <div className="font-mono font-semibold text-slate-200 truncate">{s.id}</div>
                              <div className="text-[10px] text-slate-400 truncate">
                                Exp: {sa ? `${sa.expected.toFixed(1)} ${sa.unit}` : '—'}
                              </div>
                            </div>
                            <input
                              type="number"
                              step="0.1"
                              value={observedReadings[s.id] ?? ''}
                              onChange={(e) => {
                                const v = parseFloat(e.target.value);
                                setObservedReadings((prev) => ({
                                  ...prev,
                                  [s.id]: Number.isFinite(v) ? v : 0,
                                }));
                              }}
                              className="w-20 bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-right font-mono text-xs text-white focus:outline-none focus:border-cyan-400"
                            />
                            <span className="text-[10px] font-mono text-slate-400 w-9">
                              {s.type === 'pressure' ? 'm' : 'L/m'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {rightTab === 'model' && (
                <>
                  <DiurnalDemandChart
                    hour={hour}
                    onChangeHour={(h) => {
                      setHour(h);
                    }}
                  />

                  <div className="space-y-3 pt-3 border-t border-slate-800 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-300">Demo Sensor Noise Scale</span>
                      <span className="font-mono text-cyan-300">{noiseScale.toFixed(1)}×</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={3.0}
                      step={0.1}
                      value={noiseScale}
                      onChange={(e) => setNoiseScale(parseFloat(e.target.value))}
                      className="w-full accent-cyan-400"
                    />

                    <label className="flex items-center justify-between cursor-pointer pt-1">
                      <span className="text-slate-300">Use Pipe Age/Material Prior</span>
                      <input
                        type="checkbox"
                        checked={useAgePrior}
                        onChange={(e) => setUseAgePrior(e.target.checked)}
                        className="accent-cyan-400"
                      />
                    </label>
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-slate-300">Huber Robust Likelihood (Fault Tolerance)</span>
                      <input
                        type="checkbox"
                        checked={robustHuber}
                        onChange={(e) => setRobustHuber(e.target.checked)}
                        className="accent-cyan-400"
                      />
                    </label>
                  </div>

                  {/* Selected Pipe Inspector */}
                  <div className="pt-3 border-t border-slate-800 space-y-2.5">
                    <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Pipe Section Inspector
                    </h4>
                    {selectedPipe ? (
                      <div className="rounded-xl bg-slate-900/70 border border-slate-800 p-3 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-white">{selectedPipe.label}</span>
                          <span className="font-mono text-[10px] text-cyan-300">{selectedPipe.id}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <span className="text-slate-400">Flow</span>
                            <div className="font-mono text-white">
                              {Math.abs(simulation?.pipeFlows[selectedPipe.id] ?? 0).toFixed(2)} L/min
                            </div>
                          </div>
                          <div>
                            <span className="text-slate-400">Velocity</span>
                            <div className="font-mono text-white">
                              {(simulation?.pipeVelocities[selectedPipe.id] ?? 0).toFixed(2)} m/s
                            </div>
                          </div>
                          <div>
                            <span className="text-slate-400">Length</span>
                            <div className="font-mono text-white">{selectedPipe.length} m</div>
                          </div>
                          <div>
                            <span className="text-slate-400">Diameter / Mat</span>
                            <div className="font-mono text-white">
                              {selectedPipe.diameter}mm · {selectedPipe.material}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            onClick={() => handleRunDemoLeak(network, selectedPipe.id)}
                            className="flex-1 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 font-semibold text-[11px] transition"
                          >
                            Inject Secret Leak Here
                          </button>
                          <button
                            onClick={() =>
                              setNetwork((prev) => ({
                                ...prev,
                                pipes: prev.pipes.map((p) =>
                                  p.id === selectedPipe.id
                                    ? { ...p, status: p.status === 'closed' ? 'open' : 'closed' }
                                    : p
                                ),
                              }))
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium transition"
                          >
                            {selectedPipe.status === 'closed' ? 'Open Pipe' : 'Isolate Valve'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-500">
                        Click any pipe section on the society map to inspect flow, velocity, diameter, isolate its valve, or test a hidden leak on it.
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          </aside>
        </div>

        {/* Limitations Disclaimer Bar */}
        <footer className="rounded-2xl border border-slate-800/80 bg-slate-950/60 px-4 py-3 flex items-start gap-2.5 text-[11px] text-slate-400">
          <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            <strong className="text-slate-200">Important Limitations:</strong> LeakLens cannot detect a real underground leak from a map image alone—it requires calibrated pressure/flow readings and an approximate network model. A pressure drop is not proof of a leak (demand spikes, valve operations, elevation, meter faults, and model errors can produce similar signatures). Simulated demo results are clearly labeled; real housing-society deployments require utility validation and on-site acoustic inspection.
          </p>
        </footer>
      </main>

      {/* Modals */}
      <UploadSocietyModal
        open={uploadOpen}
        currentNetwork={network}
        observedReadings={observedReadings}
        busy={uploadBusy}
        onClose={() => setUploadOpen(false)}
        onUploadImage={handleUploadImage}
        onUploadNetworkFile={handleUploadNetworkFile}
        onUploadReadingsCsv={handleUploadReadingsCsv}
      />

      <BenchmarkModal
        open={benchmarkOpen}
        societyName={network.name}
        report={benchmarkReport}
        running={benchmarkRunning}
        onRun={handleRunBenchmark}
        onClose={() => setBenchmarkOpen(false)}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-slate-900/95 border border-cyan-400/40 text-xs font-medium text-cyan-50 shadow-2xl backdrop-blur-md max-w-lg text-center">
          {toast}
        </div>
      )}
    </div>
  );
}
