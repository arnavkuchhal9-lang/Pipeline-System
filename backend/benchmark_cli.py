from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from scenario_generator import build_greenwood_residency, run_benchmark


def main():
    net = build_greenwood_residency()
    print(f"Running LeakLens benchmark on {net.name} ({len(net.nodes)} nodes, {len(net.pipes)} pipes, {len(net.sensors)} sensors)...")
    report = run_benchmark(net, trials=10, hour=8.0, seed=42)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
