import type { MapTile, ValleyMap } from './types';

export const MAP_WIDTH = 144;
export const MAP_HEIGHT = 84;

// La geografía se evalúa en coordenadas normalizadas al valle original
// (96×56): la forma del valle escala con el mapa — las cordilleras
// conservan su altura, el río su proporción y el paso occidental su
// posición relativa. Los edificios NO escalan (1 loseta = 1 loseta),
// así que el resultado es más tierra construible alrededor del casco.
const GEO_W = 96;
const GEO_H = 56;
const geoX = (x: number): number => (x * GEO_W) / MAP_WIDTH;
const geoZ = (z: number): number => (z * GEO_H) / MAP_HEIGHT;

export function tileIndex(x: number, z: number): number {
  return z * MAP_WIDTH + x;
}

export function tileCoordinates(index: number): { x: number; z: number } {
  return { x: index % MAP_WIDTH, z: Math.floor(index / MAP_WIDTH) };
}

export function inBounds(x: number, z: number): boolean {
  return x >= 0 && z >= 0 && x < MAP_WIDTH && z < MAP_HEIGHT;
}

function riverNX(nz: number): number {
  return 44 + Math.sin(nz * 0.16) * 1.7 + Math.sin(nz * 0.05) * 0.6;
}

export function riverX(z: number): number {
  return (riverNX(geoZ(z)) * MAP_WIDTH) / GEO_W;
}

export function isEastOfRiver(x: number, z: number): boolean {
  return x > riverX(z) + 2;
}

function passRelief(z: number): number {
  return 0.18 + 0.82 * Math.min(1, Math.abs(z - 28) / 6);
}

function makeTile(x: number, z: number): MapTile {
  const index = tileIndex(x, z);
  const nx = geoX(x);
  const nz = geoZ(z);

  const westernWall = Math.max(0, 12 - nx) * 0.8 * passRelief(nz);
  const easternFoothills = Math.max(0, nx - 48) * 0.16;
  const easternCordillera = Math.max(0, nx - 88) * 0.8;
  const northernRise = Math.max(0, 5 - nz) * 0.26;
  const southernRise = Math.max(0, nz - 51) * 0.28;
  const undulation = Math.sin(nx * 0.26 + nz * 0.13) * 0.1 + Math.cos(nz * 0.4) * 0.08;

  const rawHeight = Math.max(0.08, 0.3 + westernWall + easternFoothills + easternCordillera + northernRise + southernRise + undulation);
  const riverDistance = Math.abs(nx - riverNX(nz));
  // El Cauca es un río ancho: ~4 columnas de cauce con ribera hundida
  // (en coordenadas normalizadas — escala con el mapa).
  const isRiver = riverDistance <= 1.75 && z > 1 && z < MAP_HEIGHT - 2;
  const height = isRiver
    ? 0.06
    : riverDistance < 3
      ? Math.max(0.1, rawHeight * Math.min(1, riverDistance / 3))
      : rawHeight;

  const valleyCluster = nx >= 12 && nx < 48 && Math.sin(nx * 0.9 + nz * 1.05) > 0.6;
  const terrain = isRiver
    ? 'water'
    : rawHeight > 2.9
      ? 'mountain'
      : nx < 12 || nx >= 48 || valleyCluster
        ? 'forest'
        : 'meadow';

  const valleyMoisture = Math.max(0, 1 - riverDistance / 22);
  const slopePenalty = Math.min(0.4, rawHeight * 0.06);
  const fertility = Math.max(0.25, Math.min(1, 0.46 + valleyMoisture * 0.5 - slopePenalty + Math.sin(index * 1.73) * 0.04));

  return {
    index, x, z, height, fertility, terrain,
    buildable: terrain !== 'water' && rawHeight < 2.6,
  };
}

export function createValleyMap(): ValleyMap {
  const tiles: MapTile[] = [];
  for (let z = 0; z < MAP_HEIGHT; z += 1) {
    for (let x = 0; x < MAP_WIDTH; x += 1) tiles.push(makeTile(x, z));
  }

  return {
    width: MAP_WIDTH,
    height: MAP_HEIGHT,
    tiles,
    river: Array.from({ length: MAP_HEIGHT }, (_, z) => ({ x: riverX(z), z })),
    gateway: { x: 1, z: 42 },
    north: { x: 57, z: 3 },
    south: { x: 57, z: 79 },
  };
}

export const VALLEY_MAP = createValleyMap();

/* Salidas del Distrito: cada una admite UNA terminal. */
export interface ExitPoint { key: string; x: number; z: number; name: string }
export const EXITS: ExitPoint[] = [
  { key: 'buenaventura', x: VALLEY_MAP.gateway.x, z: VALLEY_MAP.gateway.z, name: 'Buenaventura' },
  { key: 'norte', x: VALLEY_MAP.north.x, z: VALLEY_MAP.north.z, name: 'Bogotá · Medellín' },
  { key: 'sur', x: VALLEY_MAP.south.x, z: VALLEY_MAP.south.z, name: 'Popayán · Pasto · Quito' },
];

export function exitNear(x: number, z: number, radius = 6): ExitPoint | null {
  for (const exit of EXITS) {
    if (Math.abs(x - exit.x) + Math.abs(z - exit.z) <= radius) return exit;
  }
  return null;
}
