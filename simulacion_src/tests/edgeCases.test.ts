import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { amount } from '../src/sim/goods';
import { refreshAccess } from '../src/sim/routing';
import { createBuilding, createInitialState } from '../src/sim/state';
import { updateLogistics } from '../src/sim/systems/logistics';

 describe('casos límite de la simulación', () => {
  it('no consume insumos mientras el personal asignado está ausente', () => {
    const state = createInitialState();
    const mill = createBuilding(state, 'sugarMill', 34, 39, true);
    mill.inputs.sugarcane = 20;
    const simulation = new Simulation(state);
    simulation.step();

    expect(mill.workers.length).toBeGreaterThan(0);
    expect(mill.inputs.sugarcane).toBe(20);
    expect(mill.cycle.active).toBe(false);
  });

  it('restaura carga y reservas si el acceso de destino desaparece durante la recogida', () => {
    const state = createInitialState();
    const source = createBuilding(state, 'warehouse', 40, 40, true);
    const destination = createBuilding(state, 'sugarMill', 30, 39, true);
    refreshAccess(state.buildings, state.roads);
    const simulation = new Simulation(state);
    source.outputs.sugarcane = 8;
    source.reservedOut.sugarcane = 8;
    destination.reservedIn.sugarcane = 8;
    destination.access = null;
    const vehicle = state.vehicles[0];
    vehicle.activity = 'loading';
    vehicle.timer = 0;
    vehicle.location = source.access ?? 0;
    vehicle.task = { sourceId: source.id, destinationId: destination.id, good: 'sugarcane', amount: 8 };
    for (const citizen of state.citizens) {
      if (citizen.jobId === null) continue;
      citizen.activity = 'work';
      citizen.destinationId = citizen.jobId;
    }

    updateLogistics(simulation.state);

    expect(amount(source.outputs, 'sugarcane')).toBe(8);
    expect(amount(source.reservedOut, 'sugarcane')).toBe(0);
    expect(amount(destination.reservedIn, 'sugarcane')).toBe(0);
    expect(vehicle.cargo).toBeNull();
  });

  it('no mezcla reservas de exportación con la capacidad de importaciones', () => {
    const simulation = new Simulation();
    const terminal = simulation.state.buildings.find((building) => building.type === 'roadTerminal');
    expect(terminal).toBeDefined();
    if (!terminal) return;
    terminal.outputs.fertilizer = 190;
    terminal.reservedIn.sugar = 200;
    expect(simulation.orderFertilizer(10).ok).toBe(true);
    simulation.runTicks(24);

    expect(amount(terminal.outputs, 'fertilizer')).toBe(200);
    expect(simulation.state.shipments).toHaveLength(0);
  });

  it('permite que un almacén vacíe un remanente parcial hacia la terminal', () => {
    const state = createInitialState();
    const warehouse = createBuilding(state, 'warehouse', 40, 40, true);
    warehouse.outputs.sugar = 2;
    const simulation = new Simulation(state);
    simulation.runTicks(10);

    expect(simulation.state.vehicles.some((vehicle) => vehicle.task?.sourceId === warehouse.id)).toBe(true);
  });

  it('una oficina desactivada deja de aportar trabajo a la obra', () => {
    const simulation = new Simulation();
    // Coordenada verificada dentro del patio industrial (x24-35, z38-41)
    expect(simulation.placeBuilding('sugarMill', 30, 39).ok).toBe(true);
    simulation.runTicks(12);
    const office = simulation.state.buildings.find((building) => building.type === 'constructionOffice');
    const site = simulation.state.buildings.find((building) => building.type === 'sugarMill');
    if (!office || !site) throw new Error('Faltan edificios de prueba');
    const progress = site.construction;
    expect(progress).toBeGreaterThan(0);
    simulation.toggleBuilding(office.id);
    simulation.runTicks(6);

    expect(site.construction).toBe(progress);
  });

  it('un envío posterior al plazo no completa el contrato', () => {
    const simulation = new Simulation();
    simulation.acceptContract();
    simulation.state.contract.progress = 39;
    simulation.state.contract.deadline = 0;
    simulation.state.shipments.push({
      id: simulation.state.nextIds.shipment++, direction: 'export', destination: 'Buenaventura',
      cargo: [{ good: 'sugar', amount: 1 }], ticksRemaining: 1, value: 115,
    });
    simulation.step();

    expect(simulation.state.contract.status).toBe('failed');
    expect(simulation.state.contract.progress).toBe(39);
    expect(simulation.state.ledger.some((entry) => entry.category === 'contract')).toBe(false);
  });

  it('una carga inválida no sustituye la partida actual', () => {
    const simulation = new Simulation();
    const current = simulation.state;
    const result = simulation.load(JSON.stringify({ version: 1, buildings: [{}], roads: [] }));

    expect(result.ok).toBe(false);
    expect(simulation.state).toBe(current);
  });
});
