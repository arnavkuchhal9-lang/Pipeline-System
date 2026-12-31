from __future__ import annotations

import math
import time
from typing import Dict, List, Optional, Tuple
import numpy as np

from hydraulics import get_diurnal_multiplier, solve_hydraulics
from models import (
    CandidatePipe,
    LeakSpec,
    LocalizationResult,
    NetworkPipe,
    NetworkSensor,
    SensorAnomaly,
    SimulationResult,
    SocietyNetwork,
)

# Typical water tariff used for residential society loss estimates (INR per 1,000 L / tanker equivalent)
DEFAULT_WATER_COST_INR_PER_KL = 65.0


def _compute_log_likelihood(
    observed: Dict[str, float],
    predicted: Dict[str, float],
    sensors: List[NetworkSensor],
    robust_huber: bool = True,
) -> Tuple[float, float]:
    """
    Compute Gaussian (or softly-Huberized for meter fault resilience) log-likelihood
    and normalized RMSE across all active sensors with observations.
    """
    ll = 0.0
    sq_norm = 0.0
    count = 0

    for s in sensors:
        if not s.active or s.id not in observed:
            continue
        obs = observed[s.id]
        pred = predicted.get(s.id, obs)
        sigma = max(s.noiseStd, 0.08 if s.type == "pressure" else 0.4)
        z = (obs - pred) / sigma
        if robust_huber and abs(z) > 4.0:
            # Huber tail prevents one faulty meter from collapsing the posterior
            ll -= 4.0 * abs(z) - 8.0
        else:
            ll -= 0.5 * (z * z)
        sq_norm += z * z
        count += 1

    rmse = math.sqrt(sq_norm / max(count, 1))
    return ll, rmse


def _build_inspection_action(pipe: NetworkPipe, position: float, nodes_map: dict, est_flow: float) -> str:
    u_label = nodes_map[pipe.fromNode].label if pipe.fromNode in nodes_map else pipe.fromNode
    v_label = nodes_map[pipe.toNode].label if pipe.toNode in nodes_map else pipe.toNode
    dist_m = round(pipe.length * position)
    if est_flow >= 18.0:
        method = "Immediate step-test / valve isolation + acoustic ground mic sweep"
    elif est_flow >= 8.0:
        method = "Targeted acoustic correlator & pressure-logger check"
    else:
        method = "Off-peak night listening survey (02:00–04:00 AM)"
    return f"{method} on {pipe.label} ~{dist_m} m from {u_label} toward {v_label} ({round(position * 100)}% mark)."


def localize_leak(
    network: SocietyNetwork,
    observed_readings: Dict[str, float],
    hour: float = 8.0,
    demand_multiplier: Optional[float] = None,
    use_age_prior: bool = True,
    robust_huber: bool = True,
    water_cost_inr_per_kl: float = DEFAULT_WATER_COST_INR_PER_KL,
) -> LocalizationResult:
    """
    LeakLens Stages 2-4:
      - Stage 2 (Detect): compare observed readings against baseline (no-leak) simulation.
      - Stage 3 (Localize): test candidate leak locations & emitter sizes on every active pipe,
        score via Bayesian posterior over candidate pipe sections.
      - Stage 4 (Prioritize): rank pipes with confidence, entropy/uncertainty, evidence,
        and field inspection recommendations.
    Notice: this function NEVER receives any true leak location.
    """
    t0 = time.perf_counter()
    mult = get_diurnal_multiplier(hour) if demand_multiplier is None else float(demand_multiplier)
    baseline: SimulationResult = solve_hydraulics(network, hour=hour, demand_multiplier=mult, leak=None)
    nodes_map = {n.id: n for n in network.nodes}

    active_sensors = [s for s in network.sensors if s.active and s.id in observed_readings]
    if not active_sensors:
        return LocalizationResult(
            anomalyDetected=False,
            anomalyScore=0.0,
            flowImbalanceLpm=0.0,
            estimatedDailyLossLiters=0.0,
            estimatedDailyCostInr=0.0,
            entropyBits=0.0,
            identifiabilityScore=0.0,
            credibleSet95Count=0,
            sensorAnomalies=[],
            candidates=[],
            confounderWarnings=["No active sensor readings were provided for localization."],
            summary="Upload or enable at least 2–3 pressure/flow readings to run leak localization.",
            dataMode=network.dataMode,
            hour=hour,
            demandMultiplier=mult,
            activeSensorCount=0,
            testedPipeCount=0,
            runtimeMs=round((time.perf_counter() - t0) * 1000.0, 2),
        )

    # --- Stage 2: Anomaly detection ---
    base_ll, base_rmse = _compute_log_likelihood(observed_readings, baseline.sensorValues, active_sensors, robust_huber=False)
    pressure_drops: List[float] = []
    flow_excesses: List[float] = []
    flagged_count = 0
    max_abs_z = 0.0

    for s in active_sensors:
        obs = observed_readings[s.id]
        exp = baseline.sensorValues.get(s.id, 0.0)
        sigma = max(s.noiseStd, 0.08 if s.type == "pressure" else 0.4)
        res = obs - exp
        z = res / sigma
        max_abs_z = max(max_abs_z, abs(z))
        if abs(z) >= 2.2:
            flagged_count += 1
        if s.type == "pressure":
            pressure_drops.append(exp - obs)
        else:
            flow_excesses.append(res)

    flow_imbalance = max(flow_excesses) if flow_excesses else 0.0
    max_pressure_drop = max(pressure_drops) if pressure_drops else 0.0
    anomaly_score = min(100.0, round((1.0 - math.exp(-0.18 * (base_rmse ** 1.65))) * 100.0, 1))
    anomaly_detected = anomaly_score >= 32.0 or flagged_count >= 1 and max_abs_z >= 2.6

    # --- Stage 3: Candidate-scenario simulation ---
    candidate_pipes = [p for p in network.pipes if p.status != "closed" and p.fromNode in nodes_map and p.toNode in nodes_map]
    # Adaptive emitter grid based on observed imbalance so both small seepage and bursts are captured
    est_scale = max(2.0, abs(flow_imbalance) / max(math.sqrt(max(np.mean(list(baseline.nodePressures.values())), 4.0)), 2.0))
    cd_grid = sorted(
        set(
            round(v, 2)
            for v in [
                0.8, 1.8, 3.0, 4.5, 6.2, 8.5, 11.5,
                max(0.5, est_scale * 0.65),
                max(1.0, est_scale * 1.0),
                max(1.5, est_scale * 1.35),
            ]
        )
    )
    pos_grid = [0.25, 0.5, 0.75]

    raw_scored: List[dict] = []
    # Compute priors (length + material/age vulnerability)
    log_priors: List[float] = []
    for p in candidate_pipes:
        if use_age_prior:
            mat_factor = 1.35 if p.material.upper() in {"CI", "GI", "AC"} else (1.1 if p.material.upper() == "UPVC" else 1.0)
            age_factor = 1.0 + min(p.ageYears, 40.0) / 80.0
            prior_w = max(10.0, p.length) * mat_factor * age_factor
        else:
            prior_w = 1.0
        log_priors.append(math.log(prior_w))

    for p, log_prior in zip(candidate_pipes, log_priors):
        best_ll = -1e18
        best_sim: Optional[SimulationResult] = None
        best_cd = 0.0
        best_pos = 0.5
        best_rmse = 1e9

        # Quick coarse pass at mid-pipe across emitter sizes
        coarse_results: List[Tuple[float, float]] = []
        for cd in cd_grid:
            sim = solve_hydraulics(network, hour=hour, demand_multiplier=mult, leak=LeakSpec(pipeId=p.id, position=0.5, emitterCoeff=cd))
            ll, rmse = _compute_log_likelihood(observed_readings, sim.sensorValues, active_sensors, robust_huber=robust_huber)
            coarse_results.append((ll, cd))
            if ll > best_ll:
                best_ll = ll
                best_sim = sim
                best_cd = cd
                best_pos = 0.5
                best_rmse = rmse

        # Refine position on the best emitter coeff
        coarse_results.sort(reverse=True)
        top_cds = [cd for _, cd in coarse_results[:2]]
        for cd in top_cds:
            for pos in pos_grid:
                if pos == 0.5:
                    continue
                sim = solve_hydraulics(network, hour=hour, demand_multiplier=mult, leak=LeakSpec(pipeId=p.id, position=pos, emitterCoeff=cd))
                ll, rmse = _compute_log_likelihood(observed_readings, sim.sensorValues, active_sensors, robust_huber=robust_huber)
                if ll > best_ll:
                    best_ll = ll
                    best_sim = sim
                    best_cd = cd
                    best_pos = pos
                    best_rmse = rmse

        raw_scored.append(
            {
                "pipe": p,
                "ll": best_ll,
                "log_post_unnorm": best_ll + log_prior,
                "rmse": best_rmse,
                "cd": best_cd,
                "pos": best_pos,
                "sim": best_sim,
            }
        )

    # Normalize Bayesian posterior with numerical stability
    if raw_scored:
        # Soft tempering slightly avoids unrealistic 99.99% overconfidence when model noise exists
        temperature = 1.0 if len(active_sensors) <= 5 else 1.15
        max_lp = max(r["log_post_unnorm"] / temperature for r in raw_scored)
        exps = [math.exp(max(-60.0, (r["log_post_unnorm"] / temperature) - max_lp)) for r in raw_scored]
        denom = sum(exps) or 1.0
        probs = [e / denom for e in exps]
    else:
        probs = []

    for r, prob in zip(raw_scored, probs):
        r["prob"] = prob

    raw_scored.sort(key=lambda r: r["prob"], reverse=True)

    # Posterior entropy & identifiability score
    max_entropy = math.log2(max(len(raw_scored), 2))
    entropy_bits = -sum(p * math.log2(max(p, 1e-12)) for p in probs if p > 0)
    identifiability = max(0.0, min(100.0, round((1.0 - entropy_bits / max_entropy) * 100.0, 1)))

    # 95% credible pipe set size
    cum = 0.0
    credible_95 = 0
    for r in raw_scored:
        cum += r["prob"]
        credible_95 += 1
        if cum >= 0.95:
            break

    best_entry = raw_scored[0] if raw_scored else None
    best_sim_values = best_entry["sim"].sensorValues if best_entry and best_entry["sim"] else baseline.sensorValues

    # Build sensor anomaly comparison table
    sensor_anomalies: List[SensorAnomaly] = []
    for s in network.sensors:
        if s.id not in observed_readings:
            continue
        obs = float(observed_readings[s.id])
        exp = float(baseline.sensorValues.get(s.id, 0.0))
        sim_val = float(best_sim_values.get(s.id, exp))
        sigma = max(s.noiseStd, 0.08 if s.type == "pressure" else 0.4)
        res = obs - exp
        z = res / sigma
        sensor_anomalies.append(
            SensorAnomaly(
                sensorId=s.id,
                label=s.label,
                type=s.type,
                targetId=s.targetId,
                observed=round(obs, 2),
                expected=round(exp, 2),
                simulated=round(sim_val, 2),
                residual=round(res, 2),
                zScore=round(z, 2),
                unit="m" if s.type == "pressure" else "L/min",
                flagged=abs(z) >= 2.2,
            )
        )

    # Build ranked candidates with supporting evidence
    candidates: List[CandidatePipe] = []
    for idx, r in enumerate(raw_scored[: min(10, len(raw_scored))]):
        p: NetworkPipe = r["pipe"]
        sim: SimulationResult = r["sim"]
        est_flow = sim.leakFlow if sim else 0.0
        est_day_l = est_flow * 60.0 * 24.0
        evidence: List[str] = []
        # Find top 2 matching sensors where the candidate leak closely reproduces the anomaly
        sensor_fits = []
        for s in active_sensors:
            obs = observed_readings[s.id]
            exp = baseline.sensorValues.get(s.id, 0.0)
            pred = sim.sensorValues.get(s.id, exp)
            delta_obs = obs - exp
            delta_pred = pred - exp
            unit = "m" if s.type == "pressure" else "L/min"
            if abs(delta_obs) >= 0.3:
                match_err = abs(obs - pred)
                sensor_fits.append((match_err, s, delta_obs, delta_pred, unit))
        sensor_fits.sort(key=lambda t: t[0])
        for _, s, d_obs, d_pred, unit in sensor_fits[:2]:
            evidence.append(f"{s.label}: obs {d_obs:+.2f} {unit} vs sim {d_pred:+.2f} {unit}")
        evidence.append(f"Fit residual: {r['rmse']:.2f}σ (vs baseline {base_rmse:.2f}σ)")
        if p.ageYears >= 15:
            evidence.append(f"Elevated pipe risk: {p.material}, {p.ageYears:.0f} yrs old")

        candidates.append(
            CandidatePipe(
                rank=idx + 1,
                pipeId=p.id,
                label=p.label,
                fromNode=p.fromNode,
                toNode=p.toNode,
                probability=round(r["prob"] * 100.0, 1),
                estimatedLeakFlow=round(est_flow, 2),
                estimatedLeakDayLiters=round(est_day_l, 0),
                estimatedPosition=round(r["pos"], 2),
                bestEmitterCoeff=round(r["cd"], 2),
                fitRmse=round(r["rmse"], 2),
                logLikelihood=round(r["ll"], 2),
                evidence=evidence,
                inspectionAction=_build_inspection_action(p, r["pos"], nodes_map, est_flow),
            )
        )

    # --- Confounder & limitation warnings ---
    warnings: List[str] = []
    if len(active_sensors) < 4:
        warnings.append(f"Sparse telemetry ({len(active_sensors)} active sensors): multiple pipes may share similar pressure signatures.")
    if credible_95 >= 4:
        warnings.append(f"Moderate uncertainty: {credible_95} pipes fall inside the 95% credible set. Consider adding 1–2 temporary pressure loggers.")
    if not flow_excesses:
        warnings.append("No active flow meter reading: pressure drops alone could be caused by peak demand surges or partially closed valves.")
    if 6.5 <= hour <= 9.5 or 18.5 <= hour <= 21.5:
        warnings.append("Peak residential demand window: verify that abnormal pressure drops are not caused by sudden tank refill or block demand spikes.")
    if any(abs(sa.zScore) > 6.5 for sa in sensor_anomalies) and best_entry and best_entry["rmse"] > 2.5:
        warnings.append("High residual persists even for the best leak scenario: check for meter calibration faults, valve state mismatch, or multiple simultaneous leaks.")
    if network.dataMode == "simulated":
        warnings.append("Simulated mode: readings were generated from a virtual hydraulic model. Real society deployments require utility validation and field inspection.")

    est_loss_lpm = best_entry["sim"].leakFlow if (best_entry and best_entry["sim"] and anomaly_detected) else max(0.0, flow_imbalance)
    est_daily_l = est_loss_lpm * 60.0 * 24.0
    est_daily_cost = (est_daily_l / 1000.0) * water_cost_inr_per_kl

    if anomaly_detected and candidates:
        top = candidates[0]
        summary = (
            f"Leak anomaly detected ({anomaly_score:.0f}% confidence). "
            f"Top suspect: {top.label} ({top.probability:.1f}% posterior), est. loss {top.estimatedLeakFlow:.1f} L/min "
            f"(~{round(est_daily_l):,} L/day)."
        )
    else:
        summary = (
            f"No strong leak signature detected (anomaly score {anomaly_score:.0f}%). "
            f"Observed readings are consistent with normal diurnal operation."
        )

    return LocalizationResult(
        anomalyDetected=anomaly_detected,
        anomalyScore=anomaly_score,
        flowImbalanceLpm=round(flow_imbalance, 2),
        estimatedDailyLossLiters=round(est_daily_l, 0),
        estimatedDailyCostInr=round(est_daily_cost, 0),
        entropyBits=round(entropy_bits, 2),
        identifiabilityScore=identifiability,
        credibleSet95Count=credible_95,
        sensorAnomalies=sensor_anomalies,
        candidates=candidates,
        confounderWarnings=warnings,
        summary=summary,
        dataMode=network.dataMode,
        hour=hour,
        demandMultiplier=round(mult, 2),
        activeSensorCount=len(active_sensors),
        testedPipeCount=len(candidate_pipes),
        runtimeMs=round((time.perf_counter() - t0) * 1000.0, 2),
    )


def score_with_ml_ensemble(
    network: SocietyNetwork,
    observed_readings: Dict[str, float],
    hour: float = 8.0,
    samples_per_pipe: int = 8,
    seed: int = 42,
) -> Dict:
    """
    Hybrid ML leak-pipe scorer using scikit-learn RandomForest / XGBoost trained
    on physics-simulated residual vectors generated on-the-fly for the uploaded society.
    """
    t0 = time.perf_counter()
    rng = np.random.default_rng(seed)
    active_sensors = [s for s in network.sensors if s.active and s.id in observed_readings]
    nodes_map = {n.id: n for n in network.nodes}
    pipes = [p for p in network.pipes if p.status != "closed" and p.fromNode in nodes_map and p.toNode in nodes_map]

    if len(active_sensors) < 2 or len(pipes) < 2:
        return {"model": "none", "rankings": [], "runtimeMs": 0.0}

    baseline = solve_hydraulics(network, hour=hour, leak=None)
    X_rows = []
    y_rows = []

    for idx, p in enumerate(pipes):
        for _ in range(samples_per_pipe):
            pos = float(rng.uniform(0.15, 0.85))
            cd = float(rng.uniform(1.5, 9.5))
            sim = solve_hydraulics(network, hour=hour, leak=LeakSpec(pipeId=p.id, position=pos, emitterCoeff=cd))
            vec = []
            for s in active_sensors:
                noise = float(rng.normal(0.0, max(s.noiseStd, 0.08)))
                vec.append((sim.sensorValues.get(s.id, 0.0) + noise) - baseline.sensorValues.get(s.id, 0.0))
            X_rows.append(vec)
            y_rows.append(idx)

    X = np.array(X_rows, dtype=np.float32)
    y = np.array(y_rows, dtype=np.int32)
    x_obs = np.array([[observed_readings[s.id] - baseline.sensorValues.get(s.id, 0.0) for s in active_sensors]], dtype=np.float32)

    model_name = "RandomForest"
    try:
        from xgboost import XGBClassifier

        clf = XGBClassifier(
            n_estimators=80,
            max_depth=4,
            learning_rate=0.14,
            subsample=0.85,
            random_state=seed,
            n_jobs=1,
            eval_metric="mlogloss",
        )
        clf.fit(X, y)
        proba = clf.predict_proba(x_obs)[0]
        model_name = "XGBoost"
    except Exception:
        from sklearn.ensemble import RandomForestClassifier

        clf = RandomForestClassifier(n_estimators=120, max_depth=8, random_state=seed)
        clf.fit(X, y)
        proba = clf.predict_proba(x_obs)[0]

    rankings = sorted(
        [
            {"pipeId": pipes[i].id, "label": pipes[i].label, "mlProbability": round(float(proba[i]) * 100.0, 1)}
            for i in range(len(pipes))
        ],
        key=lambda r: r["mlProbability"],
        reverse=True,
    )

    return {
        "model": model_name,
        "trainingScenarios": len(X_rows),
        "rankings": rankings[:8],
        "runtimeMs": round((time.perf_counter() - t0) * 1000.0, 1),
    }
