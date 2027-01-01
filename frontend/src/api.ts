import { analyzeSocietyImageLocal } from './engine/mapAutoBuilder';
import { generateNoisyReadings, parseEpanetInp, solveHydraulics } from './engine/hydraulics';
import { localizeLeakLocal, runBenchmarkLocal } from './engine/localization';
import { BUILTIN_SOCIETIES } from './engine/societies';
import {
  BenchmarkReport,
  LeakSpec,
  LocalizationResult,
  MLScoreResult,
  RevealedLeak,
  SimulationResult,
  SocietyNetwork,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
const isProdWithoutApiUrl = import.meta.env.PROD && !API_BASE;
let backendAvailable: boolean | null = isProdWithoutApiUrl ? false : null;

export async function checkBackendHealth(): Promise<boolean> {
  if (isProdWithoutApiUrl) {
    backendAvailable = false;
    return false;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${API_BASE}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    backendAvailable = res.ok;
    return res.ok;
  } catch {
    backendAvailable = false;
    return false;
  }
}

export async function fetchSocieties(): Promise<SocietyNetwork[]> {
  if (backendAvailable === null) await checkBackendHealth();
  if (backendAvailable) {
    try {
      const res = await fetch(`${API_BASE}/api/societies`);
      if (res.ok) return await res.json();
    } catch {
      backendAvailable = false;
    }
  }
  return BUILTIN_SOCIETIES;
}

export async function uploadSocietyImage(
  file: File,
  dataUrl: string,
  widthMeters = 160
): Promise<{ network: SocietyNetwork; usedBackend: boolean }> {
  const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Uploaded Society';
  if (backendAvailable) {
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('name', cleanName);
      form.append('widthMeters', String(widthMeters));
      const res = await fetch(`${API_BASE}/api/analyze-map`, { method: 'POST', body: form });
      if (res.ok) {
        const net: SocietyNetwork = await res.json();
        net.backgroundImage = dataUrl;
        return { network: net, usedBackend: true };
      }
    } catch {
      backendAvailable = false;
    }
  }
  const net = await analyzeSocietyImageLocal(dataUrl, cleanName, widthMeters);
  return { network: net, usedBackend: false };
}

export async function parseNetworkFile(filename: string, content: string): Promise<SocietyNetwork> {
  if (backendAvailable) {
    try {
      const res = await fetch(`${API_BASE}/api/parse-network`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, content }),
      });
      if (res.ok) return await res.json();
    } catch {
      backendAvailable = false;
    }
  }
  if (filename.toLowerCase().endsWith('.inp') || content.toUpperCase().includes('[JUNCTIONS]')) {
    return parseEpanetInp(content, filename.replace(/\.[^.]+$/, ''));
  }
  const raw = JSON.parse(content) as SocietyNetwork;
  return { ...raw, dataMode: raw.dataMode ?? 'uploaded' };
}

export async function runSimulation(
  network: SocietyNetwork,
  hour: number,
  leak: LeakSpec | null = null
): Promise<SimulationResult> {
  return solveHydraulics(network, hour, undefined, leak);
}

// Local secret leak store (keeps true leak location strictly hidden from localizer)
const localSecrets = new Map<string, RevealedLeak>();

export async function injectSecretDemoLeak(
  network: SocietyNetwork,
  hour: number,
  noiseScale: number,
  options?: { pipeId?: string; emitterCoeff?: number }
): Promise<{ demoToken: string; readings: Record<string, number> }> {
  if (backendAvailable) {
    try {
      const res = await fetch(`${API_BASE}/api/demo-leak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          network,
          hour,
          noiseScale,
          pipeId: options?.pipeId,
          emitterCoeff: options?.emitterCoeff,
        }),
      });
      if (res.ok) {
        const data = await res.json();
        return { demoToken: data.demoToken, readings: data.readings };
      }
    } catch {
      backendAvailable = false;
    }
  }

  const openPipes = network.pipes.filter((p) => p.status !== 'closed');
  const chosenPipe =
    (options?.pipeId ? openPipes.find((p) => p.id === options.pipeId) : undefined) ??
    openPipes[Math.floor(Math.random() * openPipes.length)];
  const pos = Number((0.22 + Math.random() * 0.56).toFixed(2));
  const emitterCoeff = options?.emitterCoeff ?? Number((5.2 + Math.random() * 3.6).toFixed(2));
  const seed = Math.floor(Math.random() * 999999) + 1;
  const leak: LeakSpec = { pipeId: chosenPipe.id, position: pos, emitterCoeff };
  const sim = solveHydraulics(network, hour, undefined, leak);
  const readings = generateNoisyReadings(network, leak, hour, noiseScale, undefined, seed);

  const token = `local-${Date.now()}-${seed}`;
  localSecrets.set(token, {
    pipeId: chosenPipe.id,
    pipeLabel: chosenPipe.label,
    position: pos,
    emitterCoeff,
    trueLeakFlow: Number(sim.leakFlow.toFixed(2)),
    hour,
  });
  return { demoToken: token, readings };
}

export async function revealSecretLeak(demoToken: string): Promise<RevealedLeak | null> {
  if (localSecrets.has(demoToken)) return localSecrets.get(demoToken) ?? null;
  if (backendAvailable) {
    try {
      const res = await fetch(`${API_BASE}/api/reveal-leak`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demoToken }),
      });
      if (res.ok) return await res.json();
    } catch {
      backendAvailable = false;
    }
  }
  return null;
}

export async function runLocalization(
  network: SocietyNetwork,
  readings: Record<string, number>,
  hour: number,
  options?: { useAgePrior?: boolean; robustHuber?: boolean }
): Promise<LocalizationResult> {
  // Always fast locally (< 35ms); also works identically to Python backend!
  return localizeLeakLocal(network, readings, hour, options);
}

export async function runMLHybridScore(
  network: SocietyNetwork,
  readings: Record<string, number>,
  hour: number
): Promise<MLScoreResult | null> {
  if (!backendAvailable) return null;
  try {
    const res = await fetch(`${API_BASE}/api/ml-score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ network, readings, hour }),
    });
    if (res.ok) return await res.json();
  } catch {
    backendAvailable = false;
  }
  return null;
}

export async function runBenchmarkSuite(network: SocietyNetwork, hour: number, trials = 12): Promise<BenchmarkReport> {
  return runBenchmarkLocal(network, trials, hour);
}
