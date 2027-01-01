from __future__ import annotations

import json
import os
import secrets
from typing import Dict
import numpy as np

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from hydraulics import parse_epanet_inp, solve_hydraulics
from localization import localize_leak, score_with_ml_ensemble
from models import LeakSpec, SocietyNetwork
from scenario_generator import generate_noisy_readings, get_builtin_societies, run_benchmark
from vision_map import analyze_society_map

# In-memory store keeping hidden demo leak locations strictly separate from localization
_SECRET_LEAKS: Dict[str, dict] = {}


async def health(request: Request) -> JSONResponse:
    return JSONResponse(
        {
            "status": "ok",
            "service": "LeakLens API",
            "engine": "Hazen-Williams Newton-Raphson + Bayesian Localizer + OpenCV Map Analyzer",
        }
    )


async def list_societies(request: Request) -> JSONResponse:
    return JSONResponse([s.model_dump() for s in get_builtin_societies()])


async def analyze_map_endpoint(request: Request) -> JSONResponse:
    form = await request.form()
    file = form.get("file")
    if file is None:
        return JSONResponse({"error": "Missing 'file' upload"}, status_code=400)
    image_bytes = await file.read()
    name = str(form.get("name") or getattr(file, "filename", "Uploaded Society") or "Uploaded Society")
    name = name.rsplit(".", 1)[0].replace("_", " ").replace("-", " ").strip().title() or "Uploaded Society"
    try:
        width_m = float(form.get("widthMeters") or 160.0)
        height_m = float(form.get("heightMeters") or 110.0)
        network = analyze_society_map(image_bytes, name=name, width_m=width_m, height_m=height_m)
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    return JSONResponse(network.model_dump())


async def parse_network_endpoint(request: Request) -> JSONResponse:
    body = await request.json()
    filename = str(body.get("filename") or "uploaded")
    content = str(body.get("content") or "")
    try:
        if filename.lower().endswith(".inp") or "[JUNCTIONS]" in content.upper():
            net = parse_epanet_inp(content, name=filename.rsplit(".", 1)[0])
        else:
            raw = json.loads(content)
            net = SocietyNetwork.model_validate(raw)
        return JSONResponse(net.model_dump())
    except Exception as exc:
        return JSONResponse({"error": f"Failed to parse network file: {exc}"}, status_code=400)


async def simulate_endpoint(request: Request) -> JSONResponse:
    body = await request.json()
    network = SocietyNetwork.model_validate(body["network"])
    hour = float(body.get("hour", 8.0))
    leak = LeakSpec.model_validate(body["leak"]) if body.get("leak") else None
    sim = solve_hydraulics(network, hour=hour, leak=leak)
    return JSONResponse(sim.model_dump())


async def demo_leak_endpoint(request: Request) -> JSONResponse:
    """
    Secretly injects a leak in the simulator, stores ground truth behind an opaque token,
    and returns ONLY the noisy sensor readings so the localization engine never sees the leak.
    """
    body = await request.json()
    network = SocietyNetwork.model_validate(body["network"])
    hour = float(body.get("hour", 8.0))
    noise_scale = float(body.get("noiseScale", 1.0))
    seed = int(body.get("seed", secrets.randbelow(999999)))
    rng = np.random.default_rng(seed)

    active_pipes = [p for p in network.pipes if p.status != "closed"]
    if not active_pipes:
        return JSONResponse({"error": "No open pipes available in society network."}, status_code=400)

    requested_pipe_id = body.get("pipeId")
    if requested_pipe_id and any(p.id == requested_pipe_id for p in active_pipes):
        pipe = next(p for p in active_pipes if p.id == requested_pipe_id)
    else:
        pipe = active_pipes[int(rng.integers(0, len(active_pipes)))]

    pos = float(body.get("position", round(float(rng.uniform(0.22, 0.78)), 2)))
    emitter_coeff = float(body.get("emitterCoeff", round(float(rng.uniform(5.2, 8.8)), 2)))
    leak = LeakSpec(pipeId=pipe.id, position=pos, emitterCoeff=emitter_coeff)

    sim = solve_hydraulics(network, hour=hour, leak=leak)
    readings = generate_noisy_readings(network, leak=leak, hour=hour, noise_scale=noise_scale, seed=seed)

    token = secrets.token_hex(8)
    _SECRET_LEAKS[token] = {
        "pipeId": pipe.id,
        "pipeLabel": pipe.label,
        "position": pos,
        "emitterCoeff": emitter_coeff,
        "trueLeakFlow": round(sim.leakFlow, 2),
        "hour": hour,
    }

    return JSONResponse(
        {
            "demoToken": token,
            "hour": hour,
            "noiseScale": noise_scale,
            "readings": readings,
            "note": "Leak location is withheld from the localization API.",
        }
    )


async def reveal_leak_endpoint(request: Request) -> JSONResponse:
    body = await request.json()
    token = str(body.get("demoToken") or "")
    secret = _SECRET_LEAKS.get(token)
    if secret is None:
        return JSONResponse({"error": "Unknown or expired demo token."}, status_code=404)
    return JSONResponse(secret)


async def localize_endpoint(request: Request) -> JSONResponse:
    body = await request.json()
    network = SocietyNetwork.model_validate(body["network"])
    readings = {str(k): float(v) for k, v in body.get("readings", {}).items()}
    hour = float(body.get("hour", 8.0))
    use_age_prior = bool(body.get("useAgePrior", True))
    robust_huber = bool(body.get("robustHuber", True))
    result = localize_leak(
        network,
        observed_readings=readings,
        hour=hour,
        use_age_prior=use_age_prior,
        robust_huber=robust_huber,
    )
    return JSONResponse(result.model_dump())


async def ml_score_endpoint(request: Request) -> JSONResponse:
    body = await request.json()
    network = SocietyNetwork.model_validate(body["network"])
    readings = {str(k): float(v) for k, v in body.get("readings", {}).items()}
    hour = float(body.get("hour", 8.0))
    res = score_with_ml_ensemble(network, readings, hour=hour)
    return JSONResponse(res)


async def benchmark_endpoint(request: Request) -> JSONResponse:
    body = await request.json()
    network = SocietyNetwork.model_validate(body["network"])
    trials = int(min(30, max(5, body.get("trials", 12))))
    hour = float(body.get("hour", 8.0))
    res = run_benchmark(network, trials=trials, hour=hour)
    return JSONResponse(res)


routes = [
    Route("/api/health", health, methods=["GET"]),
    Route("/api/societies", list_societies, methods=["GET"]),
    Route("/api/analyze-map", analyze_map_endpoint, methods=["POST"]),
    Route("/api/parse-network", parse_network_endpoint, methods=["POST"]),
    Route("/api/simulate", simulate_endpoint, methods=["POST"]),
    Route("/api/demo-leak", demo_leak_endpoint, methods=["POST"]),
    Route("/api/reveal-leak", reveal_leak_endpoint, methods=["POST"]),
    Route("/api/localize", localize_endpoint, methods=["POST"]),
    Route("/api/ml-score", ml_score_endpoint, methods=["POST"]),
    Route("/api/benchmark", benchmark_endpoint, methods=["POST"]),
]

app = Starlette(
    debug=os.getenv("LEAKLENS_DEBUG", "false").lower() in ("1", "true", "yes"),
    routes=routes,
    middleware=[
        Middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_methods=["*"],
            allow_headers=["*"],
        )
    ],
)
