import type { BuildingType, Zone } from '../sim/types';

export type BuildTool = { kind: 'road' } | { kind: 'building'; type: BuildingType }
  | { kind: 'zone'; zone: Zone | null } | null;
export type MapOverlay = 'terrain' | 'fertility' | 'elevation' | 'logistics' | 'zoning'
  | 'empleo' | 'trafico';
