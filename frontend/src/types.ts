export type NodeType = 'tank' | 'reservoir' | 'sump' | 'junction' | 'building' | 'valve';
export type PipeStatus = 'open' | 'closed' | 'throttled';
export type SensorType = 'pressure' | 'flow';
export type DataMode = 'simulated' | 'uploaded' | 'real';

export interface NetworkNode {
  id: string;
  label: string;
  type: NodeType;
  x: number; // 0..1000
  y: number; // 0..1000
  elevation: number; // m
  head?: number | null; // fixed water head above elevation for tank/reservoir/sump
  baseDemand: number; // L/min
  flats?: number;
}

export interface NetworkPipe {
  id: string;
  label: string;
  fromNode: string;
  toNode: string;
  length: number; // m
  diameter: number; // mm
  roughness: number; // Hazen-Williams C
  material: string;
  ageYears: number;
  status: PipeStatus;
  minorLoss?: number;
  isMain?: boolean;
}

export interface NetworkSensor {
  id: string;
  label: string;
  type: SensorType;
  targetId: string; // node id (pressure) or pipe id (flow)
  noiseStd: number;
  active: boolean;
}

export interface DetectionMeta {
  mode: string;
  detectedBlocks: number;
  detectedRoadLines: number;
  imageWidth?: number;
  imageHeight?: number;
}

export interface SocietyNetwork {
  id: string;
  name: string;
  description: string;
  widthMeters: number;
  heightMeters: number;
  nodes: NetworkNode[];
  pipes: NetworkPipe[];
  sensors: NetworkSensor[];
  backgroundImage?: string | null;
  dataMode: DataMode;
  detectionMeta?: DetectionMeta | null;
}

export interface LeakSpec {
  pipeId: string;
  position: number; // 0.05..0.95
  emitterCoeff: number; // L/min / sqrt(m)
}

export interface RevealedLeak {
  pipeId: string;
  pipeLabel: string;
  position: number;
  emitterCoeff: number;
  trueLeakFlow: number;
  hour: number;
}

export interface SimulationResult {
  converged: boolean;
  iterations: number;
  maxResidual: number;
  hour: number;
  demandMultiplier: number;
  nodeHeads: Record<string, number>;
  nodePressures: Record<string, number>;
  pipeFlows: Record<string, number>;
  pipeVelocities: Record<string, number>;
  pipeHeadLosses: Record<string, number>;
  sensorValues: Record<string, number>;
  totalSupply: number;
  totalDemand: number;
  leakFlow: number;
  leakPressure: number;
}

export interface SensorAnomaly {
  sensorId: string;
  label: string;
  type: SensorType;
  targetId: string;
  observed: number;
  expected: number;
  simulated: number;
  residual: number;
  zScore: number;
  unit: string;
  flagged: boolean;
}

export interface CandidatePipe {
  rank: number;
  pipeId: string;
  label: string;
  fromNode: string;
  toNode: string;
  probability: number; // 0..100
  estimatedLeakFlow: number; // L/min
  estimatedLeakDayLiters: number;
  estimatedPosition: number; // 0..1
  bestEmitterCoeff: number;
  fitRmse: number;
  logLikelihood: number;
  evidence: string[];
  inspectionAction: string;
}

export interface LocalizationResult {
  anomalyDetected: boolean;
  anomalyScore: number;
  flowImbalanceLpm: number;
  estimatedDailyLossLiters: number;
  estimatedDailyCostInr: number;
  entropyBits: number;
  identifiabilityScore: number;
  credibleSet95Count: number;
  sensorAnomalies: SensorAnomaly[];
  candidates: CandidatePipe[];
  confounderWarnings: string[];
  summary: string;
  dataMode: DataMode;
  hour: number;
  demandMultiplier: number;
  activeSensorCount: number;
  testedPipeCount: number;
  runtimeMs: number;
}

export interface BenchmarkRegime {
  regime: string;
  sensorCount: number;
  noiseScale: number;
  trials: number;
  top1Pct: number;
  top3Pct: number;
  top5Pct: number;
  meanRank: number;
  falseAlarmPct: number;
}

export interface BenchmarkReport {
  networkId: string;
  networkName: string;
  pipeCount: number;
  regimes: BenchmarkRegime[];
}

export interface MLScoreResult {
  model: string;
  trainingScenarios?: number;
  rankings: { pipeId: string; label: string; mlProbability: number }[];
  runtimeMs: number;
}

export type EditorTool =
  | 'select'
  | 'add-building'
  | 'add-junction'
  | 'add-tank'
  | 'add-valve'
  | 'add-pipe'
  | 'add-pressure-sensor'
  | 'add-flow-sensor'
  | 'delete';
