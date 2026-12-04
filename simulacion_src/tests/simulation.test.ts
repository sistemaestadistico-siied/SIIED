import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { createBuilding, createInitialState } from '../src/sim/state';
import { amount } from '../src/sim/goods';

 describe('simulación económica', () => {
  it('no produce sin trabajadores', () => {
    const state = createInitialState();
    state.citizens = [];
    state.vehicles = [];
    const mill = createBuilding(state, 'sugarMill', 34, 39, true);
    mill.inputs.sugarcane = 20;
    const simulation = new Simulation(state);

    simulation.runTicks(48);

    expect(amount(mill.outputs, 'sugar')).toBe(0);
    expect(mill.alert).toContain('trabajadores');
  });

  it('completa producción, transporte, exportación y contrato con las reglas normales', () => {
    const simulation = new Simulation();
    // Mecánica pura: los desastres aleatorios se prueban aparte
    simulation.state.disastersEnabled = false;
    expect(simulation.placeBuilding('sugarcaneFarm', 47, 39).ok).toBe(true);
    expect(simulation.placeBuilding('sugarcaneFarm', 50, 39).ok).toBe(true);
    expect(simulation.placeBuilding('sugarcaneFarm', 53, 39).ok).toBe(true);
    // Coordenada verificada dentro del patio industrial (x24-35, z38-41)
    expect(simulation.placeBuilding('sugarMill', 30, 39).ok).toBe(true);
    expect(simulation.acceptContract().ok).toBe(true);

    const limit = simulation.state.contract.deadline;
    while (simulation.state.tick <= limit && simulation.state.contract.status === 'active') {
      simulation.step();
    }

    expect(simulation.state.contract.status).toBe('completed');
    expect(amount(simulation.state.stats.exported, 'sugar')).toBeGreaterThanOrEqual(40);
    expect(simulation.state.ledger.some((entry) => entry.category === 'export' && entry.amount > 0)).toBe(true);
    expect(simulation.state.buildings.every((building) =>
      Object.values(building.inputs).every((value) => (value ?? 0) >= 0)
      && Object.values(building.outputs).every((value) => (value ?? 0) >= 0)
      && Object.values(building.reservedIn).every((value) => (value ?? 0) >= 0)
      && Object.values(building.reservedOut).every((value) => (value ?? 0) >= 0),
    )).toBe(true);
  }, 20_000);

  it('mantiene el determinismo al guardar y restaurar', () => {
    const simulation = new Simulation();
    simulation.placeBuilding('maizeFarm', 47, 39);
    simulation.runTicks(80);
    const restored = new Simulation(JSON.parse(simulation.save()));

    simulation.runTicks(120);
    restored.runTicks(120);

    expect(restored.state).toEqual(simulation.state);
  });
});
