import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { createBuilding } from '../src/sim/state';
import { updateTourism } from '../src/sim/systems/tourism';
import { zoneForBuilding } from '../src/sim/zoning';
import { BUILDINGS } from '../src/data/definitions';

function activate(sim: Simulation, type: Parameters<typeof createBuilding>[1], x: number, z: number) {
  return createBuilding(sim.state, type, x, z, true);
}

describe('cadena de turismo', () => {
  it('sin atractivos no llegan visitantes', () => {
    const sim = new Simulation();
    for (let day = 0; day < 5; day += 1) {
      sim.state.tick += 24;
      updateTourism(sim.state);
    }
    expect(sim.state.tourism?.visitors ?? 0).toBe(0);
  });

  it('los atractivos activos atraen visitantes', () => {
    const sim = new Simulation();
    activate(sim, 'cristoRey', 50, 40);
    activate(sim, 'hotel', 20, 26);
    sim.state.stats.foodSatisfaction = 100;
    for (let day = 0; day < 6; day += 1) {
      sim.state.tick += 24;
      updateTourism(sim.state);
    }
    expect(sim.state.tourism?.visitors ?? 0).toBeGreaterThan(0);
  });

  it('sin hotel los visitantes no pernoctan — pasan de largo', () => {
    const sim = new Simulation();
    activate(sim, 'cristoRey', 50, 40);
    activate(sim, 'zoo', 44, 40);
    activate(sim, 'theater', 30, 26);
    // Sin hotel: capacidad efectiva = 2 (los de paso)
    sim.state.stats.foodSatisfaction = 100;
    for (let day = 0; day < 10; day += 1) {
      sim.state.tick += 24;
      updateTourism(sim.state);
    }
    expect(sim.state.tourism?.visitors ?? 0).toBeLessThanOrEqual(2);
  });

  it('el hotel genera ingreso por hospedaje en la corrida de medianoche', () => {
    const sim = new Simulation();
    activate(sim, 'cristoRey', 50, 40);
    activate(sim, 'hotel', 20, 26);
    sim.state.tourism = { visitors: 6 };
    const moneyBefore = sim.state.money;
    sim.state.tick = 24; // medianoche
    updateTourism(sim.state);
    expect(sim.state.money).toBeGreaterThan(moneyBefore);
    const tourismEntries = sim.state.ledger.filter((entry) => entry.category === 'tourism');
    expect(tourismEntries.length).toBeGreaterThan(0);
  });

  it('el restaurante no cobra sin despensa', () => {
    const sim = new Simulation();
    const restaurant = activate(sim, 'restaurant', 18, 26);
    activate(sim, 'cristoRey', 50, 40);
    activate(sim, 'hotel', 20, 26);
    sim.state.tourism = { visitors: 6 };
    sim.state.tick = 24;
    const before = sim.state.ledger.filter((entry) => entry.description.includes('restaurante')).length;
    updateTourism(sim.state);
    const after = sim.state.ledger.filter((entry) => entry.description.includes('restaurante')).length;
    expect(after).toBe(before);
    expect(restaurant.alert).toContain('Sin despensa');
  });

  it('el restaurante consume maíz y queso y cobra por comensales', () => {
    const sim = new Simulation();
    const restaurant = activate(sim, 'restaurant', 18, 26);
    restaurant.inputs.maize = 4;
    restaurant.inputs.cheese = 2;
    activate(sim, 'cristoRey', 50, 40);
    activate(sim, 'hotel', 20, 26);
    sim.state.tourism = { visitors: 6 };
    sim.state.tick = 24;
    updateTourism(sim.state);
    expect(restaurant.inputs.maize).toBe(2);
    expect(restaurant.inputs.cheese).toBe(1);
    expect(restaurant.alert).toContain('comensales');
  });

  it('hotel y restaurante son uso comercial; los atractivos son obra pública', () => {
    expect(zoneForBuilding('hotel')).toBe('comercial');
    expect(zoneForBuilding('restaurant')).toBe('comercial');
    expect(zoneForBuilding('cristoRey')).toBeNull();
    expect(zoneForBuilding('zoo')).toBeNull();
    expect(zoneForBuilding('theater')).toBeNull();
  });

  it('los atractivos son únicos y aportan puntos escalonados', () => {
    expect(BUILDINGS.cristoRey.unique).toBe(true);
    expect(BUILDINGS.cristoRey.attraction).toBeGreaterThan(BUILDINGS.zoo.attraction ?? 0);
    expect(BUILDINGS.zoo.attraction).toBeGreaterThan(BUILDINGS.theater.attraction ?? 0);
  });

  it('guardar y cargar preserva a los visitantes', () => {
    const sim = new Simulation();
    sim.state.tourism = { visitors: 9 };
    const restored = new Simulation();
    restored.load(sim.save());
    expect(restored.state.tourism?.visitors).toBe(9);
  });
});
