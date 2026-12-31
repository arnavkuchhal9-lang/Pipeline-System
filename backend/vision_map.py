from __future__ import annotations

import math
from typing import Dict, List, Tuple
import cv2
import numpy as np

from models import NetworkNode, NetworkPipe, NetworkSensor, SocietyNetwork


def _dist_norm(a: Tuple[float, float], b: Tuple[float, float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _pixel_to_meters(n1: NetworkNode, n2: NetworkNode, width_m: float, height_m: float) -> float:
    dx = ((n1.x - n2.x) / 1000.0) * width_m
    dy = ((n1.y - n2.y) / 1000.0) * height_m
    return round(max(8.0, math.hypot(dx, dy)), 1)


def _extract_building_centroids(img: np.ndarray) -> List[Tuple[float, float]]:
    """
    Detect rectangular/polygon building footprints on a society map/blueprint/satellite image.
    Uses adaptive thresholding + contour area/aspect filtering with NMS deduplication.
    """
    h, w = img.shape[:2]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    blur = cv2.GaussianBlur(gray, (5, 5), 0)

    # Combine Canny edges + adaptive threshold to work on both bright CAD blueprints and satellite shots
    edges = cv2.Canny(blur, 50, 150)
    adapt = cv2.adaptiveThreshold(blur, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY_INV, 21, 7)
    combined = cv2.bitwise_or(edges, adapt)
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (7, 7))
    closed = cv2.morphologyEx(combined, cv2.MORPH_CLOSE, kernel, iterations=2)

    contours, _ = cv2.findContours(closed, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    img_area = float(w * h)
    candidates: List[Tuple[float, float, float]] = []  # (area, nx, ny)

    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < img_area * 0.015 or area > img_area * 0.14:
            continue
        x, y, bw, bh = cv2.boundingRect(cnt)
        aspect = max(bw, bh) / max(min(bw, bh), 1)
        extent = area / max(bw * bh, 1)
        # Skip hollow frames (like compound walls) by requiring solid rectangular extent
        if aspect > 3.2 or extent < 0.72:
            continue
        cx = (x + bw * 0.5) / w * 1000.0
        cy = (y + bh * 0.5) / h * 1000.0
        # Keep away from extreme border frames
        if cx < 110 or cx > 890 or cy < 110 or cy > 890:
            continue
        candidates.append((area, cx, cy))

    candidates.sort(key=lambda t: t[0], reverse=True)
    # Deduplicate nearby centroids
    kept: List[Tuple[float, float]] = []
    for _, cx, cy in candidates:
        if all(_dist_norm((cx, cy), prev) >= 135.0 for prev in kept):
            kept.append((cx, cy))
        if len(kept) >= 8:
            break
    return kept


def _count_road_lines(img: np.ndarray) -> int:
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, 60, 160)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 180.0, threshold=65, minLineLength=max(40, img.shape[1] // 10), maxLineGap=18)
    return 0 if lines is None else int(len(lines))


def analyze_society_map(
    image_bytes: bytes,
    name: str = "Uploaded Society",
    width_m: float = 160.0,
    height_m: float = 110.0,
) -> SocietyNetwork:
    """
    Analyze an uploaded society layout / blueprint / satellite screenshot using OpenCV,
    estimate building blocks & road density, and synthesize a connected, hydraulically
    valid looped pipeline graph mapped cleanly onto the uploaded image.
    """
    arr = np.frombuffer(image_bytes, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Could not decode uploaded image. Please upload a valid PNG, JPG, or WEBP file.")

    h, w = img.shape[:2]
    # Resize for fast, deterministic vision processing while preserving aspect ratio
    max_dim = 900
    if max(h, w) > max_dim:
        scale = max_dim / max(h, w)
        img = cv2.resize(img, (int(w * scale), int(h * scale)))

    # Adjust height proportionally if user didn't customize
    aspect = img.shape[0] / max(img.shape[1], 1)
    if abs(height_m - 110.0) < 0.1:
        height_m = round(max(60.0, min(260.0, width_m * aspect)), 1)

    detected_blocks = _extract_building_centroids(img)
    road_lines = _count_road_lines(img)
    mode = "opencv-contour" if len(detected_blocks) >= 3 else "smart-grid-overlay"

    if len(detected_blocks) < 3:
        # Clean 2x3 residential block overlay fitted inside the uploaded image
        block_centers = [
            (270.0, 320.0), (500.0, 310.0), (730.0, 320.0),
            (270.0, 660.0), (500.0, 670.0), (730.0, 660.0),
        ]
    else:
        block_centers = detected_blocks

    # Sort blocks top-to-bottom, left-to-right for tidy naming (Block A, B, C...)
    block_centers.sort(key=lambda p: (round(p[1] / 220.0), p[0]))

    nodes: List[NetworkNode] = []
    # Fixed-head Overhead Tank (top-left perimeter) & Underground Sump (bottom-center gate)
    nodes.append(
        NetworkNode(id="OHT", label="Overhead Tank", type="tank", x=115.0, y=135.0, elevation=6.0, head=22.0)
    )
    # Create a looped ring main around the detected blocks
    xs = [p[0] for p in block_centers]
    ys = [p[1] for p in block_centers]
    pad_x, pad_y = 95.0, 95.0
    lx = max(95.0, min(xs) - pad_x)
    rx = min(905.0, max(xs) + pad_x)
    ty = max(125.0, min(ys) - pad_y)
    by = min(875.0, max(ys) + pad_y)
    mx = (lx + rx) * 0.5

    ring_coords = [
        ("J1", "North-West Junction", lx, ty),
        ("J2", "North-Mid Junction", mx, ty),
        ("J3", "North-East Junction", rx, ty),
        ("J4", "South-East Junction", rx, by),
        ("J5", "Gate Valve Node", mx, by),
        ("J6", "South-West Junction", lx, by),
    ]
    for nid, lbl, nx, ny in ring_coords:
        ntype = "valve" if nid == "J5" else "junction"
        nodes.append(NetworkNode(id=nid, label=lbl, type=ntype, x=round(nx, 1), y=round(ny, 1), elevation=1.0, baseDemand=3.2))

    # Add building block nodes
    block_ids: List[str] = []
    for i, (bx, by_pt) in enumerate(block_centers):
        bid = f"B{i + 1}"
        letter = chr(ord("A") + i)
        block_ids.append(bid)
        nodes.append(
            NetworkNode(
                id=bid,
                label=f"Block {letter}",
                type="building",
                x=round(bx, 1),
                y=round(by_pt, 1),
                elevation=0.5,
                baseDemand=round(12.0 + (i % 3) * 2.5, 1),
                flats=24 + (i % 3) * 8,
            )
        )

    nodes_map = {n.id: n for n in nodes}
    pipes: List[NetworkPipe] = []
    p_counter = 1

    def add_pipe(u: str, v: str, diam: float, is_main: bool, label: str = ""):
        nonlocal p_counter
        pid = f"P{p_counter}"
        p_counter += 1
        nu, nv = nodes_map[u], nodes_map[v]
        pipes.append(
            NetworkPipe(
                id=pid,
                label=label or f"P-{p_counter - 1} ({nu.label.split()[0]}–{nv.label.split()[0]})",
                fromNode=u,
                toNode=v,
                length=_pixel_to_meters(nu, nv, width_m, height_m),
                diameter=diam,
                roughness=130.0 if is_main else 120.0,
                material="DI" if is_main else "HDPE",
                ageYears=float(6 + (p_counter % 14)),
                isMain=is_main,
            )
        )

    # Supply main from OHT into ring
    add_pipe("OHT", "J1", 75.0, True, "Main Riser OHT–NW")
    # Looped ring main
    ring_edges = [("J1", "J2"), ("J2", "J3"), ("J3", "J4"), ("J4", "J5"), ("J5", "J6"), ("J6", "J1")]
    for u, v in ring_edges:
        add_pipe(u, v, 50.0, True, f"Ring {u}–{v}")

    # Connect each building block to its 2 nearest junctions/blocks to create realistic loops
    existing_edges = {(p.fromNode, p.toNode) for p in pipes} | {(p.toNode, p.fromNode) for p in pipes}
    ring_ids = [r[0] for r in ring_coords]
    for bid in block_ids:
        bn = nodes_map[bid]
        nearest_ring = sorted(ring_ids, key=lambda rid: _dist_norm((bn.x, bn.y), (nodes_map[rid].x, nodes_map[rid].y)))
        for rid in nearest_ring[:2]:
            if (bid, rid) not in existing_edges:
                add_pipe(rid, bid, 38.0, False, f"Branch {rid}–{bid}")
                existing_edges.add((bid, rid))
                existing_edges.add((rid, bid))

    # Add a central cross-connector between first two adjacent blocks if present for extra loop realism
    if len(block_ids) >= 2 and (block_ids[0], block_ids[1]) not in existing_edges:
        add_pipe(block_ids[0], block_ids[1], 36.0, False, f"Cross {block_ids[0]}–{block_ids[1]}")

    # Place strategic sensors: 2 flow meters + distributed pressure loggers
    sensors: List[NetworkSensor] = [
        NetworkSensor(id="FM-1", label="Main Meter FM-1 (OHT)", type="flow", targetId="P1", noiseStd=0.70),
        NetworkSensor(id="FM-2", label="East Ring FM-2", type="flow", targetId="P3", noiseStd=0.60),
        NetworkSensor(id="PR-1", label="PR-1 (NW Corner)", type="pressure", targetId="J1", noiseStd=0.08),
        NetworkSensor(id="PR-2", label="PR-2 (NE Corner)", type="pressure", targetId="J3", noiseStd=0.08),
        NetworkSensor(id="PR-3", label="PR-3 (SE Corner)", type="pressure", targetId="J4", noiseStd=0.08),
        NetworkSensor(id="PR-4", label="PR-4 (Gate Valve)", type="pressure", targetId="J5", noiseStd=0.08),
        NetworkSensor(id="PR-5", label="PR-5 (Block A)", type="pressure", targetId=block_ids[0], noiseStd=0.09),
    ]
    if len(block_ids) >= 4:
        sensors.append(
            NetworkSensor(id="PR-6", label=f"PR-6 (Block {chr(ord('A') + len(block_ids) - 1)})", type="pressure", targetId=block_ids[-1], noiseStd=0.16)
        )

    return SocietyNetwork(
        id="uploaded-society",
        name=name,
        description=(
            f"Auto-built from uploaded society layout ({len(detected_blocks)} blocks detected, "
            f"{road_lines} linear road/wall edges). Drag nodes or click 'Edit Network' to refine."
        ),
        widthMeters=width_m,
        heightMeters=height_m,
        nodes=nodes,
        pipes=pipes,
        sensors=sensors,
        dataMode="simulated",
        detectionMeta={
            "mode": mode,
            "detectedBlocks": len(detected_blocks),
            "detectedRoadLines": road_lines,
            "imageWidth": int(img.shape[1]),
            "imageHeight": int(img.shape[0]),
        },
    )
