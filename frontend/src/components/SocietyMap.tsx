import React, { useMemo, useRef, useState } from 'react';
import {
  CandidatePipe,
  EditorTool,
  LocalizationResult,
  NetworkNode,
  NetworkPipe,
  RevealedLeak,
  SimulationResult,
  SocietyNetwork,
} from '../types';
import {
  Crosshair,
  Droplets,
  Gauge,
  GitBranch,
  Home,
  MousePointer2,
  PlusCircle,
  SlidersHorizontal,
  Trash2,
  Waves,
} from 'lucide-react';

interface SocietyMapProps {
  network: SocietyNetwork;
  simulation: SimulationResult | null;
  localization: LocalizationResult | null;
  revealedLeak: RevealedLeak | null;
  selectedPipeId: string | null;
  editorTool: EditorTool;
  mapOpacity: number;
  editMode: boolean;
  onSelectTool: (tool: EditorTool) => void;
  onMapOpacityChange: (val: number) => void;
  onSelectPipe: (pipeId: string | null) => void;
  onMoveNode: (nodeId: string, x: number, y: number) => void;
  onAddNode: (x: number, y: number, type: NetworkNode['type']) => void;
  onAddPipe: (fromId: string, toId: string) => void;
  onToggleSensor: (sensorId: string) => void;
  onAddSensorOnNode: (nodeId: string) => void;
  onAddSensorOnPipe: (pipeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeletePipe: (pipeId: string) => void;
  onTriggerImageUpload: () => void;
}

const VIEW_W = 1000;
const VIEW_H = 1000;

function probabilityColor(probPct: number, isTop: boolean): string {
  if (isTop && probPct >= 20) return '#f43f5e'; // rose-500
  if (probPct >= 35) return '#fb7185';
  if (probPct >= 18) return '#f97316'; // orange-500
  if (probPct >= 8) return '#f59e0b'; // amber-500
  return '#22d3ee'; // cyan-400
}

function pressureColor(p: number): string {
  if (p < 8) return '#f43f5e';
  if (p < 13) return '#f59e0b';
  if (p < 18) return '#38bdf8';
  return '#10b981';
}

export const SocietyMap: React.FC<SocietyMapProps> = ({
  network,
  simulation,
  localization,
  revealedLeak,
  selectedPipeId,
  editorTool,
  mapOpacity,
  editMode,
  onSelectTool,
  onMapOpacityChange,
  onSelectPipe,
  onMoveNode,
  onAddNode,
  onAddPipe,
  onToggleSensor,
  onAddSensorOnNode,
  onAddSensorOnPipe,
  onDeleteNode,
  onDeletePipe,
  onTriggerImageUpload,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [pipeStartNodeId, setPipeStartNodeId] = useState<string | null>(null);
  const [hoverPipeId, setHoverPipeId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const nodesMap = useMemo(() => new Map(network.nodes.map((n) => [n.id, n])), [network.nodes]);
  const candidateMap = useMemo(() => {
    const map = new Map<string, CandidatePipe>();
    localization?.candidates.forEach((c) => map.set(c.pipeId, c));
    return map;
  }, [localization]);

  const anomalyBySensor = useMemo(() => {
    const map = new Map<string, { flagged: boolean; z: number; obs: number; exp: number; unit: string }>();
    localization?.sensorAnomalies.forEach((sa) =>
      map.set(sa.sensorId, { flagged: sa.flagged, z: sa.zScore, obs: sa.observed, exp: sa.expected, unit: sa.unit })
    );
    return map;
  }, [localization]);

  const toSvgCoords = (clientX: number, clientY: number): [number, number] => {
    const svg = svgRef.current;
    if (!svg) return [500, 500];
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * VIEW_W;
    const y = ((clientY - rect.top) / rect.height) * VIEW_H;
    return [Math.max(30, Math.min(970, Math.round(x))), Math.max(30, Math.min(970, Math.round(y)))];
  };

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!editMode) return;
    if ((e.target as Element).getAttribute('data-role') !== 'canvas-bg') return;
    const [x, y] = toSvgCoords(e.clientX, e.clientY);
    if (editorTool === 'add-building') onAddNode(x, y, 'building');
    else if (editorTool === 'add-junction') onAddNode(x, y, 'junction');
    else if (editorTool === 'add-tank') onAddNode(x, y, 'tank');
    else if (editorTool === 'add-valve') onAddNode(x, y, 'valve');
    else if (editorTool === 'add-pipe') setPipeStartNodeId(null);
    else onSelectPipe(null);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingNodeId) return;
    const [x, y] = toSvgCoords(e.clientX, e.clientY);
    onMoveNode(draggingNodeId, x, y);
  };

  const handleNodeClick = (e: React.MouseEvent, node: NetworkNode) => {
    e.stopPropagation();
    if (!editMode) {
      // Find first pressure sensor on node and toggle it
      const s = network.sensors.find((sn) => sn.type === 'pressure' && sn.targetId === node.id);
      if (s) onToggleSensor(s.id);
      return;
    }
    if (editorTool === 'delete') {
      onDeleteNode(node.id);
    } else if (editorTool === 'add-pipe') {
      if (!pipeStartNodeId) {
        setPipeStartNodeId(node.id);
      } else if (pipeStartNodeId !== node.id) {
        onAddPipe(pipeStartNodeId, node.id);
        setPipeStartNodeId(null);
      }
    } else if (editorTool === 'add-pressure-sensor') {
      onAddSensorOnNode(node.id);
    }
  };

  const handlePipeClick = (e: React.MouseEvent, pipe: NetworkPipe) => {
    e.stopPropagation();
    if (editMode && editorTool === 'delete') {
      onDeletePipe(pipe.id);
    } else if (editMode && editorTool === 'add-flow-sensor') {
      onAddSensorOnPipe(pipe.id);
    } else {
      onSelectPipe(pipe.id === selectedPipeId ? null : pipe.id);
    }
  };

  const topCandidate = localization?.anomalyDetected ? localization.candidates[0] : null;
  const revealedPipe = revealedLeak ? network.pipes.find((p) => p.id === revealedLeak.pipeId) : null;

  const toolButtons: { id: EditorTool; label: string; icon: React.ReactNode }[] = [
    { id: 'select', label: 'Drag / Select', icon: <MousePointer2 className="w-3.5 h-3.5" /> },
    { id: 'add-building', label: 'Block', icon: <Home className="w-3.5 h-3.5" /> },
    { id: 'add-junction', label: 'Junction', icon: <PlusCircle className="w-3.5 h-3.5" /> },
    { id: 'add-tank', label: 'Tank', icon: <Waves className="w-3.5 h-3.5" /> },
    { id: 'add-valve', label: 'Valve', icon: <SlidersHorizontal className="w-3.5 h-3.5" /> },
    { id: 'add-pipe', label: 'Pipe', icon: <GitBranch className="w-3.5 h-3.5" /> },
    { id: 'add-pressure-sensor', label: 'P-Sensor', icon: <Gauge className="w-3.5 h-3.5" /> },
    { id: 'add-flow-sensor', label: 'F-Sensor', icon: <Droplets className="w-3.5 h-3.5" /> },
    { id: 'delete', label: 'Delete', icon: <Trash2 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div
      className={`relative w-full h-[540px] lg:h-[600px] rounded-2xl overflow-hidden border transition-colors ${
        dragActive ? 'border-cyan-400 bg-cyan-950/30' : 'border-slate-700/70 bg-[#060c17]'
      }`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        onTriggerImageUpload();
      }}
    >
      {/* Blueprint grid background */}
      <div className="absolute inset-0 blueprint-grid opacity-80 pointer-events-none" />

      {/* Top floating editor bar when Edit Network is ON */}
      {editMode && (
        <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center gap-1.5 bg-slate-950/90 backdrop-blur-md border border-cyan-500/40 rounded-xl p-1.5 shadow-xl">
          {toolButtons.map((tb) => {
            const active = editorTool === tb.id;
            return (
              <button
                key={tb.id}
                onClick={() => {
                  onSelectTool(tb.id);
                  setPipeStartNodeId(null);
                }}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition ${
                  active
                    ? tb.id === 'delete'
                      ? 'bg-rose-500/25 text-rose-200 border border-rose-400/50'
                      : 'bg-cyan-500/25 text-cyan-100 border border-cyan-400/50'
                    : 'text-slate-300 hover:bg-slate-800/80 border border-transparent'
                }`}
              >
                {tb.icon}
                <span className="hidden sm:inline">{tb.label}</span>
              </button>
            );
          })}
          {editorTool === 'add-pipe' && pipeStartNodeId && (
            <span className="ml-auto text-[11px] text-amber-300 font-mono px-2">
              Click destination node from {pipeStartNodeId}
            </span>
          )}
        </div>
      )}

      {/* Map opacity slider if user uploaded a society background image */}
      {network.backgroundImage && (
        <div className="absolute bottom-3 left-3 z-20 flex items-center gap-2 bg-slate-950/85 backdrop-blur-md border border-slate-700/80 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-300">
          <span className="text-slate-400">Society Map</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            value={mapOpacity}
            onChange={(e) => onMapOpacityChange(parseFloat(e.target.value))}
            className="w-20 accent-cyan-400"
          />
          <span className="font-mono text-cyan-300 w-8 text-right">{Math.round(mapOpacity * 100)}%</span>
        </div>
      )}

      {/* Legend */}
      <div className="absolute bottom-3 right-3 z-20 hidden sm:flex items-center gap-3 bg-slate-950/85 backdrop-blur-md border border-slate-700/80 rounded-lg px-3 py-1.5 text-[11px] text-slate-300">
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-cyan-400 inline-block" /> Normal
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-amber-400 inline-block" /> Watch
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-orange-500 inline-block" /> High Risk
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-1 rounded-full bg-rose-500 inline-block" /> Top Suspect
        </span>
        {revealedLeak && (
          <span className="flex items-center gap-1.5 text-emerald-300">
            <Crosshair className="w-3.5 h-3.5" /> True Leak
          </span>
        )}
      </div>

      {/* Main interactive SVG */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="xMidYMid meet"
        className={`w-full h-full select-none ${
          editMode && editorTool.startsWith('add-') ? 'cursor-crosshair' : 'cursor-default'
        }`}
        onClick={handleSvgClick}
        onPointerMove={handlePointerMove}
        onPointerUp={() => setDraggingNodeId(null)}
        onPointerLeave={() => setDraggingNodeId(null)}
      >
        <defs>
          <filter id="glowRed" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="glowCyan" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Uploaded society map background image */}
        {network.backgroundImage && (
          <image
            href={network.backgroundImage}
            x={0}
            y={0}
            width={VIEW_W}
            height={VIEW_H}
            preserveAspectRatio="xMidYMid meet"
            opacity={mapOpacity}
          />
        )}

        {/* Transparent backdrop capturing canvas clicks */}
        <rect
          data-role="canvas-bg"
          x={0}
          y={0}
          width={VIEW_W}
          height={VIEW_H}
          fill="transparent"
        />

        {/* Subtle society boundary badge */}
        <g transform="translate(18, 16)" className="pointer-events-none">
          <rect x={0} y={0} width={118} height={24} rx={7} fill="#020617" fillOpacity={0.78} stroke="#334155" strokeWidth={1} />
          <text x={59} y={16} textAnchor="middle" fill="#94a3b8" fontSize="12" fontFamily="monospace">
            {network.widthMeters}m × {network.heightMeters}m
          </text>
        </g>

        {/* Pipes */}
        {network.pipes.map((pipe) => {
          const nu = nodesMap.get(pipe.fromNode);
          const nv = nodesMap.get(pipe.toNode);
          if (!nu || !nv) return null;

          const cand = localization?.anomalyDetected ? candidateMap.get(pipe.id) : undefined;
          const prob = cand?.probability ?? 0;
          const isTop = cand?.rank === 1 && !!localization?.anomalyDetected;
          const isSelected = pipe.id === selectedPipeId;
          const isHovered = pipe.id === hoverPipeId;
          const flow = simulation?.pipeFlows[pipe.id] ?? 0;
          const reversed = flow < 0;

          const strokeColor =
            pipe.status === 'closed'
              ? '#475569'
              : localization?.anomalyDetected && prob >= 5
              ? probabilityColor(prob, isTop)
              : pipe.isMain
              ? '#22d3ee'
              : '#38bdf8';

          const baseWidth = pipe.isMain ? 7 : 5;
          const strokeWidth = isTop ? baseWidth + 4 : isSelected || isHovered ? baseWidth + 2.5 : baseWidth;

          // Position for midpoint label / flow meter
          const midX = (nu.x + nv.x) / 2;
          const midY = (nu.y + nv.y) / 2;
          const flowSensors = network.sensors.filter((s) => s.type === 'flow' && s.targetId === pipe.id);

          return (
            <g
              key={pipe.id}
              onClick={(e) => handlePipeClick(e, pipe)}
              onMouseEnter={() => setHoverPipeId(pipe.id)}
              onMouseLeave={() => setHoverPipeId(null)}
              className="cursor-pointer"
            >
              {/* Wide invisible hit target */}
              <line x1={nu.x} y1={nu.y} x2={nv.x} y2={nv.y} stroke="transparent" strokeWidth={24} />

              {/* Outer glow for high-suspicion or selected pipe */}
              {(isTop || prob >= 18 || isSelected) && (
                <line
                  x1={nu.x}
                  y1={nu.y}
                  x2={nv.x}
                  y2={nv.y}
                  stroke={isTop ? '#f43f5e' : isSelected ? '#67e8f9' : '#f97316'}
                  strokeWidth={strokeWidth + 9}
                  strokeOpacity={isTop ? 0.35 : 0.22}
                  strokeLinecap="round"
                />
              )}

              {/* Pipe body */}
              <line
                x1={nu.x}
                y1={nu.y}
                x2={nv.x}
                y2={nv.y}
                stroke={strokeColor}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeDasharray={pipe.status === 'closed' ? '8 8' : undefined}
                opacity={localization?.anomalyDetected && prob < 4 && !isSelected ? 0.52 : 0.92}
              />

              {/* Animated flow direction particles */}
              {pipe.status !== 'closed' && Math.abs(flow) > 0.4 && (
                <line
                  x1={reversed ? nv.x : nu.x}
                  y1={reversed ? nv.y : nu.y}
                  x2={reversed ? nu.x : nv.x}
                  y2={reversed ? nu.y : nv.y}
                  stroke="#e0f2fe"
                  strokeWidth={2}
                  strokeDasharray="6 22"
                  strokeLinecap="round"
                  opacity={0.75}
                  className={Math.abs(flow) > 18 ? 'pipe-flow-fast' : 'pipe-flow-anim'}
                />
              )}

              {/* Confidence badge on high-ranked candidate pipes */}
              {localization?.anomalyDetected && cand && cand.rank <= 4 && cand.probability >= 6 && (
                <g transform={`translate(${midX}, ${midY})`}>
                  <rect
                    x={-30}
                    y={-13}
                    width={60}
                    height={24}
                    rx={12}
                    fill={isTop ? '#be123c' : '#0f172a'}
                    stroke={strokeColor}
                    strokeWidth={1.8}
                  />
                  <text
                    y={3.5}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="12.5"
                    fontWeight="700"
                    fontFamily="monospace"
                  >
                    #{cand.rank} {cand.probability.toFixed(0)}%
                  </text>
                </g>
              )}

              {/* Flow sensor icon badge on pipe */}
              {flowSensors.map((fs, idx) => {
                const sa = anomalyBySensor.get(fs.id);
                const offY = localization?.anomalyDetected && cand && cand.rank <= 4 ? 22 + idx * 18 : idx * 18;
                return (
                  <g
                    key={fs.id}
                    transform={`translate(${midX}, ${midY + offY})`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSensor(fs.id);
                    }}
                  >
                    <rect
                      x={-26}
                      y={-11}
                      width={52}
                      height={21}
                      rx={6}
                      fill={!fs.active ? '#1e293b' : sa?.flagged ? '#7f1d1d' : '#082f49'}
                      stroke={!fs.active ? '#475569' : sa?.flagged ? '#f43f5e' : '#38bdf8'}
                      strokeWidth={1.5}
                      strokeDasharray={!fs.active ? '3 2' : undefined}
                    />
                    <text
                      y={3.5}
                      textAnchor="middle"
                      fill={!fs.active ? '#94a3b8' : sa?.flagged ? '#fecdd3' : '#e0f2fe'}
                      fontSize="11"
                      fontWeight="600"
                      fontFamily="monospace"
                    >
                      {fs.id}
                    </text>
                  </g>
                );
              })}

              {/* Hover tooltip for pipe */}
              {isHovered && (
                <g transform={`translate(${midX}, ${midY - 30})`} className="pointer-events-none">
                  <rect x={-72} y={-22} width={144} height={24} rx={6} fill="#020617" stroke="#334155" strokeWidth={1.2} />
                  <text y={-6} textAnchor="middle" fill="#e2e8f0" fontSize="11" fontFamily="monospace">
                    {pipe.label} · {pipe.diameter}mm · {Math.abs(flow).toFixed(1)} L/m
                  </text>
                </g>
              )}
            </g>
          );
        })}

        {/* Animated suspected leak marker on Top-1 candidate pipe */}
        {topCandidate && (() => {
          const nu = nodesMap.get(topCandidate.fromNode);
          const nv = nodesMap.get(topCandidate.toNode);
          if (!nu || !nv) return null;
          const lx = nu.x + (nv.x - nu.x) * topCandidate.estimatedPosition;
          const ly = nu.y + (nv.y - nu.y) * topCandidate.estimatedPosition;
          return (
            <g transform={`translate(${lx}, ${ly})`} className="pointer-events-none">
              <circle r={24} fill="#f43f5e" opacity={0.28} className="leak-pulse" />
              <circle r={11} fill="#f43f5e" stroke="#fff1f2" strokeWidth={2.5} filter="url(#glowRed)" />
              <text y={4} textAnchor="middle" fill="#ffffff" fontSize="11" fontWeight="800">
                !
              </text>
            </g>
          );
        })()}

        {/* True revealed leak marker during 30s Demo verification */}
        {revealedLeak && revealedPipe && (() => {
          const nu = nodesMap.get(revealedPipe.fromNode);
          const nv = nodesMap.get(revealedPipe.toNode);
          if (!nu || !nv) return null;
          const rx = nu.x + (nv.x - nu.x) * revealedLeak.position;
          const ry = nu.y + (nv.y - nu.y) * revealedLeak.position;
          return (
            <g transform={`translate(${rx}, ${ry})`} className="pointer-events-none">
              <circle r={22} fill="none" stroke="#10b981" strokeWidth={3} strokeDasharray="6 4" />
              <line x1={-28} y1={0} x2={28} y2={0} stroke="#10b981" strokeWidth={2} />
              <line x1={0} y1={-28} x2={0} y2={28} stroke="#10b981" strokeWidth={2} />
              <rect x={-48} y={-50} width={96} height={22} rx={6} fill="#064e3b" stroke="#34d399" strokeWidth={1.5} />
              <text y={-35} textAnchor="middle" fill="#ecfdf5" fontSize="11" fontWeight="700" fontFamily="monospace">
                TRUE LEAK
              </text>
            </g>
          );
        })()}

        {/* Nodes */}
        {network.nodes.map((node) => {
          const pressure = simulation?.nodePressures[node.id] ?? 0;
          const isSource = node.type === 'tank' || node.type === 'reservoir' || node.type === 'sump';
          const isBuilding = node.type === 'building';
          const isValve = node.type === 'valve';
          const nodeSensors = network.sensors.filter((s) => s.type === 'pressure' && s.targetId === node.id);
          const hasFlagged = nodeSensors.some((s) => anomalyBySensor.get(s.id)?.flagged);
          const hasInactive = nodeSensors.length > 0 && nodeSensors.every((s) => !s.active);
          const isPipeOrigin = pipeStartNodeId === node.id;

          return (
            <g
              key={node.id}
              transform={`translate(${node.x}, ${node.y})`}
              onClick={(e) => handleNodeClick(e, node)}
              onPointerDown={(e) => {
                if (editMode && editorTool === 'select') {
                  e.stopPropagation();
                  setDraggingNodeId(node.id);
                }
              }}
              className={editMode && editorTool === 'select' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
            >
              {/* Sensor anomaly ring */}
              {hasFlagged && (
                <circle r={isBuilding ? 34 : 25} fill="none" stroke="#f43f5e" strokeWidth={2.5} className="leak-pulse" />
              )}
              {isPipeOrigin && (
                <circle r={30} fill="none" stroke="#fbbf24" strokeWidth={2.5} strokeDasharray="5 3" />
              )}

              {isSource ? (
                <>
                  <rect
                    x={-22}
                    y={-22}
                    width={44}
                    height={44}
                    rx={10}
                    fill="#0e7490"
                    stroke="#67e8f9"
                    strokeWidth={2.5}
                    filter="url(#glowCyan)"
                  />
                  <text y={5} textAnchor="middle" fill="#ecfeff" fontSize="13" fontWeight="800" fontFamily="monospace">
                    {node.type === 'sump' ? 'SMP' : 'OHT'}
                  </text>
                </>
              ) : isBuilding ? (
                <>
                  <rect
                    x={-24}
                    y={-20}
                    width={48}
                    height={40}
                    rx={8}
                    fill="#1e293b"
                    stroke={hasFlagged ? '#f43f5e' : '#38bdf8'}
                    strokeWidth={2.2}
                  />
                  <text y={1} textAnchor="middle" fill="#f1f5f9" fontSize="12" fontWeight="700">
                    {node.id}
                  </text>
                  <text y={14} textAnchor="middle" fill="#94a3b8" fontSize="9.5" fontFamily="monospace">
                    {node.flats ? `${node.flats}u` : `${node.baseDemand.toFixed(0)}L`}
                  </text>
                </>
              ) : isValve ? (
                <polygon
                  points="0,-16 16,0 0,16 -16,0"
                  fill="#0f172a"
                  stroke={hasFlagged ? '#f43f5e' : '#fbbf24'}
                  strokeWidth={2.4}
                />
              ) : (
                <circle
                  r={12}
                  fill="#0f172a"
                  stroke={hasFlagged ? '#f43f5e' : pressureColor(pressure)}
                  strokeWidth={3}
                />
              )}

              {/* Label */}
              <text
                y={isSource ? 38 : isBuilding ? 36 : 30}
                textAnchor="middle"
                fill="#e2e8f0"
                fontSize="12"
                fontWeight="600"
                style={{ textShadow: '0 2px 6px rgba(0,0,0,0.95)' }}
              >
                {node.label}
              </text>

              {/* Pressure sensor tag */}
              {nodeSensors.map((ns) => {
                const sa = anomalyBySensor.get(ns.id);
                return (
                  <g
                    key={ns.id}
                    transform="translate(0, -34)"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleSensor(ns.id);
                    }}
                  >
                    <rect
                      x={-28}
                      y={-11}
                      width={56}
                      height={19}
                      rx={9.5}
                      fill={hasInactive ? '#1e293b' : sa?.flagged ? '#881337' : '#064e3b'}
                      stroke={hasInactive ? '#64748b' : sa?.flagged ? '#fb7185' : '#34d399'}
                      strokeWidth={1.3}
                    />
                    <text
                      y={2.5}
                      textAnchor="middle"
                      fill={hasInactive ? '#94a3b8' : '#f8fafc'}
                      fontSize="10.5"
                      fontWeight="700"
                      fontFamily="monospace"
                    >
                      {ns.id} {sa ? `${sa.obs.toFixed(1)}m` : ''}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>

      {/* Drag-and-drop overlay hint */}
      {dragActive && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm pointer-events-none">
          <div className="px-6 py-4 rounded-2xl border-2 border-dashed border-cyan-400 text-cyan-100 text-sm font-semibold">
            Drop your society map / blueprint to auto-build pipeline network
          </div>
        </div>
      )}
    </div>
  );
};
