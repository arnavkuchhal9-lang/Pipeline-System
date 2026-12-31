from __future__ import annotations

import math
from typing import Dict, List, Tuple
import numpy as np

from hydraulics import solve_hydraulics
from localization import localize_leak
from models import LeakSpec, NetworkNode, NetworkPipe, NetworkSensor, SocietyNetwork


def _pipe(
    pid: str,
    label: str,
    u: str,
    v: str,
    length: float,
    diam: float,
    material: str = "HDPE",
    age: float = 8.0,
    is_main: bool = False,
) -> NetworkPipe:
    rough = 135.0 if material == "HDPE" else (125.0 if material == "DI" else 105.0)
    return NetworkPipe(
        id=pid,
        label=label,
        fromNode=u,
        toNode=v,
        length=length,
        diameter=diam,
        roughness=rough,
        material=material,
        ageYears=age,
        isMain=is_main,
    )


def build_greenwood_residency() -> SocietyNetwork:
    nodes = [
        NetworkNode(id="OHT", label="Overhead Tank", type="tank", x=120, y=145, elevation=6.0, head=22.0),
        NetworkNode(id="J1", label="North-West Main", type="junction", x=250, y=170, elevation=1.2, baseDemand=3.0),
        NetworkNode(id="J2", label="North Gate Valve", type="valve", x=505, y=160, elevation=1.0, baseDemand=2.5),
        NetworkNode(id="J3", label="North-East Corner", type="junction", x=775, y=175, elevation=1.0, baseDemand=2.5),
        NetworkNode(id="J4", label="East Mid Junction", type="junction", x=805, y=490, elevation=0.8, baseDemand=3.0),
        NetworkNode(id="J5", label="South-East Corner", type="junction", x=770, y=805, elevation=0.5, baseDemand=2.5),
        NetworkNode(id="J6", label="Main Gate Meter", type="valve", x=505, y=820, elevation=0.4, baseDemand=3.8),
        NetworkNode(id="J7", label="South-West Corner", type="junction", x=230, y=805, elevation=0.6, baseDemand=2.5),
        NetworkNode(id="J8", label="West Mid Junction", type="junction", x=205, y=490, elevation=1.0, baseDemand=3.0),
        NetworkNode(id="TA", label="Tower A", type="building", x=355, y=355, elevation=0.5, baseDemand=18.0, flats=48),
        NetworkNode(id="TB", label="Tower B", type="building", x=650, y=355, elevation=0.5, baseDemand=17.0, flats=44),
        NetworkNode(id="TC", label="Tower C", type="building", x=355, y=645, elevation=0.4, baseDemand=16.5, flats=42),
        NetworkNode(id="TD", label="Tower D", type="building", x=650, y=645, elevation=0.4, baseDemand=19.0, flats=52),
        NetworkNode(id="CLUB", label="Clubhouse & Pool", type="building", x=505, y=500, elevation=0.2, baseDemand=12.0, flats=0),
    ]
    pipes = [
        _pipe("P1", "Riser OHT–NW", "OHT", "J1", 34, 80, "DI", 9, True),
        _pipe("P2", "North Ring W", "J1", "J2", 48, 50, "DI", 9, True),
        _pipe("P3", "North Ring E", "J2", "J3", 50, 50, "DI", 10, True),
        _pipe("P4", "East Ring N", "J3", "J4", 54, 50, "HDPE", 7, True),
        _pipe("P5", "East Ring S", "J4", "J5", 55, 50, "HDPE", 7, True),
        _pipe("P6", "South Ring E", "J5", "J6", 48, 50, "CI", 18, True),
        _pipe("P7", "South Ring W", "J6", "J7", 50, 50, "CI", 19, True),
        _pipe("P8", "West Ring S", "J7", "J8", 54, 50, "HDPE", 11, True),
        _pipe("P9", "West Ring N", "J8", "J1", 55, 50, "DI", 9, True),
        _pipe("P10", "Branch NW–Tower A", "J1", "TA", 38, 38, "HDPE", 6),
        _pipe("P11", "Branch N–Tower B", "J2", "TB", 42, 38, "HDPE", 6),
        _pipe("P12", "Branch NE–Tower B", "J3", "TB", 36, 38, "UPVC", 14),
        _pipe("P13", "Branch W–Tower A", "J8", "TA", 34, 38, "HDPE", 6),
        _pipe("P14", "Branch E–Tower D", "J4", "TD", 35, 38, "CI", 21),
        _pipe("P15", "Branch W–Tower C", "J7", "TC", 37, 38, "UPVC", 12),
        _pipe("P16", "Branch S–Tower C", "J6", "TC", 41, 38, "HDPE", 8),
        _pipe("P17", "Branch SE–Tower D", "J5", "TD", 36, 38, "CI", 20),
        _pipe("P18", "Core A–Clubhouse", "TA", "CLUB", 38, 35, "HDPE", 7),
        _pipe("P19", "Core B–Clubhouse", "TB", "CLUB", 38, 35, "HDPE", 7),
        _pipe("P20", "Core C–Clubhouse", "TC", "CLUB", 38, 35, "UPVC", 15),
        _pipe("P21", "Core D–Clubhouse", "TD", "CLUB", 38, 35, "UPVC", 15),
    ]
    sensors = [
        NetworkSensor(id="FM-1", label="Main Meter FM-1 (OHT)", type="flow", targetId="P1", noiseStd=0.70),
        NetworkSensor(id="FM-2", label="North Ring FM-2", type="flow", targetId="P3", noiseStd=0.60),
        NetworkSensor(id="PR-1", label="PR-1 (North Gate)", type="pressure", targetId="J2", noiseStd=0.08),
        NetworkSensor(id="PR-2", label="PR-2 (East Mid)", type="pressure", targetId="J4", noiseStd=0.08),
        NetworkSensor(id="PR-3", label="PR-3 (South Gate)", type="pressure", targetId="J6", noiseStd=0.08),
        NetworkSensor(id="PR-4", label="PR-4 (West Mid)", type="pressure", targetId="J8", noiseStd=0.08),
        NetworkSensor(id="PR-5", label="PR-5 (Clubhouse)", type="pressure", targetId="CLUB", noiseStd=0.09),
    ]
    return SocietyNetwork(
        id="greenwood-residency",
        name="Greenwood Residency",
        description="4-Tower gated society (186 flats) with clubhouse, overhead tank, looped ring main & 7 SCADA sensors.",
        widthMeters=180.0,
        heightMeters=135.0,
        nodes=nodes,
        pipes=pipes,
        sensors=sensors,
        dataMode="simulated",
    )


def build_palm_grove_villas() -> SocietyNetwork:
    nodes = [
        NetworkNode(id="SUMP", label="Booster Sump", type="sump", x=135, y=500, elevation=2.0, head=24.0),
        NetworkNode(id="G1", label="Main Gate Manifold", type="valve", x=275, y=500, elevation=1.0, baseDemand=0.8),
        NetworkNode(id="N1", label="North Lane W", type="junction", x=395, y=260, elevation=1.2, baseDemand=1.0),
        NetworkNode(id="N2", label="North Lane Mid", type="junction", x=595, y=245, elevation=1.3, baseDemand=1.0),
        NetworkNode(id="N3", label="North Cul-de-Sac", type="junction", x=805, y=270, elevation=1.4, baseDemand=1.0),
        NetworkNode(id="S1", label="South Lane W", type="junction", x=395, y=735, elevation=0.8, baseDemand=1.0),
        NetworkNode(id="S2", label="South Lane Mid", type="junction", x=595, y=750, elevation=0.7, baseDemand=1.0),
        NetworkNode(id="S3", label="South Cul-de-Sac", type="junction", x=805, y=725, elevation=0.6, baseDemand=1.0),
        NetworkNode(id="E1", label="Park Cross-Link", type="junction", x=835, y=500, elevation=0.9, baseDemand=1.4),
        NetworkNode(id="V1", label="Villas 1–4", type="building", x=480, y=385, elevation=1.0, baseDemand=4.4, flats=4),
        NetworkNode(id="V2", label="Villas 5–8", type="building", x=685, y=395, elevation=1.0, baseDemand=4.6, flats=4),
        NetworkNode(id="V3", label="Villas 9–12", type="building", x=480, y=615, elevation=0.8, baseDemand=4.2, flats=4),
        NetworkNode(id="V4", label="Villas 13–16", type="building", x=685, y=605, elevation=0.7, baseDemand=4.8, flats=4),
    ]
    pipes = [
        _pipe("P1", "Booster Header", "SUMP", "G1", 28, 70, "DI", 6, True),
        _pipe("P2", "North Feeder", "G1", "N1", 44, 48, "HDPE", 6, True),
        _pipe("P3", "North Lane 1", "N1", "N2", 40, 44, "HDPE", 6, True),
        _pipe("P4", "North Lane 2", "N2", "N3", 42, 44, "HDPE", 6, True),
        _pipe("P5", "South Feeder", "G1", "S1", 44, 48, "HDPE", 6, True),
        _pipe("P6", "South Lane 1", "S1", "S2", 40, 44, "UPVC", 14, True),
        _pipe("P7", "South Lane 2", "S2", "S3", 42, 44, "UPVC", 14, True),
        _pipe("P8", "Park Link N", "N3", "E1", 39, 38, "HDPE", 5, True),
        _pipe("P9", "Park Link S", "E1", "S3", 39, 38, "HDPE", 5, True),
        _pipe("P10", "Service V1", "N1", "V1", 26, 32, "HDPE", 5),
        _pipe("P11", "Service V2", "N2", "V2", 28, 32, "HDPE", 5),
        _pipe("P12", "Service V3", "S1", "V3", 26, 32, "UPVC", 12),
        _pipe("P13", "Service V4", "S2", "V4", 28, 32, "UPVC", 12),
        _pipe("P14", "Loop V1–V2", "V1", "V2", 34, 32, "HDPE", 5),
        _pipe("P15", "Loop V3–V4", "V3", "V4", 34, 32, "UPVC", 12),
        _pipe("P16", "Garden Cross", "V2", "E1", 32, 32, "HDPE", 5),
    ]
    sensors = [
        NetworkSensor(id="FM-1", label="Booster FM-1", type="flow", targetId="P1", noiseStd=0.65),
        NetworkSensor(id="FM-2", label="South Lane FM-2", type="flow", targetId="P5", noiseStd=0.55),
        NetworkSensor(id="PR-1", label="PR-1 (North Mid)", type="pressure", targetId="N2", noiseStd=0.14),
        NetworkSensor(id="PR-2", label="PR-2 (South Mid)", type="pressure", targetId="S2", noiseStd=0.14),
        NetworkSensor(id="PR-3", label="PR-3 (Park Link)", type="pressure", targetId="E1", noiseStd=0.14),
        NetworkSensor(id="PR-4", label="PR-4 (Villas 1–4)", type="pressure", targetId="V1", noiseStd=0.15),
    ]
    return SocietyNetwork(
        id="palm-grove-villas",
        name="Palm Grove Villas",
        description="16-Villa gated enclave with dual cul-de-sac lanes, central park cross-link & booster sump.",
        widthMeters=165.0,
        heightMeters=105.0,
        nodes=nodes,
        pipes=pipes,
        sensors=sensors,
        dataMode="simulated",
    )


def build_sunrise_heights() -> SocietyNetwork:
    nodes = [
        NetworkNode(id="OHT", label="Central Overhead Tank", type="tank", x=500, y=130, elevation=8.0, head=24.0),
        NetworkNode(id="Z1", label="DMA Valve Zone 1", type="valve", x=280, y=260, elevation=1.0, baseDemand=1.0),
        NetworkNode(id="Z2", label="DMA Valve Zone 2", type="valve", x=720, y=260, elevation=1.0, baseDemand=1.0),
        NetworkNode(id="T1", label="Sky Tower 1", type="building", x=220, y=510, elevation=0.5, baseDemand=10.2, flats=72),
        NetworkNode(id="T2", label="Sky Tower 2", type="building", x=500, y=460, elevation=0.5, baseDemand=11.0, flats=80),
        NetworkNode(id="T3", label="Sky Tower 3", type="building", x=780, y=510, elevation=0.5, baseDemand=9.8, flats=68),
        NetworkNode(id="STP", label="Utility & Fire Sump", type="junction", x=500, y=790, elevation=0.0, baseDemand=2.5),
        NetworkNode(id="W1", label="West Promenade", type="junction", x=260, y=760, elevation=0.4, baseDemand=1.2),
        NetworkNode(id="E1", label="East Promenade", type="junction", x=740, y=760, elevation=0.4, baseDemand=1.2),
    ]
    pipes = [
        _pipe("P1", "West Header OHT–Z1", "OHT", "Z1", 42, 75, "DI", 7, True),
        _pipe("P2", "East Header OHT–Z2", "OHT", "Z2", 42, 75, "DI", 7, True),
        _pipe("P3", "Z1–Tower 1", "Z1", "T1", 45, 50, "DI", 7, True),
        _pipe("P4", "Z1–Tower 2", "Z1", "T2", 48, 50, "HDPE", 6, True),
        _pipe("P5", "Z2–Tower 2", "Z2", "T2", 48, 50, "HDPE", 6, True),
        _pipe("P6", "Z2–Tower 3", "Z2", "T3", 45, 50, "DI", 7, True),
        _pipe("P7", "Tower 1–West Prom", "T1", "W1", 42, 42, "HDPE", 8),
        _pipe("P8", "Tower 3–East Prom", "T3", "E1", 42, 42, "HDPE", 8),
        _pipe("P9", "West Prom–STP", "W1", "STP", 44, 48, "CI", 16, True),
        _pipe("P10", "East Prom–STP", "E1", "STP", 44, 48, "CI", 16, True),
        _pipe("P11", "Tower 2–STP Spine", "T2", "STP", 55, 48, "HDPE", 9, True),
        _pipe("P12", "Tie Line Z1–Z2", "Z1", "Z2", 78, 48, "DI", 7, True),
    ]
    sensors = [
        NetworkSensor(id="FM-1", label="DMA-1 Flow Meter", type="flow", targetId="P1", noiseStd=0.8),
        NetworkSensor(id="FM-2", label="DMA-2 Flow Meter", type="flow", targetId="P2", noiseStd=0.8),
        NetworkSensor(id="PR-1", label="PR-1 (Tower 1)", type="pressure", targetId="T1", noiseStd=0.14),
        NetworkSensor(id="PR-2", label="PR-2 (Tower 2)", type="pressure", targetId="T2", noiseStd=0.14),
        NetworkSensor(id="PR-3", label="PR-3 (Tower 3)", type="pressure", targetId="T3", noiseStd=0.14),
        NetworkSensor(id="PR-4", label="PR-4 (West Prom)", type="pressure", targetId="W1", noiseStd=0.15),
        NetworkSensor(id="PR-5", label="PR-5 (East Prom)", type="pressure", targetId="E1", noiseStd=0.15),
    ]
    return SocietyNetwork(
        id="sunrise-heights",
        name="Sunrise Heights",
        description="High-rise 3-tower society (220 flats) with dual-DMA flow meters & central overhead tank.",
        widthMeters=190.0,
        heightMeters=140.0,
        nodes=nodes,
        pipes=pipes,
        sensors=sensors,
        dataMode="simulated",
    )


def get_builtin_societies() -> List[SocietyNetwork]:
    return [
        build_greenwood_residency(),
        build_palm_grove_villas(),
        build_sunrise_heights(),
    ]


def generate_noisy_readings(
    network: SocietyNetwork,
    leak: LeakSpec | None,
    hour: float = 8.0,
    noise_scale: float = 1.0,
    sensor_subset: List[str] | None = None,
    seed: int = 42,
) -> Dict[str, float]:
    """Generate sensor readings with realistic Gaussian measurement noise."""
    rng = np.random.default_rng(seed)
    sim = solve_hydraulics(network, hour=hour, leak=leak)
    readings: Dict[str, float] = {}
    for s in network.sensors:
        if not s.active:
            continue
        if sensor_subset is not None and s.id not in sensor_subset:
            continue
        true_val = sim.sensorValues.get(s.id, 0.0)
        noise = float(rng.normal(0.0, s.noiseStd * noise_scale))
        val = max(0.0, true_val + noise)
        readings[s.id] = round(val, 3)
    return readings


def run_benchmark(
    network: SocietyNetwork,
    trials: int = 16,
    hour: float = 8.0,
    seed: int = 123,
) -> Dict:
    """
    Reproducible benchmark evaluating Top-1, Top-3, Top-5 accuracy, mean rank,
    and false-alarm rate under Clean, Noisy, Sparse, and Very Sparse measurement regimes.
    """
    rng = np.random.default_rng(seed)
    active_pipes = [p for p in network.pipes if p.status != "closed"]
    all_sensor_ids = [s.id for s in network.sensors if s.active]
    regimes = [
        {"name": "All Sensors · Clean (0.5× noise)", "noise": 0.5, "keep": len(all_sensor_ids)},
        {"name": "All Sensors · Realistic (1.0× noise)", "noise": 1.0, "keep": len(all_sensor_ids)},
        {"name": "High Noise (2.2× noise)", "noise": 2.2, "keep": len(all_sensor_ids)},
        {"name": "Sparse (60% sensors)", "noise": 1.0, "keep": max(3, int(round(len(all_sensor_ids) * 0.6)))},
        {"name": "Very Sparse (3 sensors)", "noise": 1.0, "keep": min(3, len(all_sensor_ids))},
    ]

    results = []
    for r_idx, reg in enumerate(regimes):
        top1 = top3 = top5 = 0
        rank_sum = 0.0
        false_alarms = 0
        no_leak_trials = max(4, trials // 3)

        subset = all_sensor_ids[: reg["keep"]]
        for t in range(trials):
            pipe = active_pipes[int(rng.integers(0, len(active_pipes)))]
            pos = float(rng.uniform(0.2, 0.8))
            cd = float(rng.uniform(3.2, 8.2))
            obs = generate_noisy_readings(
                network,
                leak=LeakSpec(pipeId=pipe.id, position=pos, emitterCoeff=cd),
                hour=hour,
                noise_scale=reg["noise"],
                sensor_subset=subset,
                seed=seed + r_idx * 1000 + t,
            )
            loc = localize_leak(network, obs, hour=hour, use_age_prior=False)
            rank_found = next((c.rank for c in loc.candidates if c.pipeId == pipe.id), len(active_pipes))
            if rank_found == 1:
                top1 += 1
            if rank_found <= 3:
                top3 += 1
            if rank_found <= 5:
                top5 += 1
            rank_sum += rank_found

        for t in range(no_leak_trials):
            obs = generate_noisy_readings(
                network,
                leak=None,
                hour=hour,
                noise_scale=reg["noise"],
                sensor_subset=subset,
                seed=seed + 9000 + r_idx * 100 + t,
            )
            loc = localize_leak(network, obs, hour=hour, use_age_prior=False)
            if loc.anomalyDetected:
                false_alarms += 1

        results.append(
            {
                "regime": reg["name"],
                "sensorCount": reg["keep"],
                "noiseScale": reg["noise"],
                "trials": trials,
                "top1Pct": round(top1 / trials * 100.0, 1),
                "top3Pct": round(top3 / trials * 100.0, 1),
                "top5Pct": round(top5 / trials * 100.0, 1),
                "meanRank": round(rank_sum / trials, 2),
                "falseAlarmPct": round(false_alarms / no_leak_trials * 100.0, 1),
            }
        )

    return {
        "networkId": network.id,
        "networkName": network.name,
        "pipeCount": len(active_pipes),
        "regimes": results,
    }
