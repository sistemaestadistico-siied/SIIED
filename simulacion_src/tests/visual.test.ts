import { describe, expect, it } from 'vitest';
import { laneOffset, lerpAngle } from '../src/render/WorldRenderer';
import { Simulation } from '../src/sim/Simulation';
import { buildAlmanac, employmentRate } from '../src/ui/almanac';

describe('tránsito y almanaque', () => {
  it('usa carriles separados en cada sentido', () => {
    expect(laneOffset(1, 0)).toEqual({ x: 0, z: 0.4 });
    expect(laneOffset(-1, 0)).toEqual({ x: 0, z: -0.4 });
    expect(laneOffset(0, 1)).toEqual({ x: -0.4, z: 0 });
    expect(laneOffset(0, -1)).toEqual({ x: 0.4, z: 0 });
  });

  it('suaviza giros por el camino angular más corto', () => {
    expect(lerpAngle(0, Math.PI / 2, 0.5)).toBeCloseTo(Math.PI / 4, 5);
    expect(lerpAngle(Math.PI * 1.9, -Math.PI * 1.9, 0.5)).toBeCloseTo(Math.PI * 2, 5);
  });

  it('resume la partida inicial sin duplicar la intersección vial', () => {
    const state = new Simulation().state;
    const summary = buildAlmanac(state);
    expect(summary.population.total).toBe(32);
    expect(summary.population.employed).toBe(14);
    expect(employmentRate(summary)).toBe(44);
    expect(summary.buildings.total).toBe(9);
    expect(summary.buildings.active).toBe(9);
    expect(summary.buildings.jobsFilled).toBe(14);
    expect(summary.buildings.jobsTotal).toBe(14);
    expect(summary.fleet.total).toBe(2);
    expect(summary.fleet.roadTiles).toBe(165);
    expect(new Set(state.roads).size).toBe(state.roads.length);
  });
});
