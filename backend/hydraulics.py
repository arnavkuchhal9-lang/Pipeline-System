from __future__ import annotations

import math
from typing import Dict, List, Optional, Tuple
import numpy as np

from models import LeakSpec, NetworkNode, NetworkPipe, NetworkSensor, SimulationResult, SocietyNetwork

# Typical residential housing society 24-hour diurnal demand multipliers (hourly 0..23)
DIURNAL_CURVE_24H = [
    0.35, 0.28, 0.25, 0.25, 0.38, 0.72,  # 00:00 - 05:00
    1.25, 1.72, 1.65, 1.28, 0.92, 0.78,  # 06:00 - 11:00
    0.85, 0.92, 0.74, 0.68, 0.78, 1.05,  # 12:00 - 17:00
    1.38, 1.68, 1.60, 1.25, 0.82, 0.50,  # 18:00 - 23:00
]

SOURCE_TYPES = {"tank", "reservoir", "sump"}
HW_N = 1.852
HW_EXP = 1.0 / HW_N  # ~0.539957
MIN_DH = 1e-6
LPM_TO_M3S = 1.0 / 60000.0
M3S_TO_LPM = 60000.0


def get_diurnal_multiplier(hour: float) -> float:
    """Linearly interpolate the 24-hour residential society diurnal demand factor."""
    h = hour % 24.0
    i0 = int(math.floor(h)) % 24
    i1 = (i0 + 1) % 24
    frac = h - math.floor(h)
    return DIURNAL_CURVE_24H[i0] * (1.0 - frac) + DIURNAL_CURVE_24H[i1] * frac


def _pipe_conductance(length_m: float, diameter_mm: float, roughness: float, status: str, minor_loss: float = 0.0) -> float:
    """
    Hazen-Williams conductance k in m^3/s per (m^0.54):
      h_f = 10.67 * L * Q^1.852 / (C^1.852 * D^4.8704)
      => Q = k * |dh|^0.539957 * sign(dh)
    where L in m, D in m, Q in m^3/s.
    """
    if status == "closed":
        return 0.0
    L = max(length_m, 0.5)
    D = max(diameter_mm / 1000.0, 0.008)
    C = max(roughness, 20.0)
    throttle_factor = 0.42 if status == "throttled" else 1.0
    # Approximate minor loss as equivalent length multiplier
    eff_L = L * (1.0 + max(minor_loss, 0.0) * 0.05)
    R = 10.67 * eff_L / ((C ** HW_N) * (D ** 4.8704))
    return ((1.0 / R) ** HW_EXP) * throttle_factor


def _pipe_flow_and_deriv(dh: float, k_m3s: float) -> Tuple[float, float]:
    """
    Return (Q_lpm, dQ_lpm / d(dh)) for head difference dh = H_from - H_to.
    Smoothly linearizes very small |dh| to guarantee invertible Jacobian.
    """
    if k_m3s <= 0.0:
        return 0.0, 0.0
    abs_dh = abs(dh)
    if abs_dh < MIN_DH:
        slope_m3s = k_m3s * (MIN_DH ** (HW_EXP - 1.0))
        q = slope_m3s * dh * M3S_TO_LPM
        return q, slope_m3s * M3S_TO_LPM
    sign = 1.0 if dh >= 0.0 else -1.0
    q_m3s = sign * k_m3s * (abs_dh ** HW_EXP)
    dq_m3s = HW_EXP * k_m3s * (abs_dh ** (HW_EXP - 1.0))
    return q_m3s * M3S_TO_LPM, dq_m3s * M3S_TO_LPM


def _source_head(node: NetworkNode) -> float:
    default_head = 24.0 if node.type == "tank" else (22.0 if node.type == "reservoir" else 18.0)
    return node.elevation + (node.head if node.head is not None else default_head)


def solve_hydraulics(
    network: SocietyNetwork,
    hour: float = 8.0,
    demand_multiplier: Optional[float] = None,
    leak: Optional[LeakSpec] = None,
    max_iter: int = 45,
    tol_lpm: float = 1e-3,
) -> SimulationResult:
    """
    Solve steady-state hydraulics for a society water distribution network
    using damped nodal Newton-Raphson with Hazen-Williams head loss and
    optional pressure-dependent emitter leak.
    """
    mult = get_diurnal_multiplier(hour) if demand_multiplier is None else float(demand_multiplier)

    nodes_map: Dict[str, NetworkNode] = {n.id: n for n in network.nodes}
    unknown_ids: List[str] = []
    fixed_heads: Dict[str, float] = {}

    for n in network.nodes:
        if n.type in SOURCE_TYPES:
            fixed_heads[n.id] = _source_head(n)
        else:
            unknown_ids.append(n.id)

    # Virtual leak node (if leak is active and valid)
    leak_node_id = "__LEAK__"
    leak_elevation = 0.0
    leak_coeff = 0.0
    split_pipe_id: Optional[str] = None
    split_pipes: List[Tuple[str, str, str, float]] = []  # (id, u, v, k_m3s)

    if leak is not None and leak.emitterCoeff > 0.0:
        target_pipe = next((p for p in network.pipes if p.id == leak.pipeId and p.status != "closed"), None)
        if target_pipe is not None and target_pipe.fromNode in nodes_map and target_pipe.toNode in nodes_map:
            n_from = nodes_map[target_pipe.fromNode]
            n_to = nodes_map[target_pipe.toNode]
            pos = max(0.05, min(0.95, leak.position))
            leak_elevation = n_from.elevation * (1.0 - pos) + n_to.elevation * pos
            leak_coeff = leak.emitterCoeff
            split_pipe_id = target_pipe.id
            unknown_ids.append(leak_node_id)

            k1 = _pipe_conductance(target_pipe.length * pos, target_pipe.diameter, target_pipe.roughness, target_pipe.status, target_pipe.minorLoss * pos)
            k2 = _pipe_conductance(target_pipe.length * (1.0 - pos), target_pipe.diameter, target_pipe.roughness, target_pipe.status, target_pipe.minorLoss * (1.0 - pos))
            split_pipes.append((f"{target_pipe.id}__a", target_pipe.fromNode, leak_node_id, k1))
            split_pipes.append((f"{target_pipe.id}__b", leak_node_id, target_pipe.toNode, k2))

    edges: List[Tuple[str, str, str, float]] = []
    for p in network.pipes:
        if p.fromNode not in nodes_map or p.toNode not in nodes_map:
            continue
        if p.id == split_pipe_id:
            edges.extend(split_pipes)
        else:
            k = _pipe_conductance(p.length, p.diameter, p.roughness, p.status, p.minorLoss)
            edges.append((p.id, p.fromNode, p.toNode, k))

    n_unk = len(unknown_ids)
    unk_idx = {nid: i for i, nid in enumerate(unknown_ids)}

    if n_unk == 0 or not fixed_heads:
        # Degenerate graph fallback
        node_heads = {n.id: fixed_heads.get(n.id, n.elevation) for n in network.nodes}
        node_pressures = {n.id: max(0.0, node_heads[n.id] - n.elevation) for n in network.nodes}
        return SimulationResult(
            converged=False,
            iterations=0,
            maxResidual=0.0,
            hour=hour,
            demandMultiplier=mult,
            nodeHeads=node_heads,
            nodePressures=node_pressures,
            pipeFlows={p.id: 0.0 for p in network.pipes},
            pipeVelocities={p.id: 0.0 for p in network.pipes},
            pipeHeadLosses={p.id: 0.0 for p in network.pipes},
            sensorValues={s.id: 0.0 for s in network.sensors},
            totalSupply=0.0,
            totalDemand=0.0,
        )

    avg_source_head = float(np.mean(list(fixed_heads.values())))
    H = np.full(n_unk, avg_source_head - 2.0, dtype=np.float64)

    demands = np.zeros(n_unk, dtype=np.float64)
    elevs = np.zeros(n_unk, dtype=np.float64)
    for i, nid in enumerate(unknown_ids):
        if nid == leak_node_id:
            demands[i] = 0.0
            elevs[i] = leak_elevation
        else:
            demands[i] = max(0.0, nodes_map[nid].baseDemand * mult)
            elevs[i] = nodes_map[nid].elevation

    converged = False
    iters = 0
    max_res = 1e9

    def evaluate_residual(h_vec: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        res = demands.copy()  # positive = net outflow needed from pipes
        jac = np.zeros((n_unk, n_unk), dtype=np.float64)

        for _, u, v, k in edges:
            if k <= 0.0:
                continue
            iu = unk_idx.get(u)
            iv = unk_idx.get(v)
            hu = h_vec[iu] if iu is not None else fixed_heads[u]
            hv = h_vec[iv] if iv is not None else fixed_heads[v]
            q, dq = _pipe_flow_and_deriv(hu - hv, k)
            # q flows from u to v => leaves u (+q), enters v (-q)
            if iu is not None:
                res[iu] += q
                jac[iu, iu] += dq
            if iv is not None:
                res[iv] -= q
                jac[iv, iv] += dq
            if iu is not None and iv is not None:
                jac[iu, iv] -= dq
                jac[iv, iu] -= dq

        if leak_coeff > 0.0 and leak_node_id in unk_idx:
            il = unk_idx[leak_node_id]
            pressure = h_vec[il] - leak_elevation
            if pressure > 1e-4:
                sq = math.sqrt(pressure)
                q_leak = leak_coeff * sq
                dq_leak = 0.5 * leak_coeff / sq
                res[il] += q_leak
                jac[il, il] += dq_leak

        return res, jac

    # Tiny Tikhonov regularization keeps isolated subgraphs nonsingular
    eye = np.eye(n_unk, dtype=np.float64)

    for it in range(1, max_iter + 1):
        iters = it
        res, jac = evaluate_residual(H)
        max_res = float(np.max(np.abs(res)))
        if max_res < tol_lpm:
            converged = True
            break

        try:
            delta = np.linalg.solve(jac + 1e-7 * eye, -res)
        except np.linalg.LinAlgError:
            delta = np.linalg.lstsq(jac + 1e-5 * eye, -res, rcond=None)[0]

        # Backtracking line search for rock-solid convergence
        step = 1.0
        base_norm = float(np.dot(res, res))
        accepted = False
        while step >= 0.0625:
            h_trial = H + step * delta
            res_trial, _ = evaluate_residual(h_trial)
            if float(np.dot(res_trial, res_trial)) < base_norm:
                H = h_trial
                accepted = True
                break
            step *= 0.5
        if not accepted:
            H = H + 0.25 * np.clip(delta, -5.0, 5.0)

    node_heads: Dict[str, float] = dict(fixed_heads)
    for nid, idx in unk_idx.items():
        if nid != leak_node_id:
            node_heads[nid] = float(H[idx])

    node_pressures: Dict[str, float] = {}
    for n in network.nodes:
        node_pressures[n.id] = float(node_heads.get(n.id, n.elevation) - n.elevation)

    leak_pressure = 0.0
    leak_flow = 0.0
    if leak_coeff > 0.0 and leak_node_id in unk_idx:
        leak_pressure = max(0.0, float(H[unk_idx[leak_node_id]] - leak_elevation))
        leak_flow = leak_coeff * math.sqrt(leak_pressure)

    # Compute pipe flows, velocities, head losses
    pipe_flows: Dict[str, float] = {}
    pipe_velocities: Dict[str, float] = {}
    pipe_head_losses: Dict[str, float] = {}

    for p in network.pipes:
        if p.fromNode not in nodes_map or p.toNode not in nodes_map:
            pipe_flows[p.id] = 0.0
            pipe_velocities[p.id] = 0.0
            pipe_head_losses[p.id] = 0.0
            continue
        if p.id == split_pipe_id and leak_node_id in unk_idx:
            _, _, _, k1 = split_pipes[0]
            _, _, _, k2 = split_pipes[1]
            hu = node_heads[p.fromNode]
            hl = float(H[unk_idx[leak_node_id]])
            hv = node_heads[p.toNode]
            q1, _ = _pipe_flow_and_deriv(hu - hl, k1)
            q2, _ = _pipe_flow_and_deriv(hl - hv, k2)
            q = 0.5 * (q1 + q2)
            hl_loss = abs(hu - hv)
        else:
            k = _pipe_conductance(p.length, p.diameter, p.roughness, p.status, p.minorLoss)
            hu = node_heads[p.fromNode]
            hv = node_heads[p.toNode]
            q, _ = _pipe_flow_and_deriv(hu - hv, k)
            hl_loss = abs(hu - hv)

        area_m2 = math.pi * ((p.diameter / 1000.0) ** 2) / 4.0
        vel = (abs(q) * LPM_TO_M3S) / max(area_m2, 1e-6)
        pipe_flows[p.id] = float(q)
        pipe_velocities[p.id] = float(vel)
        pipe_head_losses[p.id] = float(hl_loss)

    # Supply = total outflow leaving source nodes
    total_supply = 0.0
    for p in network.pipes:
        if p.fromNode in fixed_heads and p.toNode not in fixed_heads:
            total_supply += max(0.0, pipe_flows[p.id])
        elif p.toNode in fixed_heads and p.fromNode not in fixed_heads:
            total_supply += max(0.0, -pipe_flows[p.id])
    # Better account for split pipe leaving a source
    if split_pipe_id is not None and leak_node_id in unk_idx:
        tp = next((p for p in network.pipes if p.id == split_pipe_id), None)
        if tp is not None:
            hl = float(H[unk_idx[leak_node_id]])
            if tp.fromNode in fixed_heads and tp.toNode not in fixed_heads:
                total_supply -= max(0.0, pipe_flows[tp.id])
                q1, _ = _pipe_flow_and_deriv(node_heads[tp.fromNode] - hl, split_pipes[0][3])
                total_supply += max(0.0, q1)
            elif tp.toNode in fixed_heads and tp.fromNode not in fixed_heads:
                total_supply -= max(0.0, -pipe_flows[tp.id])
                q2, _ = _pipe_flow_and_deriv(hl - node_heads[tp.toNode], split_pipes[1][3])
                total_supply += max(0.0, q2)

    total_demand = float(sum(max(0.0, n.baseDemand * mult) for n in network.nodes if n.type not in SOURCE_TYPES))

    sensor_values: Dict[str, float] = {}
    for s in network.sensors:
        if s.type == "pressure":
            sensor_values[s.id] = float(node_pressures.get(s.targetId, 0.0))
        else:
            # Flow meters measure signed flow magnitude matching expected baseline orientation (positive absolute flow)
            if s.targetId == split_pipe_id and split_pipe_id is not None and leak_node_id in unk_idx:
                tp = next((p for p in network.pipes if p.id == split_pipe_id), None)
                if tp is not None:
                    hl = float(H[unk_idx[leak_node_id]])
                    q1, _ = _pipe_flow_and_deriv(node_heads[tp.fromNode] - hl, split_pipes[0][3])
                    q2, _ = _pipe_flow_and_deriv(hl - node_heads[tp.toNode], split_pipes[1][3])
                    sensor_values[s.id] = float(abs(q1) if tp.fromNode in fixed_heads else max(abs(q1), abs(q2)))
                else:
                    sensor_values[s.id] = float(abs(pipe_flows.get(s.targetId, 0.0)))
            else:
                sensor_values[s.id] = float(abs(pipe_flows.get(s.targetId, 0.0)))

    return SimulationResult(
        converged=converged,
        iterations=iters,
        maxResidual=max_res,
        hour=hour,
        demandMultiplier=mult,
        nodeHeads=node_heads,
        nodePressures=node_pressures,
        pipeFlows=pipe_flows,
        pipeVelocities=pipe_velocities,
        pipeHeadLosses=pipe_head_losses,
        sensorValues=sensor_values,
        totalSupply=float(total_supply),
        totalDemand=total_demand,
        leakFlow=float(leak_flow),
        leakPressure=float(leak_pressure),
    )


def parse_epanet_inp(text: str, name: str = "Imported EPANET Network") -> SocietyNetwork:
    """
    Lightweight EPANET .inp parser supporting [JUNCTIONS], [RESERVOIRS], [TANKS],
    [PIPES], [VALVES], [COORDINATES], and [DEMANDS].
    """
    sections: Dict[str, List[str]] = {}
    current: Optional[str] = None
    for raw_line in text.splitlines():
        line = raw_line.split(";", 1)[0].strip()
        if not line:
            continue
        if line.startswith("[") and line.endswith("]"):
            current = line[1:-1].strip().upper()
            sections.setdefault(current, [])
            continue
        if current is not None:
            sections[current].append(line)

    coords: Dict[str, Tuple[float, float]] = {}
    for line in sections.get("COORDINATES", []):
        parts = line.split()
        if len(parts) >= 3:
            try:
                coords[parts[0]] = (float(parts[1]), float(parts[2]))
            except ValueError:
                pass

    raw_nodes: List[NetworkNode] = []
    node_ids = set()

    for line in sections.get("JUNCTIONS", []):
        parts = line.split()
        if len(parts) >= 2:
            nid = parts[0]
            elev = float(parts[1])
            demand = float(parts[2]) if len(parts) >= 3 else 0.0
            # EPANET demands are often in LPS -> convert to LPM if small (< 20)
            demand_lpm = demand * 60.0 if 0 < demand < 25 else demand
            x, y = coords.get(nid, (0.0, 0.0))
            raw_nodes.append(NetworkNode(id=nid, label=nid, type="junction", x=x, y=y, elevation=elev, baseDemand=demand_lpm))
            node_ids.add(nid)

    for line in sections.get("RESERVOIRS", []):
        parts = line.split()
        if len(parts) >= 2:
            nid = parts[0]
            head = float(parts[1])
            x, y = coords.get(nid, (0.0, 0.0))
            raw_nodes.append(NetworkNode(id=nid, label=f"Res {nid}", type="reservoir", x=x, y=y, elevation=0.0, head=head))
            node_ids.add(nid)

    for line in sections.get("TANKS", []):
        parts = line.split()
        if len(parts) >= 3:
            nid = parts[0]
            elev = float(parts[1])
            init_level = float(parts[2])
            x, y = coords.get(nid, (0.0, 0.0))
            raw_nodes.append(NetworkNode(id=nid, label=f"Tank {nid}", type="tank", x=x, y=y, elevation=elev, head=init_level + 12.0))
            node_ids.add(nid)

    # Normalize coordinates into 100..900 x 100..900
    if raw_nodes:
        if len(coords) >= len(raw_nodes) // 2 and len(coords) > 1:
            xs = [n.x for n in raw_nodes]
            ys = [n.y for n in raw_nodes]
            min_x, max_x = min(xs), max(xs)
            min_y, max_y = min(ys), max(ys)
            dx = max(max_x - min_x, 1e-3)
            dy = max(max_y - min_y, 1e-3)
            for n in raw_nodes:
                n.x = round(100.0 + ((n.x - min_x) / dx) * 800.0, 1)
                n.y = round(900.0 - ((n.y - min_y) / dy) * 800.0, 1)
        else:
            cols = max(2, int(math.ceil(math.sqrt(len(raw_nodes)))))
            for idx, n in enumerate(raw_nodes):
                r, c = divmod(idx, cols)
                n.x = round(140.0 + c * (720.0 / max(cols - 1, 1)), 1)
                n.y = round(140.0 + r * (720.0 / max(math.ceil(len(raw_nodes) / cols) - 1, 1)), 1)

    pipes: List[NetworkPipe] = []
    for line in sections.get("PIPES", []):
        parts = line.split()
        if len(parts) >= 6:
            pid, u, v = parts[0], parts[1], parts[2]
            if u not in node_ids or v not in node_ids:
                continue
            length = max(1.0, float(parts[3]))
            diam = max(10.0, float(parts[4]))
            rough = max(30.0, float(parts[5]))
            status_str = parts[7].lower() if len(parts) >= 8 else "open"
            status = "closed" if "clos" in status_str else "open"
            pipes.append(
                NetworkPipe(
                    id=pid,
                    label=f"P-{pid}",
                    fromNode=u,
                    toNode=v,
                    length=length,
                    diameter=diam,
                    roughness=rough,
                    material="DI" if diam >= 150 else "HDPE",
                    status=status,
                    isMain=diam >= 150,
                )
            )

    # Auto-place starter sensors if none exist in .inp
    sensors = []
    non_source = [n for n in raw_nodes if n.type not in SOURCE_TYPES]
    step = max(1, len(non_source) // 5)
    for idx, n in enumerate(non_source[::step][:6]):
        sensors.append(
            NetworkSensor(
                id=f"PR-{idx + 1}",
                label=f"PR-{idx + 1} ({n.label})",
                type="pressure",
                targetId=n.id,
                noiseStd=0.18,
            )
        )
    if pipes:
        sensors.append(
            NetworkSensor(
                id="FM-1",
                label=f"FM-1 ({pipes[0].label})",
                type="flow",
                targetId=pipes[0].id,
                noiseStd=0.8,
            )
        )

    return SocietyNetwork(
        id="epanet-imported",
        name=name,
        description=f"Imported EPANET .inp with {len(raw_nodes)} nodes and {len(pipes)} pipes.",
        nodes=raw_nodes,
        pipes=pipes,
        sensors=sensors,
        dataMode="uploaded",
    )
