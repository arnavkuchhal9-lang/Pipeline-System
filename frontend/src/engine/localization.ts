import {
  BenchmarkRegime,
  BenchmarkReport,
  CandidatePipe,
  LocalizationResult,
  NetworkNode,
  NetworkPipe,
  NetworkSensor,
  SensorAnomaly,
  SimulationResult,
  SocietyNetwork,
} from '../types';
import { generateNoisyReadings, getDiurnalMultiplier, seededRandom, solveHydraulics } from './hydraulics';

const DEFAULT_COST_INR_PER_KL = 65;

function computeLogLikelihood(
  observed: Record<string, number>,
  predicted: Record<string, number>,
  sensors: NetworkSensor[],
  robustHuber: boolean
): [number, number] {
  let ll = 0;
  let sqNorm = 0;
  let count = 0;
  for (const s of sensors) {
    if (!s.active || !(s.id in observed)) continue;
    const obs = observed[s.id];
    const pred = predicted[s.id] ?? obs;
    const sigma = Math.max(s.noiseStd, s.type === 'pressure' ? 0.08 : 0.4);
    const z = (obs - pred) / sigma;
    if (robustHuber && Math.abs(z) > 4) {
      ll -= 4 * Math.abs(z) - 8;
    } else {
      ll -= 0.5 * z * z;
    }
    sqNorm += z * z;
    count++;
  }
  return [ll, Math.sqrt(sqNorm / Math.max(count, 1))];
}

function buildInspectionAction(
  pipe: NetworkPipe,
  position: number,
  nodesMap: Map<string, NetworkNode>,
  estFlow: number
): string {
  const uLabel = nodesMap.get(pipe.fromNode)?.label ?? pipe.fromNode;
  const vLabel = nodesMap.get(pipe.toNode)?.label ?? pipe.toNode;
  const distM = Math.round(pipe.length * position);
  let method = 'Off-peak night listening survey (02:00–04:00 AM)';
  if (estFlow >= 18) method = 'Immediate step-test / valve isolation + acoustic ground mic sweep';
  else if (estFlow >= 8) method = 'Targeted acoustic correlator & pressure-logger check';
  return `${method} on ${pipe.label} ~${distM} m from ${uLabel} toward ${vLabel} (${Math.round(position * 100)}% mark).`;
}

export function localizeLeakLocal(
  network: SocietyNetwork,
  observedReadings: Record<string, number>,
  hour = 8,
  options?: { useAgePrior?: boolean; robustHuber?: boolean; costPerKl?: number }
): LocalizationResult {
  const t0 = performance.now();
  const useAgePrior = options?.useAgePrior ?? true;
  const robustHuber = options?.robustHuber ?? true;
  const costPerKl = options?.costPerKl ?? DEFAULT_COST_INR_PER_KL;

  const mult = getDiurnalMultiplier(hour);
  const baseline = solveHydraulics(network, hour, mult, null);
  const nodesMap = new Map<string, NetworkNode>();
  network.nodes.forEach((n) => nodesMap.set(n.id, n));

  const activeSensors = network.sensors.filter((s) => s.active && s.id in observedReadings);
  if (activeSensors.length === 0) {
    return {
      anomalyDetected: false,
      anomalyScore: 0,
      flowImbalanceLpm: 0,
      estimatedDailyLossLiters: 0,
      estimatedDailyCostInr: 0,
      entropyBits: 0,
      identifiabilityScore: 0,
      credibleSet95Count: 0,
      sensorAnomalies: [],
      candidates: [],
      confounderWarnings: ['No active sensor readings provided.'],
      summary: 'Enable or upload at least 2–3 pressure/flow readings to run leak localization.',
      dataMode: network.dataMode,
      hour,
      demandMultiplier: Number(mult.toFixed(2)),
      activeSensorCount: 0,
      testedPipeCount: 0,
      runtimeMs: Number((performance.now() - t0).toFixed(1)),
    };
  }

  const [, baseRmse] = computeLogLikelihood(observedReadings, baseline.sensorValues, activeSensors, false);
  const pressureDrops: number[] = [];
  const flowExcesses: number[] = [];
  let flaggedCount = 0;
  let maxAbsZ = 0;

  for (const s of activeSensors) {
    const obs = observedReadings[s.id];
    const exp = baseline.sensorValues[s.id] ?? 0;
    const sigma = Math.max(s.noiseStd, s.type === 'pressure' ? 0.08 : 0.4);
    const res = obs - exp;
    const z = res / sigma;
    if (Math.abs(z) > maxAbsZ) maxAbsZ = Math.abs(z);
    if (Math.abs(z) >= 2.2) flaggedCount++;
    if (s.type === 'pressure') pressureDrops.push(exp - obs);
    else flowExcesses.push(res);
  }

  const flowImbalance = flowExcesses.length > 0 ? Math.max(...flowExcesses) : 0;
  const anomalyScore = Math.min(100, Number(((1 - Math.exp(-0.18 * Math.pow(baseRmse, 1.65))) * 100).toFixed(1)));
  const anomalyDetected = anomalyScore >= 32 || (flaggedCount >= 1 && maxAbsZ >= 2.6);

  const candidatePipes = network.pipes.filter(
    (p) => p.status !== 'closed' && nodesMap.has(p.fromNode) && nodesMap.has(p.toNode)
  );
  const pressuresArr = Object.values(baseline.nodePressures);
  const meanP = pressuresArr.length ? pressuresArr.reduce((a, b) => a + b, 0) / pressuresArr.length : 12;
  const estScale = Math.max(2, Math.abs(flowImbalance) / Math.max(Math.sqrt(Math.max(meanP, 4)), 2));

  const cdGrid = Array.from(
    new Set(
      [0.8, 1.8, 3.0, 4.5, 6.2, 8.5, 11.5, Math.max(0.5, estScale * 0.7), Math.max(1.0, estScale), Math.max(1.5, estScale * 1.3)].map(
        (v) => Number(v.toFixed(2))
      )
    )
  ).sort((a, b) => a - b);

  interface ScoredEntry {
    pipe: NetworkPipe;
    ll: number;
    logPost: number;
    rmse: number;
    cd: number;
    pos: number;
    sim: SimulationResult;
    prob: number;
  }

  const scored: ScoredEntry[] = [];
  for (const p of candidatePipes) {
    let priorW = 1;
    if (useAgePrior) {
      const mUpper = p.material.toUpperCase();
      const matF = mUpper === 'CI' || mUpper === 'GI' || mUpper === 'AC' ? 1.35 : mUpper === 'UPVC' ? 1.1 : 1.0;
      const ageF = 1 + Math.min(p.ageYears, 40) / 80;
      priorW = Math.max(10, p.length) * matF * ageF;
    }
    const logPrior = Math.log(priorW);

    let bestLl = -1e18;
    let bestRmse = 1e9;
    let bestCd = cdGrid[0];
    let bestPos = 0.5;
    let bestSim: SimulationResult = baseline;

    const coarse: { ll: number; cd: number }[] = [];
    for (const cd of cdGrid) {
      const sim = solveHydraulics(network, hour, mult, { pipeId: p.id, position: 0.5, emitterCoeff: cd });
      const [ll, rmse] = computeLogLikelihood(observedReadings, sim.sensorValues, activeSensors, robustHuber);
      coarse.push({ ll, cd });
      if (ll > bestLl) {
        bestLl = ll;
        bestRmse = rmse;
        bestCd = cd;
        bestPos = 0.5;
        bestSim = sim;
      }
    }

    // Refine position along pipe for top 2 emitter sizes
    coarse.sort((a, b) => b.ll - a.ll);
    for (const item of coarse.slice(0, 2)) {
      for (const pos of [0.25, 0.75]) {
        const sim = solveHydraulics(network, hour, mult, { pipeId: p.id, position: pos, emitterCoeff: item.cd });
        const [ll, rmse] = computeLogLikelihood(observedReadings, sim.sensorValues, activeSensors, robustHuber);
        if (ll > bestLl) {
          bestLl = ll;
          bestRmse = rmse;
          bestCd = item.cd;
          bestPos = pos;
          bestSim = sim;
        }
      }
    }

    scored.push({
      pipe: p,
      ll: bestLl,
      logPost: bestLl + logPrior,
      rmse: bestRmse,
      cd: bestCd,
      pos: bestPos,
      sim: bestSim,
      prob: 0,
    });
  }

  if (scored.length > 0) {
    const temp = activeSensors.length <= 5 ? 1.0 : 1.15;
    const maxLp = Math.max(...scored.map((r) => r.logPost / temp));
    const exps = scored.map((r) => Math.exp(Math.max(-60, r.logPost / temp - maxLp)));
    const denom = exps.reduce((a, b) => a + b, 0) || 1;
    scored.forEach((r, i) => {
      r.prob = exps[i] / denom;
    });
    scored.sort((a, b) => b.prob - a.prob);
  }

  const maxEntropy = Math.log2(Math.max(scored.length, 2));
  const entropyBits = -scored.reduce((acc, r) => (r.prob > 0 ? acc + r.prob * Math.log2(Math.max(r.prob, 1e-12)) : acc), 0);
  const identifiabilityScore = Math.max(0, Math.min(100, Number(((1 - entropyBits / maxEntropy) * 100).toFixed(1))));

  let cum = 0;
  let credibleSet95Count = 0;
  for (const r of scored) {
    cum += r.prob;
    credibleSet95Count++;
    if (cum >= 0.95) break;
  }

  const bestEntry = scored[0] ?? null;
  const bestVals = bestEntry ? bestEntry.sim.sensorValues : baseline.sensorValues;

  const sensorAnomalies: SensorAnomaly[] = network.sensors
    .filter((s) => s.id in observedReadings)
    .map((s) => {
      const obs = observedReadings[s.id];
      const exp = baseline.sensorValues[s.id] ?? 0;
      const simVal = bestVals[s.id] ?? exp;
      const sigma = Math.max(s.noiseStd, s.type === 'pressure' ? 0.08 : 0.4);
      const res = obs - exp;
      const z = res / sigma;
      return {
        sensorId: s.id,
        label: s.label,
        type: s.type,
        targetId: s.targetId,
        observed: Number(obs.toFixed(2)),
        expected: Number(exp.toFixed(2)),
        simulated: Number(simVal.toFixed(2)),
        residual: Number(res.toFixed(2)),
        zScore: Number(z.toFixed(2)),
        unit: s.type === 'pressure' ? 'm' : 'L/min',
        flagged: Math.abs(z) >= 2.2,
      };
    });

  const candidates: CandidatePipe[] = scored.slice(0, 10).map((r, idx) => {
    const estFlow = r.sim.leakFlow;
    const estDayL = estFlow * 60 * 24;
    const fits = activeSensors
      .map((s) => {
        const obs = observedReadings[s.id];
        const exp = baseline.sensorValues[s.id] ?? 0;
        const pred = r.sim.sensorValues[s.id] ?? exp;
        return {
          err: Math.abs(obs - pred),
          label: s.label,
          dObs: obs - exp,
          dPred: pred - exp,
          unit: s.type === 'pressure' ? 'm' : 'L/min',
        };
      })
      .filter((f) => Math.abs(f.dObs) >= 0.3)
      .sort((a, b) => a.err - b.err);

    const evidence = fits.slice(0, 2).map(
      (f) => `${f.label}: obs ${f.dObs >= 0 ? '+' : ''}${f.dObs.toFixed(2)} ${f.unit} vs sim ${f.dPred >= 0 ? '+' : ''}${f.dPred.toFixed(2)} ${f.unit}`
    );
    evidence.push(`Fit residual: ${r.rmse.toFixed(2)}σ (baseline ${baseRmse.toFixed(2)}σ)`);
    if (r.pipe.ageYears >= 15) {
      evidence.push(`Elevated pipe risk: ${r.pipe.material}, ${Math.round(r.pipe.ageYears)} yrs old`);
    }

    return {
      rank: idx + 1,
      pipeId: r.pipe.id,
      label: r.pipe.label,
      fromNode: r.pipe.fromNode,
      toNode: r.pipe.toNode,
      probability: Number((r.prob * 100).toFixed(1)),
      estimatedLeakFlow: Number(estFlow.toFixed(2)),
      estimatedLeakDayLiters: Math.round(estDayL),
      estimatedPosition: Number(r.pos.toFixed(2)),
      bestEmitterCoeff: Number(r.cd.toFixed(2)),
      fitRmse: Number(r.rmse.toFixed(2)),
      logLikelihood: Number(r.ll.toFixed(2)),
      evidence,
      inspectionAction: buildInspectionAction(r.pipe, r.pos, nodesMap, estFlow),
    };
  });

  const warnings: string[] = [];
  if (activeSensors.length < 4) {
    warnings.push(`Sparse telemetry (${activeSensors.length} active sensors): multiple pipes may share similar pressure signatures.`);
  }
  if (credibleSet95Count >= 4) {
    warnings.push(`Moderate uncertainty: ${credibleSet95Count} pipes fall inside the 95% credible set. Consider adding 1–2 temporary pressure loggers.`);
  }
  if (flowExcesses.length === 0) {
    warnings.push('No active flow meter reading: pressure drops alone may reflect demand surges or valve operations.');
  }
  if ((hour >= 6.5 && hour <= 9.5) || (hour >= 18.5 && hour <= 21.5)) {
    warnings.push('Peak residential demand window: confirm pressure drops are not caused by sudden tank refill or block demand spikes.');
  }
  if (sensorAnomalies.some((sa) => Math.abs(sa.zScore) > 6.5) && bestEntry && bestEntry.rmse > 2.5) {
    warnings.push('High residual remains even for the best leak scenario: check meter calibration, valve status, or multiple leaks.');
  }
  if (network.dataMode === 'simulated') {
    warnings.push('Simulated mode: readings come from a virtual hydraulic simulator. Real society deployments require utility validation and on-site inspection.');
  }

  const estLossLpm = bestEntry && anomalyDetected ? bestEntry.sim.leakFlow : Math.max(0, flowImbalance);
  const estDailyL = estLossLpm * 60 * 24;
  const estDailyCost = (estDailyL / 1000) * costPerKl;

  const summary =
    anomalyDetected && candidates[0]
      ? `Leak anomaly detected (${Math.round(anomalyScore)}% confidence). Top suspect: ${candidates[0].label} (${candidates[0].probability.toFixed(1)}% posterior), est. loss ${candidates[0].estimatedLeakFlow.toFixed(1)} L/min (~${Math.round(estDailyL).toLocaleString()} L/day).`
      : `No strong leak signature detected (anomaly score ${Math.round(anomalyScore)}%). Readings match normal diurnal operation.`;

  return {
    anomalyDetected,
    anomalyScore,
    flowImbalanceLpm: Number(flowImbalance.toFixed(2)),
    estimatedDailyLossLiters: Math.round(estDailyL),
    estimatedDailyCostInr: Math.round(estDailyCost),
    entropyBits: Number(entropyBits.toFixed(2)),
    identifiabilityScore,
    credibleSet95Count,
    sensorAnomalies,
    candidates,
    confounderWarnings: warnings,
    summary,
    dataMode: network.dataMode,
    hour,
    demandMultiplier: Number(mult.toFixed(2)),
    activeSensorCount: activeSensors.length,
    testedPipeCount: candidatePipes.length,
    runtimeMs: Number((performance.now() - t0).toFixed(1)),
  };
}

export function runBenchmarkLocal(network: SocietyNetwork, trials = 12, hour = 8, seed = 123): BenchmarkReport {
  const rand = seededRandom(seed);
  const activePipes = network.pipes.filter((p) => p.status !== 'closed');
  const allSensors = network.sensors.filter((s) => s.active).map((s) => s.id);
  const regimesCfg = [
    { name: 'All Sensors · Clean (0.5× noise)', noise: 0.5, keep: allSensors.length },
    { name: 'All Sensors · Realistic (1.0× noise)', noise: 1.0, keep: allSensors.length },
    { name: 'High Noise (2.2× noise)', noise: 2.2, keep: allSensors.length },
    { name: 'Sparse (60% sensors)', noise: 1.0, keep: Math.max(3, Math.round(allSensors.length * 0.6)) },
    { name: 'Very Sparse (3 sensors)', noise: 1.0, keep: Math.min(3, allSensors.length) },
  ];

  const regimes: BenchmarkRegime[] = regimesCfg.map((reg, rIdx) => {
    let top1 = 0, top3 = 0, top5 = 0, rankSum = 0, falseAlarms = 0;
    const noLeakTrials = Math.max(4, Math.floor(trials / 3));
    const subset = allSensors.slice(0, reg.keep);

    for (let t = 0; t < trials; t++) {
      const pipe = activePipes[Math.floor(rand() * activePipes.length)];
      const pos = 0.2 + rand() * 0.6;
      const cd = 3.2 + rand() * 5.0;
      const obs = generateNoisyReadings(network, { pipeId: pipe.id, position: pos, emitterCoeff: cd }, hour, reg.noise, subset, seed + rIdx * 1000 + t);
      const loc = localizeLeakLocal(network, obs, hour, { useAgePrior: false });
      const found = loc.candidates.find((c) => c.pipeId === pipe.id)?.rank ?? activePipes.length;
      if (found === 1) top1++;
      if (found <= 3) top3++;
      if (found <= 5) top5++;
      rankSum += found;
    }

    for (let t = 0; t < noLeakTrials; t++) {
      const obs = generateNoisyReadings(network, null, hour, reg.noise, subset, seed + 9000 + rIdx * 100 + t);
      const loc = localizeLeakLocal(network, obs, hour, { useAgePrior: false });
      if (loc.anomalyDetected) falseAlarms++;
    }

    return {
      regime: reg.name,
      sensorCount: reg.keep,
      noiseScale: reg.noise,
      trials,
      top1Pct: Number(((top1 / trials) * 100).toFixed(1)),
      top3Pct: Number(((top3 / trials) * 100).toFixed(1)),
      top5Pct: Number(((top5 / trials) * 100).toFixed(1)),
      meanRank: Number((rankSum / trials).toFixed(2)),
      falseAlarmPct: Number(((falseAlarms / noLeakTrials) * 100).toFixed(1)),
    };
  });

  return {
    networkId: network.id,
    networkName: network.name,
    pipeCount: activePipes.length,
    regimes,
  };
}
