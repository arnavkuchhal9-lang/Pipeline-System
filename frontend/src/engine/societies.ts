import { NetworkPipe, SocietyNetwork } from '../types';

function mkPipe(
  id: string,
  label: string,
  fromNode: string,
  toNode: string,
  length: number,
  diameter: number,
  material = 'HDPE',
  ageYears = 8,
  isMain = false
): NetworkPipe {
  const roughness = material === 'HDPE' ? 135 : material === 'DI' ? 125 : 105;
  return { id, label, fromNode, toNode, length, diameter, roughness, material, ageYears, status: 'open', isMain };
}

export const GREENWOOD_RESIDENCY: SocietyNetwork = {
  id: 'greenwood-residency',
  name: 'Greenwood Residency',
  description: '4-Tower gated society (186 flats) with clubhouse, overhead tank, looped ring main & 7 SCADA sensors.',
  widthMeters: 180,
  heightMeters: 135,
  dataMode: 'simulated',
  nodes: [
    { id: 'OHT', label: 'Overhead Tank', type: 'tank', x: 120, y: 145, elevation: 6.0, head: 22.0, baseDemand: 0 },
    { id: 'J1', label: 'North-West Main', type: 'junction', x: 250, y: 170, elevation: 1.2, baseDemand: 3.0 },
    { id: 'J2', label: 'North Gate Valve', type: 'valve', x: 505, y: 160, elevation: 1.0, baseDemand: 2.5 },
    { id: 'J3', label: 'North-East Corner', type: 'junction', x: 775, y: 175, elevation: 1.0, baseDemand: 2.5 },
    { id: 'J4', label: 'East Mid Junction', type: 'junction', x: 805, y: 490, elevation: 0.8, baseDemand: 3.0 },
    { id: 'J5', label: 'South-East Corner', type: 'junction', x: 770, y: 805, elevation: 0.5, baseDemand: 2.5 },
    { id: 'J6', label: 'Main Gate Meter', type: 'valve', x: 505, y: 820, elevation: 0.4, baseDemand: 3.8 },
    { id: 'J7', label: 'South-West Corner', type: 'junction', x: 230, y: 805, elevation: 0.6, baseDemand: 2.5 },
    { id: 'J8', label: 'West Mid Junction', type: 'junction', x: 205, y: 490, elevation: 1.0, baseDemand: 3.0 },
    { id: 'TA', label: 'Tower A', type: 'building', x: 355, y: 355, elevation: 0.5, baseDemand: 18.0, flats: 48 },
    { id: 'TB', label: 'Tower B', type: 'building', x: 650, y: 355, elevation: 0.5, baseDemand: 17.0, flats: 44 },
    { id: 'TC', label: 'Tower C', type: 'building', x: 355, y: 645, elevation: 0.4, baseDemand: 16.5, flats: 42 },
    { id: 'TD', label: 'Tower D', type: 'building', x: 650, y: 645, elevation: 0.4, baseDemand: 19.0, flats: 52 },
    { id: 'CLUB', label: 'Clubhouse & Pool', type: 'building', x: 505, y: 500, elevation: 0.2, baseDemand: 12.0, flats: 0 },
  ],
  pipes: [
    mkPipe('P1', 'Riser OHT–NW', 'OHT', 'J1', 34, 80, 'DI', 9, true),
    mkPipe('P2', 'North Ring W', 'J1', 'J2', 48, 50, 'DI', 9, true),
    mkPipe('P3', 'North Ring E', 'J2', 'J3', 50, 50, 'DI', 10, true),
    mkPipe('P4', 'East Ring N', 'J3', 'J4', 54, 50, 'HDPE', 7, true),
    mkPipe('P5', 'East Ring S', 'J4', 'J5', 55, 50, 'HDPE', 7, true),
    mkPipe('P6', 'South Ring E', 'J5', 'J6', 48, 50, 'CI', 18, true),
    mkPipe('P7', 'South Ring W', 'J6', 'J7', 50, 50, 'CI', 19, true),
    mkPipe('P8', 'West Ring S', 'J7', 'J8', 54, 50, 'HDPE', 11, true),
    mkPipe('P9', 'West Ring N', 'J8', 'J1', 55, 50, 'DI', 9, true),
    mkPipe('P10', 'Branch NW–Tower A', 'J1', 'TA', 38, 38, 'HDPE', 6),
    mkPipe('P11', 'Branch N–Tower B', 'J2', 'TB', 42, 38, 'HDPE', 6),
    mkPipe('P12', 'Branch NE–Tower B', 'J3', 'TB', 36, 38, 'UPVC', 14),
    mkPipe('P13', 'Branch W–Tower A', 'J8', 'TA', 34, 38, 'HDPE', 6),
    mkPipe('P14', 'Branch E–Tower D', 'J4', 'TD', 35, 38, 'CI', 21),
    mkPipe('P15', 'Branch W–Tower C', 'J7', 'TC', 37, 38, 'UPVC', 12),
    mkPipe('P16', 'Branch S–Tower C', 'J6', 'TC', 41, 38, 'HDPE', 8),
    mkPipe('P17', 'Branch SE–Tower D', 'J5', 'TD', 36, 38, 'CI', 20),
    mkPipe('P18', 'Core A–Clubhouse', 'TA', 'CLUB', 38, 35, 'HDPE', 7),
    mkPipe('P19', 'Core B–Clubhouse', 'TB', 'CLUB', 38, 35, 'HDPE', 7),
    mkPipe('P20', 'Core C–Clubhouse', 'TC', 'CLUB', 38, 35, 'UPVC', 15),
    mkPipe('P21', 'Core D–Clubhouse', 'TD', 'CLUB', 38, 35, 'UPVC', 15),
  ],
  sensors: [
    { id: 'FM-1', label: 'Main Meter FM-1 (OHT)', type: 'flow', targetId: 'P1', noiseStd: 0.70, active: true },
    { id: 'FM-2', label: 'North Ring FM-2', type: 'flow', targetId: 'P3', noiseStd: 0.60, active: true },
    { id: 'PR-1', label: 'PR-1 (North Gate)', type: 'pressure', targetId: 'J2', noiseStd: 0.08, active: true },
    { id: 'PR-2', label: 'PR-2 (East Mid)', type: 'pressure', targetId: 'J4', noiseStd: 0.08, active: true },
    { id: 'PR-3', label: 'PR-3 (South Gate)', type: 'pressure', targetId: 'J6', noiseStd: 0.08, active: true },
    { id: 'PR-4', label: 'PR-4 (West Mid)', type: 'pressure', targetId: 'J8', noiseStd: 0.08, active: true },
    { id: 'PR-5', label: 'PR-5 (Clubhouse)', type: 'pressure', targetId: 'CLUB', noiseStd: 0.09, active: true },
  ],
};

export const PALM_GROVE_VILLAS: SocietyNetwork = {
  id: 'palm-grove-villas',
  name: 'Palm Grove Villas',
  description: '16-Villa gated enclave with dual cul-de-sac lanes, central park cross-link & booster sump.',
  widthMeters: 165,
  heightMeters: 105,
  dataMode: 'simulated',
  nodes: [
    { id: 'SUMP', label: 'Booster Sump', type: 'sump', x: 135, y: 500, elevation: 2.0, head: 24.0, baseDemand: 0 },
    { id: 'G1', label: 'Main Gate Manifold', type: 'valve', x: 275, y: 500, elevation: 1.0, baseDemand: 0.8 },
    { id: 'N1', label: 'North Lane W', type: 'junction', x: 395, y: 260, elevation: 1.2, baseDemand: 1.0 },
    { id: 'N2', label: 'North Lane Mid', type: 'junction', x: 595, y: 245, elevation: 1.3, baseDemand: 1.0 },
    { id: 'N3', label: 'North Cul-de-Sac', type: 'junction', x: 805, y: 270, elevation: 1.4, baseDemand: 1.0 },
    { id: 'S1', label: 'South Lane W', type: 'junction', x: 395, y: 735, elevation: 0.8, baseDemand: 1.0 },
    { id: 'S2', label: 'South Lane Mid', type: 'junction', x: 595, y: 750, elevation: 0.7, baseDemand: 1.0 },
    { id: 'S3', label: 'South Cul-de-Sac', type: 'junction', x: 805, y: 725, elevation: 0.6, baseDemand: 1.0 },
    { id: 'E1', label: 'Park Cross-Link', type: 'junction', x: 835, y: 500, elevation: 0.9, baseDemand: 1.4 },
    { id: 'V1', label: 'Villas 1–4', type: 'building', x: 480, y: 385, elevation: 1.0, baseDemand: 4.4, flats: 4 },
    { id: 'V2', label: 'Villas 5–8', type: 'building', x: 685, y: 395, elevation: 1.0, baseDemand: 4.6, flats: 4 },
    { id: 'V3', label: 'Villas 9–12', type: 'building', x: 480, y: 615, elevation: 0.8, baseDemand: 4.2, flats: 4 },
    { id: 'V4', label: 'Villas 13–16', type: 'building', x: 685, y: 605, elevation: 0.7, baseDemand: 4.8, flats: 4 },
  ],
  pipes: [
    mkPipe('P1', 'Booster Header', 'SUMP', 'G1', 28, 70, 'DI', 6, true),
    mkPipe('P2', 'North Feeder', 'G1', 'N1', 44, 48, 'HDPE', 6, true),
    mkPipe('P3', 'North Lane 1', 'N1', 'N2', 40, 44, 'HDPE', 6, true),
    mkPipe('P4', 'North Lane 2', 'N2', 'N3', 42, 44, 'HDPE', 6, true),
    mkPipe('P5', 'South Feeder', 'G1', 'S1', 44, 48, 'HDPE', 6, true),
    mkPipe('P6', 'South Lane 1', 'S1', 'S2', 40, 44, 'UPVC', 14, true),
    mkPipe('P7', 'South Lane 2', 'S2', 'S3', 42, 44, 'UPVC', 14, true),
    mkPipe('P8', 'Park Link N', 'N3', 'E1', 39, 38, 'HDPE', 5, true),
    mkPipe('P9', 'Park Link S', 'E1', 'S3', 39, 38, 'HDPE', 5, true),
    mkPipe('P10', 'Service V1', 'N1', 'V1', 26, 32, 'HDPE', 5),
    mkPipe('P11', 'Service V2', 'N2', 'V2', 28, 32, 'HDPE', 5),
    mkPipe('P12', 'Service V3', 'S1', 'V3', 26, 32, 'UPVC', 12),
    mkPipe('P13', 'Service V4', 'S2', 'V4', 28, 32, 'UPVC', 12),
    mkPipe('P14', 'Loop V1–V2', 'V1', 'V2', 34, 32, 'HDPE', 5),
    mkPipe('P15', 'Loop V3–V4', 'V3', 'V4', 34, 32, 'UPVC', 12),
    mkPipe('P16', 'Garden Cross', 'V2', 'E1', 32, 32, 'HDPE', 5),
  ],
  sensors: [
    { id: 'FM-1', label: 'Booster FM-1', type: 'flow', targetId: 'P1', noiseStd: 0.65, active: true },
    { id: 'FM-2', label: 'South Lane FM-2', type: 'flow', targetId: 'P5', noiseStd: 0.55, active: true },
    { id: 'PR-1', label: 'PR-1 (North Mid)', type: 'pressure', targetId: 'N2', noiseStd: 0.14, active: true },
    { id: 'PR-2', label: 'PR-2 (South Mid)', type: 'pressure', targetId: 'S2', noiseStd: 0.14, active: true },
    { id: 'PR-3', label: 'PR-3 (Park Link)', type: 'pressure', targetId: 'E1', noiseStd: 0.14, active: true },
    { id: 'PR-4', label: 'PR-4 (Villas 1–4)', type: 'pressure', targetId: 'V1', noiseStd: 0.15, active: true },
  ],
};

export const SUNRISE_HEIGHTS: SocietyNetwork = {
  id: 'sunrise-heights',
  name: 'Sunrise Heights',
  description: 'High-rise 3-tower society (220 flats) with dual-DMA flow meters & central overhead tank.',
  widthMeters: 190,
  heightMeters: 140,
  dataMode: 'simulated',
  nodes: [
    { id: 'OHT', label: 'Central Overhead Tank', type: 'tank', x: 500, y: 130, elevation: 8.0, head: 24.0, baseDemand: 0 },
    { id: 'Z1', label: 'DMA Valve Zone 1', type: 'valve', x: 280, y: 260, elevation: 1.0, baseDemand: 1.0 },
    { id: 'Z2', label: 'DMA Valve Zone 2', type: 'valve', x: 720, y: 260, elevation: 1.0, baseDemand: 1.0 },
    { id: 'T1', label: 'Sky Tower 1', type: 'building', x: 220, y: 510, elevation: 0.5, baseDemand: 10.2, flats: 72 },
    { id: 'T2', label: 'Sky Tower 2', type: 'building', x: 500, y: 460, elevation: 0.5, baseDemand: 11.0, flats: 80 },
    { id: 'T3', label: 'Sky Tower 3', type: 'building', x: 780, y: 510, elevation: 0.5, baseDemand: 9.8, flats: 68 },
    { id: 'STP', label: 'Utility & Fire Sump', type: 'junction', x: 500, y: 790, elevation: 0.0, baseDemand: 2.5 },
    { id: 'W1', label: 'West Promenade', type: 'junction', x: 260, y: 760, elevation: 0.4, baseDemand: 1.2 },
    { id: 'E1', label: 'East Promenade', type: 'junction', x: 740, y: 760, elevation: 0.4, baseDemand: 1.2 },
  ],
  pipes: [
    mkPipe('P1', 'West Header OHT–Z1', 'OHT', 'Z1', 42, 75, 'DI', 7, true),
    mkPipe('P2', 'East Header OHT–Z2', 'OHT', 'Z2', 42, 75, 'DI', 7, true),
    mkPipe('P3', 'Z1–Tower 1', 'Z1', 'T1', 45, 50, 'DI', 7, true),
    mkPipe('P4', 'Z1–Tower 2', 'Z1', 'T2', 48, 50, 'HDPE', 6, true),
    mkPipe('P5', 'Z2–Tower 2', 'Z2', 'T2', 48, 50, 'HDPE', 6, true),
    mkPipe('P6', 'Z2–Tower 3', 'Z2', 'T3', 45, 50, 'DI', 7, true),
    mkPipe('P7', 'Tower 1–West Prom', 'T1', 'W1', 42, 42, 'HDPE', 8),
    mkPipe('P8', 'Tower 3–East Prom', 'T3', 'E1', 42, 42, 'HDPE', 8),
    mkPipe('P9', 'West Prom–STP', 'W1', 'STP', 44, 48, 'CI', 16, true),
    mkPipe('P10', 'East Prom–STP', 'E1', 'STP', 44, 48, 'CI', 16, true),
    mkPipe('P11', 'Tower 2–STP Spine', 'T2', 'STP', 55, 48, 'HDPE', 9, true),
    mkPipe('P12', 'Tie Line Z1–Z2', 'Z1', 'Z2', 78, 48, 'DI', 7, true),
  ],
  sensors: [
    { id: 'FM-1', label: 'DMA-1 Flow Meter', type: 'flow', targetId: 'P1', noiseStd: 0.8, active: true },
    { id: 'FM-2', label: 'DMA-2 Flow Meter', type: 'flow', targetId: 'P2', noiseStd: 0.8, active: true },
    { id: 'PR-1', label: 'PR-1 (Tower 1)', type: 'pressure', targetId: 'T1', noiseStd: 0.14, active: true },
    { id: 'PR-2', label: 'PR-2 (Tower 2)', type: 'pressure', targetId: 'T2', noiseStd: 0.14, active: true },
    { id: 'PR-3', label: 'PR-3 (Tower 3)', type: 'pressure', targetId: 'T3', noiseStd: 0.14, active: true },
    { id: 'PR-4', label: 'PR-4 (West Prom)', type: 'pressure', targetId: 'W1', noiseStd: 0.15, active: true },
    { id: 'PR-5', label: 'PR-5 (East Prom)', type: 'pressure', targetId: 'E1', noiseStd: 0.15, active: true },
  ],
};

export const BUILTIN_SOCIETIES: SocietyNetwork[] = [
  GREENWOOD_RESIDENCY,
  PALM_GROVE_VILLAS,
  SUNRISE_HEIGHTS,
];

export function exportNetworkToEpanetInp(network: SocietyNetwork): string {
  const lines: string[] = [
    '[TITLE]',
    `${network.name} - Exported by LeakLens`,
    '',
    '[JUNCTIONS]',
    ';ID        Elev    Demand',
  ];
  for (const n of network.nodes) {
    if (n.type === 'tank' || n.type === 'reservoir' || n.type === 'sump') continue;
    lines.push(`${n.id.padEnd(10)} ${n.elevation.toFixed(1).padEnd(7)} ${(n.baseDemand / 60).toFixed(4)}`);
  }
  lines.push('', '[RESERVOIRS]', ';ID        Head');
  for (const n of network.nodes) {
    if (n.type === 'tank' || n.type === 'reservoir' || n.type === 'sump') {
      lines.push(`${n.id.padEnd(10)} ${(n.elevation + (n.head ?? 22)).toFixed(1)}`);
    }
  }
  lines.push('', '[PIPES]', ';ID        Node1     Node2     Length  Diameter  Roughness  MinorLoss  Status');
  for (const p of network.pipes) {
    lines.push(
      `${p.id.padEnd(10)} ${p.fromNode.padEnd(9)} ${p.toNode.padEnd(9)} ${p.length.toFixed(1).padEnd(7)} ${p.diameter
        .toFixed(0)
        .padEnd(9)} ${p.roughness.toFixed(0).padEnd(10)} 0          ${p.status === 'closed' ? 'Closed' : 'Open'}`
    );
  }
  lines.push('', '[COORDINATES]', ';Node      X-Coord   Y-Coord');
  for (const n of network.nodes) {
    lines.push(`${n.id.padEnd(10)} ${n.x.toFixed(1).padEnd(9)} ${(1000 - n.y).toFixed(1)}`);
  }
  lines.push('', '[END]');
  return lines.join('\n');
}
