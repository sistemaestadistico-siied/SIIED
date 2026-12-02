import { BUILDINGS } from '../data/definitions';
import { dimsFor } from './helpers';
import { MAP_HEIGHT, MAP_WIDTH, tileIndex } from './map';
import type { Building, RouteState } from './types';

const NEIGHBORS = [
  { x: 1, z: 0 },
  { x: -1, z: 0 },
  { x: 0, z: 1 },
  { x: 0, z: -1 },
];

export function makeRoute(path: number[] = []): RouteState {
  return { path, segment: 0, progress: 0 };
}

export function findAccessForFootprint(
  type: keyof typeof BUILDINGS,
  x: number,
  z: number,
  roads: number[],
  facing = 0,
): number | null {
  const definition = dimsFor(BUILDINGS[type], facing);
  const roadSet = roads instanceof Set ? roads : new Set(roads);
  let best: number | null = null;

  for (let dz = 0; dz < definition.depth; dz += 1) {
    for (let dx = 0; dx < definition.width; dx += 1) {
      for (const neighbor of NEIGHBORS) {
        const nx = x + dx + neighbor.x;
        const nz = z + dz + neighbor.z;
        if (nx < 0 || nz < 0 || nx >= MAP_WIDTH || nz >= MAP_HEIGHT) continue;
        const index = tileIndex(nx, nz);
        if (roadSet.has(index) && (best === null || index < best)) best = index;
      }
    }
  }
  return best;
}

export function findRoadPath(roads: number[] | Set<number>, start: number, end: number): number[] | null {
  if (start === end) return [start];
  const roadSet = roads instanceof Set ? roads : new Set(roads);
  if (!roadSet.has(start) || !roadSet.has(end)) return null;

  const endX = end % MAP_WIDTH;
  const endZ = Math.floor(end / MAP_WIDTH);
  const frontier: number[] = [start];
  let cursor = 0;
  const cameFrom = new Map<number, number | null>([[start, null]]);

  // La red inicial es pequeña. Este barrido ordenado es determinista; se sustituirá
  // por una cola de prioridad cuando la congestión añada pesos a las aristas.
  while (cursor < frontier.length) {
    const current = frontier[cursor++];
    if (current === end) break;
    const x = current % MAP_WIDTH;
    const z = Math.floor(current / MAP_WIDTH);
    const next = NEIGHBORS
      .map((direction) => ({ x: x + direction.x, z: z + direction.z }))
      .filter((point) => point.x >= 0 && point.z >= 0 && point.x < MAP_WIDTH && point.z < MAP_HEIGHT)
      .map((point) => tileIndex(point.x, point.z))
      .filter((index) => roadSet.has(index) && !cameFrom.has(index))
      .sort((a, b) => {
        const distanceA = Math.abs((a % MAP_WIDTH) - endX) + Math.abs(Math.floor(a / MAP_WIDTH) - endZ);
        const distanceB = Math.abs((b % MAP_WIDTH) - endX) + Math.abs(Math.floor(b / MAP_WIDTH) - endZ);
        return distanceA - distanceB || a - b;
      });

    for (const index of next) {
      cameFrom.set(index, current);
      frontier.push(index);
    }
  }

  if (!cameFrom.has(end)) return null;
  const path: number[] = [];
  let current: number | null = end;
  while (current !== null) {
    path.push(current);
    current = cameFrom.get(current) ?? null;
  }
  return path.reverse();
}

export function advanceRoute(location: number, route: RouteState, distance: number): { location: number; arrived: boolean } {
  if (route.path.length <= 1 || route.segment >= route.path.length - 1) {
    return { location, arrived: true };
  }

  let currentLocation = location;
  let remaining = distance;
  while (remaining > 0 && route.segment < route.path.length - 1) {
    const segmentRemaining = 1 - route.progress;
    const movement = Math.min(remaining, segmentRemaining);
    route.progress += movement;
    remaining -= movement;

    if (route.progress >= 1 - 1e-8) {
      route.segment += 1;
      route.progress = 0;
      currentLocation = route.path[route.segment];
    }
  }

  return {
    location: currentLocation,
    arrived: route.segment >= route.path.length - 1,
  };
}

export function refreshAccess(buildings: Building[], roads: number[]): void {
  for (const building of buildings) {
    building.access = findAccessForFootprint(building.type, building.x, building.z, roads, building.facing ?? 0);
  }
}
