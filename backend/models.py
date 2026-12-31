from __future__ import annotations

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


NodeType = Literal["tank", "reservoir", "sump", "junction", "building", "valve"]
PipeStatus = Literal["open", "closed", "throttled"]
SensorType = Literal["pressure", "flow"]
DataMode = Literal["simulated", "uploaded", "real"]


class NetworkNode(BaseModel):
    id: str
    label: str
    type: NodeType = "junction"
    x: float = Field(..., description="Normalized map X coordinate (0-1000)")
    y: float = Field(..., description="Normalized map Y coordinate (0-1000)")
    elevation: float = Field(0.0, description="Elevation in meters")
    head: Optional[float] = Field(None, description="Fixed water surface head above elevation (m) for tank/reservoir/sump")
    baseDemand: float = Field(0.0, description="Base water demand in L/min")
    flats: int = Field(0, description="Optional apartment/unit count for society blocks")


class NetworkPipe(BaseModel):
    id: str
    label: str
    fromNode: str
    toNode: str
    length: float = Field(40.0, gt=0.1, description="Pipe length in meters")
    diameter: float = Field(100.0, gt=5.0, description="Internal diameter in mm")
    roughness: float = Field(120.0, gt=20.0, description="Hazen-Williams C factor")
    material: str = "HDPE"
    ageYears: float = 8.0
    status: PipeStatus = "open"
    minorLoss: float = 0.0
    isMain: bool = False


class NetworkSensor(BaseModel):
    id: str
    label: str
    type: SensorType
    targetId: str = Field(..., description="Node ID for pressure sensor, Pipe ID for flow sensor")
    noiseStd: float = Field(0.18, ge=0.0, description="Measurement std dev (m head for pressure, L/min for flow)")
    active: bool = True


class SocietyNetwork(BaseModel):
    id: str
    name: str
    description: str = ""
    widthMeters: float = 160.0
    heightMeters: float = 110.0
    nodes: List[NetworkNode]
    pipes: List[NetworkPipe]
    sensors: List[NetworkSensor]
    backgroundImage: Optional[str] = None
    dataMode: DataMode = "simulated"
    detectionMeta: Optional[Dict] = None


class LeakSpec(BaseModel):
    pipeId: str
    position: float = Field(0.5, ge=0.05, le=0.95)
    emitterCoeff: float = Field(3.5, ge=0.0, description="L/min per sqrt(m head)")


class SensorReading(BaseModel):
    sensorId: str
    value: float
    timestamp: Optional[str] = None


class SimulationResult(BaseModel):
    converged: bool
    iterations: int
    maxResidual: float
    hour: float
    demandMultiplier: float
    nodeHeads: Dict[str, float]
    nodePressures: Dict[str, float]
    pipeFlows: Dict[str, float]
    pipeVelocities: Dict[str, float]
    pipeHeadLosses: Dict[str, float]
    sensorValues: Dict[str, float]
    totalSupply: float
    totalDemand: float
    leakFlow: float = 0.0
    leakPressure: float = 0.0


class SensorAnomaly(BaseModel):
    sensorId: str
    label: str
    type: SensorType
    targetId: str
    observed: float
    expected: float
    simulated: float
    residual: float
    zScore: float
    unit: str
    flagged: bool


class CandidatePipe(BaseModel):
    rank: int
    pipeId: str
    label: str
    fromNode: str
    toNode: str
    probability: float
    estimatedLeakFlow: float
    estimatedLeakDayLiters: float
    estimatedPosition: float
    bestEmitterCoeff: float
    fitRmse: float
    logLikelihood: float
    evidence: List[str]
    inspectionAction: str


class LocalizationResult(BaseModel):
    anomalyDetected: bool
    anomalyScore: float
    flowImbalanceLpm: float
    estimatedDailyLossLiters: float
    estimatedDailyCostInr: float
    entropyBits: float
    identifiabilityScore: float
    credibleSet95Count: int
    sensorAnomalies: List[SensorAnomaly]
    candidates: List[CandidatePipe]
    confounderWarnings: List[str]
    summary: str
    dataMode: DataMode
    hour: float
    demandMultiplier: float
    activeSensorCount: int
    testedPipeCount: int
    runtimeMs: float
