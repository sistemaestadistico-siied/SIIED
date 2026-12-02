import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { amount } from '../src/sim/goods';
import { createBuilding, createInitialState } from '../src/sim/state';
import { updateProduction } from '../src/sim/systems/production';

describe('fase de profundización económica', () => {
  it('limita el café a las laderas', () => {
    const simulation = new Simulation();
    expect(simulation.validatePlacement('coffeeFarm', 21, 25).ok).toBe(false);
    expect(simulation.validatePlacement('coffeeFarm', 53, 25).ok).toBe(true);
  });

  it('detiene una vivienda hasta recibir sus materiales', () => {
    const simulation = new Simulation();
    // Coordenada verificada en el casco residencial occidental — la
    // anterior (40,26) es orilla oriental, donde el POT prohíbe lo urbano.
    expect(simulation.placeBuilding('house', 19, 26).ok).toBe(true);
    simulation.runTicks(72);
    const house = simulation.state.buildings.find((building) => building.type === 'house' && building.x === 19);
    expect(house?.status).toBe('blueprint');
    expect(house?.construction).toBe(0);
    expect(house?.alert).toContain('Faltan materiales');
  });

  it('transporta madera a una obra y la consume al terminar', () => {
    const state = createInitialState();
    const sawmill = createBuilding(state, 'sawmill', 30, 26, true);
    sawmill.outputs.planks = 6;
    const simulation = new Simulation(state);
    expect(simulation.placeBuilding('coffeeProcessor', 33, 25).ok).toBe(true);
    const processor = simulation.state.buildings.find((building) => building.type === 'coffeeProcessor');
    if (!processor) throw new Error('No se creó el beneficio');

    for (let tick = 0; tick < 24 * 8 && processor.status === 'blueprint'; tick += 1) simulation.step();

    expect(processor.status).toBe('active');
    expect(amount(processor.inputs, 'planks')).toBe(0);
  });

  it('completa café, madera y alimento con la plantilla disponible', () => {
    const simulation = new Simulation();
    // Mecánica pura: los desastres aleatorios se prueban aparte
    simulation.state.disastersEnabled = false;
    expect(simulation.placeBuilding('loggingCamp', 50, 26).ok).toBe(true);
    expect(simulation.placeBuilding('maizeFarm', 47, 25).ok).toBe(true);
    expect(simulation.placeBuilding('coffeeFarm', 53, 25).ok).toBe(true);
    expect(simulation.placeBuilding('sawmill', 30, 26).ok).toBe(true);
    expect(simulation.placeBuilding('coffeeProcessor', 33, 25).ok).toBe(true);

    for (let tick = 0; tick < 24 * 30 && amount(simulation.state.stats.exported, 'coffee') === 0; tick += 1) {
      simulation.step();
    }

    expect(amount(simulation.state.stats.exported, 'coffee')).toBeGreaterThan(0);
    expect(simulation.state.citizens.filter((citizen) => citizen.jobId === null)).toHaveLength(0);
  }, 20_000);

  it('produce leche con maíz y la transforma en queso', () => {
    const state = createInitialState();
    const ranch = createBuilding(state, 'cattleRanch', 47, 25, true);
    const dairy = createBuilding(state, 'dairy', 34, 26, true);
    ranch.inputs.maize = 20;
    dairy.inputs.milk = 8;
    new Simulation(state);
    for (const citizen of state.citizens) {
      if (citizen.jobId === null) continue;
      citizen.activity = 'work';
      citizen.destinationId = citizen.jobId;
    }

    for (let tick = 0; tick < 24; tick += 1) updateProduction(state);

    expect(amount(ranch.inputs, 'maize')).toBe(18);
    expect(amount(ranch.outputs, 'milk')).toBe(8);
    expect(amount(dairy.outputs, 'cheese')).toBe(4);
  });

  it('configura y completa un contrato de café', () => {
    const simulation = new Simulation();
    expect(simulation.configureContract('maize', 20, 30).ok).toBe(false);
    expect(simulation.configureContract('coffee', 20, 20).ok).toBe(true);
    expect(simulation.acceptContract().ok).toBe(true);
    const reward = simulation.state.contract.reward;
    simulation.state.shipments.push({
      id: simulation.state.nextIds.shipment++, direction: 'export', destination: 'Buenaventura',
      cargo: [{ good: 'coffee', amount: 20 }], ticksRemaining: 1, value: 3300,
    });
    simulation.step();

    expect(simulation.state.contract.status).toBe('completed');
    expect(simulation.state.contract.progress).toBe(20);
    expect(simulation.state.ledger.find((entry) => entry.category === 'contract')?.amount).toBe(reward);
  });

  it('usa el inventario de entrada de un almacén mientras está en obra', () => {
    const state = createInitialState();
    const sawmill = createBuilding(state, 'sawmill', 30, 26, true);
    sawmill.outputs.planks = 3;
    const simulation = new Simulation(state);
    expect(simulation.placeBuilding('warehouse', 33, 26).ok).toBe(true);
    const warehouse = simulation.state.buildings.find((building) => building.type === 'warehouse' && building.x === 33);
    if (!warehouse) throw new Error('No se creó el almacén');

    for (let tick = 0; tick < 24 * 8 && warehouse.status === 'blueprint'; tick += 1) simulation.step();

    expect(warehouse.status).toBe('active');
    expect(amount(warehouse.inputs, 'planks')).toBe(0);
    expect(amount(warehouse.outputs, 'planks')).toBe(0);
  });
});
