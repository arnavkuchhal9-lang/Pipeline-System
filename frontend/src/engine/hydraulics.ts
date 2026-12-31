import { LeakSpec, NetworkNode, NetworkPipe, NetworkSensor, SimulationResult, SocietyNetwork } from '../types';

export const DIURNAL_CURVE_24H = [
  0.35, 0.28, 0.25, 0.25, 0.38, 0.72,
  1.25, 1.72, 1.65, 1.28, 0.92, 0.78,
  0.85, 0.92, 0.74, 0.68, 0.78, 1.05,
  1.38, 1.68, 1.6, 1.25, 0.82, 0.5,
];

const SOURCE_TYPES = new Set(['tank', 'reservoir', 'sump']);
const HW_N = 1.852;
const HW_EXP = 1 / HW_N;
const MIN_DH = 1e-6;
const LPM_TO_M3S = 1 / 60000;
const M3S_TO_LPM = 60000;

export function getDiurnalMultiplier(hour: number): number {
  const h = ((hour % 24) + 24) % 24;
  const i0 = Math.floor(h) % 24;
  const i1 = (i0 + 1) % 24;
  const frac = h - Math.floor(h);
  return DIURNAL_CURVE_24H[i0] * (1 - frac) + DIURNAL_CURVE_24H[i1] * frac;
}

function pipeConductance(
  lengthM: number,
  diameterMm: number,
  roughness: number,
  status: string,
  minorLoss = 0
): number {
  if (status === 'closed') return 0;
  const L = Math.max(lengthM, 0.5);
  const D = Math.max(diameterMm / 1000, 0.008);
  const C = Math.max(roughness, 20);
  const throttle = status === 'throttled' ? 0.42 : 1.0;
  const effL = L * (1 + Math.max(minorLoss, 0) * 0.05);
  const R = (10.67 * effL) / (Math.pow(C, HW_N) * Math.pow(D, 4.8704));
  return Math.pow(1 / R, HW_EXP) * throttle;
}

function flowAndDeriv(dh: number, kM3s: number): [number, number] {
  if (kM3s <= 0) return [0, 0];
  const absDh = Math.abs(dh);
  if (absDh < MIN_DH) {
    const slope = kM3s * Math.pow(MIN_DH, HW_EXP - 1);
    return [slope * dh * M3S_TO_LPM, slope * M3S_TO_LPM];
  }
  const sign = dh >= 0 ? 1 : -1;
  const qM3s = sign * kM3s * Math.pow(absDh, HW_EXP);
  const dqM3s = HW_EXP * kM3s * Math.pow(absDh, HW_EXP - 1);
  return [qM3s * M3S_TO_LPM, dqM3s * M3S_TO_LPM];
}

function solveLinearSystem(A: Float64Array, b: Float64Array, n: number): Float64Array {
  // In-place copy for Gaussian elimination with partial pivoting
  const mat = new Float64Array(A);
  const rhs = new Float64Array(b);
  const x = new Float64Array(n);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(mat[col * n + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(mat[r * n + col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) {
      mat[col * n + col] += 1e-5;
    } else if (pivotRow !== col) {
      for (let c = col; c < n; c++) {
        const tmp = mat[col * n + c];
        mat[col * n + c] = mat[pivotRow * n + c];
        mat[pivotRow * n + c] = tmp;
      }
      const tr = rhs[col];
      rhs[col] = rhs[pivotRow];
      rhs[pivotRow] = tr;
    }

    const diag = mat[col * n + col];
    for (let r = col + 1; r < n; r++) {
      const factor = mat[r * n + col] / diag;
      if (factor === 0) continue;
      mat[r * n + col] = 0;
      for (let c = col + 1; c < n; c++) {
        mat[r * n + c] -= factor * mat[col * n + c];
      }
      rhs[r] -= factor * rhs[col];
    }
  }

  for (let r = n - 1; r >= 0; r--) {
    let sum = rhs[r];
    for (let c = r + 1; c < n; c++) {
      sum -= mat[r * n + c] * x[c];
    }
    const diag = mat[r * n + r];
    x[r] = Math.abs(diag) > 1e-12 ? sum / diag : 0;
  }
  return x;
}

function sourceHead(node: NetworkNode): number {
  const def = node.type === 'tank' ? 24 : node.type === 'reservoir' ? 22 : 18;
  return node.elevation + (node.head ?? def);
}

interface EdgeRec {
  iu: number; // -1 if fixed source
  iv: number;
  huFixed: number;
  hvFixed: number;
  k: number;
}

export function solveHydraulics(
  network: SocietyNetwork,
  hour = 8,
  demandMultiplier?: number,
  leak?: LeakSpec | null,
  maxIter = 36,
  tolLpm = 1e-3
): SimulationResult {
  const mult = demandMultiplier ?? getDiurnalMultiplier(hour);
  const nodesMap = new Map<string, NetworkNode>();
  network.nodes.forEach((n) => nodesMap.set(n.id, n));

  const unknownIds: string[] = [];
  const fixedHeads = new Map<string, number>();

  for (const n of network.nodes) {
    if (SOURCE_TYPES.has(n.type)) {
      fixedHeads.set(n.id, sourceHead(n));
    } else {
      unknownIds.push(n.id);
    }
  }

  const leakNodeId = '__LEAK__';
  let leakElev = 0;
  let leakCoeff = 0;
  let splitPipe: NetworkPipe | null = null;
  let splitK1 = 0;
  let splitK2 = 0;

  if (leak && leak.emitterCoeff > 0) {
    const tp = network.pipes.find((p) => p.id === leak.pipeId && p.status !== 'closed');
    if (tp && nodesMap.has(tp.fromNode) && nodesMap.has(tp.toNode)) {
      const nu = nodesMap.get(tp.fromNode)!;
      const nv = nodesMap.get(tp.toNode)!;
      const pos = Math.max(0.05, Math.min(0.95, leak.position));
      leakElev = nu.elevation * (1 - pos) + nv.elevation * pos;
      leakCoeff = leak.emitterCoeff;
      splitPipe = tp;
      splitK1 = pipeConductance(tp.length * pos, tp.diameter, tp.roughness, tp.status, (tp.minorLoss ?? 0) * pos);
      splitK2 = pipeConductance(tp.length * (1 - pos), tp.diameter, tp.roughness, tp.status, (tp.minorLoss ?? 0) * (1 - pos));
      unknownIds.push(leakNodeId);
    }
  }

  const nUnk = unknownIds.length;
  const unkIdx = new Map<string, number>();
  unknownIds.forEach((id, i) => unkIdx.set(id, i));

  if (nUnk === 0 || fixedHeads.size === 0) {
    const nodeHeads: Record<string, number> = {};
    const nodePressures: Record<string, number> = {};
    for (const n of network.nodes) {
      nodeHeads[n.id] = fixedHeads.get(n.id) ?? n.elevation;
      nodePressures[n.id] = Math.max(0, nodeHeads[n.id] - n.elevation);
    }
    return {
      converged: false,
      iterations: 0,
      maxResidual: 0,
      hour,
      demandMultiplier: mult,
      nodeHeads,
      nodePressures,
      pipeFlows: Object.fromEntries(network.pipes.map((p) => [p.id, 0])),
      pipeVelocities: Object.fromEntries(network.pipes.map((p) => [p.id, 0])),
      pipeHeadLosses: Object.fromEntries(network.pipes.map((p) => [p.id, 0])),
      sensorValues: Object.fromEntries(network.sensors.map((s) => [s.id, 0])),
      totalSupply: 0,
      totalDemand: 0,
      leakFlow: 0,
      leakPressure: 0,
    };
  }

  const edges: EdgeRec[] = [];
  const pushEdge = (u: string, v: string, k: number) => {
    if (k <= 0) return;
    const iu = unkIdx.has(u) ? unkIdx.get(u)! : -1;
    const iv = unkIdx.has(v) ? unkIdx.get(v)! : -1;
    edges.push({
      iu,
      iv,
      huFixed: iu === -1 ? fixedHeads.get(u) ?? 0 : 0,
      hvFixed: iv === -1 ? fixedHeads.get(v) ?? 0 : 0,
      k,
    });
  };

  for (const p of network.pipes) {
    if (!nodesMap.has(p.fromNode) || !nodesMap.has(p.toNode)) continue;
    if (splitPipe && p.id === splitPipe.id) {
      pushEdge(p.fromNode, leakNodeId, splitK1);
      pushEdge(leakNodeId, p.toNode, splitK2);
    } else {
      pushEdge(p.fromNode, p.toNode, pipeConductance(p.length, p.diameter, p.roughness, p.status, p.minorLoss ?? 0));
    }
  }

  const demands = new Float64Array(nUnk);
  for (let i = 0; i < nUnk; i++) {
    const id = unknownIds[i];
    demands[i] = id === leakNodeId ? 0 : Math.max(0, (nodesMap.get(id)?.baseDemand ?? 0) * mult);
  }

  let avgSource = 0;
  fixedHeads.forEach((h) => { avgSource += h; });
  avgSource /= fixedHeads.size;

  const H = new Float64Array(nUnk);
  H.fill(avgSource - 2);
  const res = new Float64Array(nUnk);
  const negRes = new Float64Array(nUnk);
  const jac = new Float64Array(nUnk * nUnk);
  const trialRes = new Float64Array(nUnk);
  const trialH = new Float64Array(nUnk);
  const leakIdx = unkIdx.has(leakNodeId) ? unkIdx.get(leakNodeId)! : -1;

  const evalRes = (hVec: Float64Array, outRes: Float64Array, outJac: Float64Array | null) => {
    for (let i = 0; i < nUnk; i++) outRes[i] = demands[i];
    if (outJac) outJac.fill(0);
    for (let e = 0; e < edges.length; e++) {
      const ed = edges[e];
      const hu = ed.iu === -1 ? ed.huFixed : hVec[ed.iu];
      const hv = ed.iv === -1 ? ed.hvFixed : hVec[ed.iv];
      const [q, dq] = flowAndDeriv(hu - hv, ed.k);
      if (ed.iu !== -1) {
        outRes[ed.iu] += q;
        if (outJac) outJac[ed.iu * nUnk + ed.iu] += dq;
      }
      if (ed.iv !== -1) {
        outRes[ed.iv] -= q;
        if (outJac) outJac[ed.iv * nUnk + ed.iv] += dq;
      }
      if (outJac && ed.iu !== -1 && ed.iv !== -1) {
        outJac[ed.iu * nUnk + ed.iv] -= dq;
        outJac[ed.iv * nUnk + ed.iu] -= dq;
      }
    }
    if (leakCoeff > 0 && leakIdx !== -1) {
      const p = hVec[leakIdx] - leakElev;
      if (p > 1e-4) {
        const sq = Math.sqrt(p);
        outRes[leakIdx] += leakCoeff * sq;
        if (outJac) outJac[leakIdx * nUnk + leakIdx] += (0.5 * leakCoeff) / sq;
      }
    }
  };

  let converged = false;
  let iterations = 0;
  let maxResidual = 1e9;

  for (let it = 1; it <= maxIter; it++) {
    iterations = it;
    evalRes(H, res, jac);
    maxResidual = 0;
    let baseNorm = 0;
    for (let i = 0; i < nUnk; i++) {
      const a = Math.abs(res[i]);
      if (a > maxResidual) maxResidual = a;
      baseNorm += res[i] * res[i];
      negRes[i] = -res[i];
      jac[i * nUnk + i] += 1e-7;
    }
    if (maxResidual < tolLpm) {
      converged = true;
      break;
    }

    const delta = solveLinearSystem(jac, negRes, nUnk);
    let step = 1.0;
    let accepted = false;
    while (step >= 0.0625) {
      for (let i = 0; i < nUnk; i++) trialH[i] = H[i] + step * delta[i];
      evalRes(trialH, trialRes, null);
      let trialNorm = 0;
      for (let i = 0; i < nUnk; i++) trialNorm += trialRes[i] * trialRes[i];
      if (trialNorm < baseNorm) {
        H.set(trialH);
        accepted = true;
        break;
      }
      step *= 0.5;
    }
    if (!accepted) {
      for (let i = 0; i < nUnk; i++) {
        H[i] += 0.25 * Math.max(-5, Math.min(5, delta[i]));
      }
    }
  }

  const nodeHeads: Record<string, number> = {};
  fixedHeads.forEach((h, id) => { nodeHeads[id] = h; });
  for (let i = 0; i < nUnk; i++) {
    if (unknownIds[i] !== leakNodeId) nodeHeads[unknownIds[i]] = H[i];
  }
  const nodePressures: Record<string, number> = {};
  for (const n of network.nodes) {
    nodePressures[n.id] = (nodeHeads[n.id] ?? n.elevation) - n.elevation;
  }

  let leakPressure = 0;
  let leakFlow = 0;
  if (leakCoeff > 0 && leakIdx !== -1) {
    leakPressure = Math.max(0, H[leakIdx] - leakElev);
    leakFlow = leakCoeff * Math.sqrt(leakPressure);
  }

  const pipeFlows: Record<string, number> = {};
  const pipeVelocities: Record<string, number> = {};
  const pipeHeadLosses: Record<string, number> = {};

  let splitQ1 = 0;
  let splitQ2 = 0;

  for (const p of network.pipes) {
    if (!nodesMap.has(p.fromNode) || !nodesMap.has(p.toNode)) {
      pipeFlows[p.id] = 0;
      pipeVelocities[p.id] = 0;
      pipeHeadLosses[p.id] = 0;
      continue;
    }
    const hu = nodeHeads[p.fromNode] ?? 0;
    const hv = nodeHeads[p.toNode] ?? 0;
    let q = 0;
    if (splitPipe && p.id === splitPipe.id && leakIdx !== -1) {
      const hl = H[leakIdx];
      splitQ1 = flowAndDeriv(hu - hl, splitK1)[0];
      splitQ2 = flowAndDeriv(hl - hv, splitK2)[0];
      q = 0.5 * (splitQ1 + splitQ2);
    } else {
      const k = pipeConductance(p.length, p.diameter, p.roughness, p.status, p.minorLoss ?? 0);
      q = flowAndDeriv(hu - hv, k)[0];
    }
    const area = (Math.PI * Math.pow(p.diameter / 1000, 2)) / 4;
    pipeFlows[p.id] = q;
    pipeVelocities[p.id] = (Math.abs(q) * LPM_TO_M3S) / Math.max(area, 1e-6);
    pipeHeadLosses[p.id] = Math.abs(hu - hv);
  }

  let totalSupply = 0;
  for (const p of network.pipes) {
    const uFixed = fixedHeads.has(p.fromNode);
    const vFixed = fixedHeads.has(p.toNode);
    if (uFixed && !vFixed) {
      totalSupply += Math.max(0, splitPipe && p.id === splitPipe.id ? splitQ1 : pipeFlows[p.id]);
    } else if (vFixed && !uFixed) {
      totalSupply += Math.max(0, -(splitPipe && p.id === splitPipe.id ? splitQ2 : pipeFlows[p.id]));
    }
  }
  const totalDemand = network.nodes
    .filter((n) => !SOURCE_TYPES.has(n.type))
    .reduce((acc, n) => acc + Math.max(0, n.baseDemand * mult), 0);

  const sensorValues: Record<string, number> = {};
  for (const s of network.sensors) {
    if (s.type === 'pressure') {
      sensorValues[s.id] = nodePressures[s.targetId] ?? 0;
    } else if (splitPipe && s.targetId === splitPipe.id) {
      sensorValues[s.id] = fixedHeads.has(splitPipe.fromNode)
        ? Math.abs(splitQ1)
        : Math.max(Math.abs(splitQ1), Math.abs(splitQ2));
    } else {
      sensorValues[s.id] = Math.abs(pipeFlows[s.targetId] ?? 0);
    }
  }

  return {
    converged,
    iterations,
    maxResidual,
    hour,
    demandMultiplier: mult,
    nodeHeads,
    nodePressures,
    pipeFlows,
    pipeVelocities,
    pipeHeadLosses,
    sensorValues,
    totalSupply,
    totalDemand,
    leakFlow,
    leakPressure,
  };
}

export function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function gaussianNoise(rand: () => number): number {
  const u1 = Math.max(1e-7, rand());
  const u2 = rand();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function generateNoisyReadings(
  network: SocietyNetwork,
  leak: LeakSpec | null,
  hour = 8,
  noiseScale = 1.0,
  sensorSubset?: string[],
  seed = 42
): Record<string, number> {
  const rand = seededRandom(seed);
  const sim = solveHydraulics(network, hour, undefined, leak);
  const readings: Record<string, number> = {};
  const allowSet = sensorSubset ? new Set(sensorSubset) : null;
  for (const s of network.sensors) {
    if (!s.active) continue;
    if (allowSet && !allowSet.has(s.id)) continue;
    const baseVal = sim.sensorValues[s.id] ?? 0;
    const noisy = Math.max(0, baseVal + gaussianNoise(rand) * s.noiseStd * noiseScale);
    readings[s.id] = Number(noisy.toFixed(3));
  }
  return readings;
}

export function parseEpanetInp(text: string, name = 'Imported EPANET Society'): SocietyNetwork {
  const sections: Record<string, string[]> = {};
  let current: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split(';', 1)[0].trim();
    if (!line) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      current = line.slice(1, -1).trim().toUpperCase();
      sections[current] = sections[current] ?? [];
      continue;
    }
    if (current) sections[current].push(line);
  }

  const coords = new Map<string, [number, number]>();
  for (const line of sections.COORDINATES ?? []) {
    const p = line.split(/\s+/);
    if (p.length >= 3) {
      const x = parseFloat(p[1]);
      const y = parseFloat(p[2]);
      if (Number.isFinite(x) && Number.isFinite(y)) coords.set(p[0], [x, y]);
    }
  }

  const nodes: NetworkNode[] = [];
  const nodeIds = new Set<string>();

  for (const line of sections.JUNCTIONS ?? []) {
    const p = line.split(/\s+/);
    if (p.length >= 2) {
      const id = p[0];
      const elev = parseFloat(p[1]) || 0;
      const dem = parseFloat(p[2]) || 0;
      const baseDemand = dem > 0 && dem < 25 ? dem * 60 : dem;
      const [x, y] = coords.get(id) ?? [0, 0];
      nodes.push({ id, label: id, type: 'junction', x, y, elevation: elev, baseDemand });
      nodeIds.add(id);
    }
  }
  for (const line of sections.RESERVOIRS ?? []) {
    const p = line.split(/\s+/);
    if (p.length >= 2) {
      const id = p[0];
      const head = parseFloat(p[1]) || 22;
      const [x, y] = coords.get(id) ?? [0, 0];
      nodes.push({ id, label: `Res ${id}`, type: 'reservoir', x, y, elevation: 0, head, baseDemand: 0 });
      nodeIds.add(id);
    }
  }
  for (const line of sections.TANKS ?? []) {
    const p = line.split(/\s+/);
    if (p.length >= 3) {
      const id = p[0];
      const elev = parseFloat(p[1]) || 0;
      const lvl = parseFloat(p[2]) || 10;
      const [x, y] = coords.get(id) ?? [0, 0];
      nodes.push({ id, label: `Tank ${id}`, type: 'tank', x, y, elevation: elev, head: lvl + 12, baseDemand: 0 });
      nodeIds.add(id);
    }
  }

  if (nodes.length > 0) {
    if (coords.size >= Math.floor(nodes.length / 2) && coords.size > 1) {
      const xs = nodes.map((n) => n.x);
      const ys = nodes.map((n) => n.y);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      const dx = Math.max(maxX - minX, 1e-3);
      const dy = Math.max(maxY - minY, 1e-3);
      for (const n of nodes) {
        n.x = Math.round(100 + ((n.x - minX) / dx) * 800);
        n.y = Math.round(900 - ((n.y - minY) / dy) * 800);
      }
    } else {
      const cols = Math.max(2, Math.ceil(Math.sqrt(nodes.length)));
      const rows = Math.ceil(nodes.length / cols);
      nodes.forEach((n, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        n.x = Math.round(140 + (c * 720) / Math.max(cols - 1, 1));
        n.y = Math.round(140 + (r * 720) / Math.max(rows - 1, 1));
      });
    }
  }

  const pipes: NetworkPipe[] = [];
  for (const line of sections.PIPES ?? []) {
    const p = line.split(/\s+/);
    if (p.length >= 6 && nodeIds.has(p[1]) && nodeIds.has(p[2])) {
      const diam = Math.max(10, parseFloat(p[4]) || 100);
      pipes.push({
        id: p[0],
        label: `P-${p[0]}`,
        fromNode: p[1],
        toNode: p[2],
        length: Math.max(1, parseFloat(p[3]) || 40),
        diameter: diam,
        roughness: Math.max(30, parseFloat(p[5]) || 120),
        material: diam >= 150 ? 'DI' : 'HDPE',
        ageYears: 10,
        status: (p[7] ?? '').toLowerCase().includes('clos') ? 'closed' : 'open',
        isMain: diam >= 150,
      });
    }
  }

  const sensors: NetworkSensor[] = [];
  const nonSource = nodes.filter((n) => !SOURCE_TYPES.has(n.type));
  const step = Math.max(1, Math.floor(nonSource.length / 5));
  nonSource
    .filter((_, i) => i % step === 0)
    .slice(0, 6)
    .forEach((n, i) => {
      sensors.push({
        id: `PR-${i + 1}`,
        label: `PR-${i + 1} (${n.label})`,
        type: 'pressure',
        targetId: n.id,
        noiseStd: 0.16,
        active: true,
      });
    });
  if (pipes[0]) {
    sensors.push({
      id: 'FM-1',
      label: `FM-1 (${pipes[0].label})`,
      type: 'flow',
      targetId: pipes[0].id,
      noiseStd: 0.75,
      active: true,
    });
  }

  return {
    id: `epanet-${Date.now()}`,
    name,
    description: `Imported EPANET .inp with ${nodes.length} nodes and ${pipes.length} pipes.`,
    widthMeters: 200,
    heightMeters: 150,
    nodes,
    pipes,
    sensors,
    dataMode: 'uploaded',
  };
}

export function parseReadingsCsv(csvText: string): Record<string, number> {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return {};

  const out: Record<string, number> = {};
  const firstCols = lines[0].split(',').map((c) => c.trim().toLowerCase());
  const hasHeader = firstCols.some((c) => c.includes('sensor') || c.includes('value') || c.includes('reading') || c.includes('id'));
  const startIdx = hasHeader ? 1 : 0;

  // Support either wide format (sensorId columns with 1 row) or long format (sensorId,value)
  if (hasHeader && firstCols.length >= 3 && !firstCols.includes('sensorid') && !firstCols.includes('sensor_id')) {
    const headers = lines[0].split(',').map((c) => c.trim());
    const lastRow = lines[lines.length - 1].split(',').map((c) => c.trim());
    headers.forEach((h, idx) => {
      const v = parseFloat(lastRow[idx] ?? '');
      if (h && !h.toLowerCase().includes('time') && Number.isFinite(v)) {
        out[h] = v;
      }
    });
    return out;
  }

  for (let i = startIdx; i < lines.length; i++) {
    const parts = lines[i].split(',').map((c) => c.trim());
    if (parts.length < 2) continue;
    const key = parts[0];
    const val = parseFloat(parts[1]);
    if (key && Number.isFinite(val)) out[key] = val;
  }
  return out;
}
