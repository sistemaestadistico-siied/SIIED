import { BUILDINGS } from '../../data/definitions';
import { add, amount, total } from '../goods';
import { getBuilding, presentWorkers } from '../helpers';
import { advanceRoute, findRoadPath, makeRoute } from '../routing';
import { travelRoads } from './events';
import type { Building, Cargo, GameState, GoodId, Vehicle } from '../types';

interface Demand {
  destination: Building;
  good: GoodId;
  target: number;
  priority: number;
}

interface Candidate {
  vehicle: Vehicle;
  source: Building;
  destination: Building;
  good: GoodId;
  amount: number;
  pathToSource: number[];
  pathToDestination: number[];
  score: number;
}

function usesOutputStorage(building: Building): boolean {
  return building.type === 'warehouse' && building.status !== 'blueprint';
}

function stockAtDestination(building: Building, good: GoodId): number {
  return usesOutputStorage(building)
    ? amount(building.outputs, good)
    : amount(building.inputs, good);
}

function stockCapacity(building: Building): number {
  return usesOutputStorage(building)
    ? BUILDINGS[building.type].outputCapacity
    : BUILDINGS[building.type].inputCapacity;
}

function stockTotal(building: Building): number {
  return usesOutputStorage(building) ? total(building.outputs) : total(building.inputs);
}

function reservedTotal(building: Building): number {
  return total(building.reservedIn);
}

function destinationSpace(building: Building, good: GoodId, target: number): number {
  const stock = stockAtDestination(building, good);
  const reserved = amount(building.reservedIn, good);
  const sharedSpace = stockCapacity(building) - stockTotal(building) - reservedTotal(building);
  return Math.max(0, Math.min(target - stock - reserved, sharedSpace));
}

function demandsFor(building: Building): Demand[] {
  if (building.access === null) return [];
  const definition = BUILDINGS[building.type];
  if (building.status === 'blueprint') {
    return Object.entries(definition.materials ?? {}).map(([good, required]) => ({
      destination: building, good: good as GoodId, target: required ?? 0, priority: 95,
    }));
  }
  if (building.status !== 'active') return [];
  const demands: Demand[] = [];

  for (const good of definition.acceptedInputs ?? []) {
    if (building.type === 'market') {
      demands.push({ destination: building, good, target: 45, priority: 100 });
    } else if (building.type === 'roadTerminal') {
      demands.push({ destination: building, good, target: definition.inputCapacity, priority: 80 });
    } else if (definition.farm) {
      demands.push({ destination: building, good, target: 3, priority: 60 });
    } else {
      const required = definition.recipe?.inputs[good] ?? 0;
      // Una planta sin insumos para ni un ciclo supera en prioridad a la
      // consolidación de exportaciones (80): la terminal puede esperar un
      // día, la cadena productiva no se alimenta sola. Sin esta jerarquía
      // los camiones acarrean excedentes eternamente mientras la planta
      // que debía transformarlos nunca arranca.
      const starving = stockAtDestination(building, good) + amount(building.reservedIn, good) < required;
      demands.push({ destination: building, good, target: required * 4, priority: starving ? 85 : 75 });
    }
  }
  return demands;
}

function createCandidate(
  vehicle: Vehicle,
  source: Building,
  demand: Demand,
  roads: Set<number>,
  priority = demand.priority,
): Candidate | null {
  if (source.id === demand.destination.id || source.status !== 'active' || source.access === null) return null;
  const available = amount(source.outputs, demand.good) - amount(source.reservedOut, demand.good);
  const space = destinationSpace(demand.destination, demand.good, demand.target);
  const desiredLoad = Math.min(vehicle.capacity, Math.floor(space));
  if (demand.destination.type === 'roadTerminal' && source.type !== 'warehouse') {
    const sourceCapacity = BUILDINGS[source.type].outputCapacity;
    const nearlyFull = sourceCapacity > 0 && amount(source.outputs, demand.good) >= sourceCapacity * 0.75;
    const minimumLoad = demand.good === 'coffee' || demand.good === 'cheese' ? 4 : desiredLoad;
    if (!nearlyFull && available < Math.min(desiredLoad, minimumLoad)) return null;
  }
  const quantity = Math.min(desiredLoad, Math.floor(available));
  if (quantity <= 0 || demand.destination.access === null) return null;

  const pathToSource = findRoadPath(roads, vehicle.location, source.access);
  const pathToDestination = findRoadPath(roads, source.access, demand.destination.access);
  if (!pathToSource || !pathToDestination) return null;

  return {
    vehicle, source, destination: demand.destination, good: demand.good, amount: quantity,
    pathToSource, pathToDestination,
    score: priority * 10000 - (pathToSource.length + pathToDestination.length) * 10 - source.id,
  };
}

function bestCandidate(state: GameState, vehicle: Vehicle, roads: Set<number>): Candidate | null {
  let best: Candidate | null = null;
  const consider = (candidate: Candidate | null): void => {
    if (candidate && (!best || candidate.score > best.score)) best = candidate;
  };

  for (const destination of state.buildings) {
    for (const demand of demandsFor(destination)) {
      if (destinationSpace(destination, demand.good, demand.target) <= 0) continue;
      for (const source of state.buildings) {
        consider(createCandidate(vehicle, source, demand, roads));
      }
    }
  }

  // Un almacén solo retira excedentes cuando la salida está cerca de saturarse.
  for (const warehouse of state.buildings) {
    if (warehouse.type !== 'warehouse' || warehouse.status !== 'active') continue;
    for (const source of state.buildings) {
      const definition = BUILDINGS[source.type];
      const output = definition.recipe?.output;
      if (!output || !definition.outputCapacity) continue;
      const stock = amount(source.outputs, output.good);
      if (stock < definition.outputCapacity * 0.75) continue;
      consider(createCandidate(vehicle, source, {
        destination: warehouse, good: output.good,
        target: definition.outputCapacity, priority: 15,
      }, roads));
    }
  }
  return best;
}

function assignTask(candidate: Candidate): void {
  const { vehicle, source, destination, good, amount: quantity } = candidate;
  add(source.reservedOut, good, quantity);
  add(destination.reservedIn, good, quantity);
  vehicle.task = { sourceId: source.id, destinationId: destination.id, good, amount: quantity };
  vehicle.route = makeRoute(candidate.pathToSource);
  vehicle.activity = candidate.pathToSource.length <= 1 ? 'loading' : 'toPickup';
  vehicle.timer = vehicle.activity === 'loading' ? 1 : 0;
}

function beginReturn(state: GameState, vehicle: Vehicle): void {
  const depot = getBuilding(state, vehicle.depotId);
  if (!depot || depot.access === null) {
    vehicle.activity = 'idle';
    return;
  }
  const path = findRoadPath(travelRoads(state), vehicle.location, depot.access);
  vehicle.route = makeRoute(path ?? [vehicle.location]);
  vehicle.activity = path && path.length > 1 ? 'returning' : 'idle';
}

function finishLoading(state: GameState, vehicle: Vehicle): void {
  const task = vehicle.task;
  if (!task) {
    beginReturn(state, vehicle);
    return;
  }
  const source = getBuilding(state, task.sourceId);
  const destination = getBuilding(state, task.destinationId);
  if (!source || !destination) {
    if (source) add(source.reservedOut, task.good, -task.amount);
    if (destination) add(destination.reservedIn, task.good, -task.amount);
    vehicle.task = null;
    beginReturn(state, vehicle);
    return;
  }

  const quantity = Math.min(task.amount, Math.max(0, Math.floor(amount(source.outputs, task.good))));
  add(source.outputs, task.good, -quantity);
  add(source.reservedOut, task.good, -task.amount);
  if (quantity < task.amount) add(destination.reservedIn, task.good, -(task.amount - quantity));
  task.amount = quantity;

  if (quantity <= 0 || source.access === null || destination.access === null) {
    if (quantity > 0) add(source.outputs, task.good, quantity);
    add(destination.reservedIn, task.good, -quantity);
    vehicle.task = null;
    beginReturn(state, vehicle);
    return;
  }

  const path = findRoadPath(travelRoads(state), source.access, destination.access);
  if (!path) {
    add(source.outputs, task.good, quantity);
    add(destination.reservedIn, task.good, -quantity);
    vehicle.task = null;
    beginReturn(state, vehicle);
    return;
  }

  vehicle.cargo = { good: task.good, amount: quantity };
  vehicle.route = makeRoute(path);
  vehicle.activity = path.length <= 1 ? 'unloading' : 'toDelivery';
  vehicle.timer = vehicle.activity === 'unloading' ? 1 : 0;
}

function finishUnloading(state: GameState, vehicle: Vehicle): void {
  const task = vehicle.task;
  const cargo = vehicle.cargo;
  if (!task || !cargo) {
    vehicle.task = null;
    vehicle.cargo = null;
    beginReturn(state, vehicle);
    return;
  }

  const destination = getBuilding(state, task.destinationId);
  if (destination) {
    add(usesOutputStorage(destination) ? destination.outputs : destination.inputs, cargo.good, cargo.amount);
    add(destination.reservedIn, task.good, -task.amount);
  } else {
    const source = getBuilding(state, task.sourceId);
    if (!source) {
      // Sin origen ni destino conservamos la carga a bordo para inspección manual.
      vehicle.task = null;
      beginReturn(state, vehicle);
      return;
    }
    add(source.outputs, cargo.good, cargo.amount);
  }
  vehicle.cargo = null;
  vehicle.task = null;
  beginReturn(state, vehicle);
}

function updateVehicle(state: GameState, vehicle: Vehicle): void {
  if (vehicle.activity === 'idle') return;
  if (vehicle.activity === 'loading') {
    vehicle.timer -= 1;
    if (vehicle.timer <= 0) finishLoading(state, vehicle);
    return;
  }
  if (vehicle.activity === 'unloading') {
    vehicle.timer -= 1;
    if (vehicle.timer <= 0) finishUnloading(state, vehicle);
    return;
  }

  const result = advanceRoute(vehicle.location, vehicle.route, 4);
  vehicle.location = result.location;
  if (!result.arrived) return;

  if (vehicle.activity === 'toPickup') {
    vehicle.activity = 'loading';
    vehicle.timer = 1;
  } else if (vehicle.activity === 'toDelivery') {
    vehicle.activity = 'unloading';
    vehicle.timer = 1;
  } else if (vehicle.activity === 'returning') {
    vehicle.activity = 'idle';
    vehicle.route = makeRoute([vehicle.location]);
  }
}

export function updateLogistics(state: GameState): void {
  const activeVehicles = new Set<number>();
  for (const depot of state.buildings) {
    if (depot.type !== 'transportDepot' || depot.status !== 'active') continue;
    const availableDrivers = presentWorkers(state, depot.id);
    state.vehicles
      .filter((vehicle) => vehicle.depotId === depot.id)
      .sort((a, b) => a.id - b.id)
      .slice(0, availableDrivers)
      .forEach((vehicle) => activeVehicles.add(vehicle.id));
  }

  for (const vehicle of state.vehicles) {
    if (activeVehicles.has(vehicle.id)) updateVehicle(state, vehicle);
  }

  // Durante la crecida del río las losetas del corredor quedan bloqueadas:
  // la red se filtra aquí y cada ruta nueva la respetará. Las rutas ya en
  // curso terminan su camino — estaban sobre el vado cuando subió el agua.
  const roads = new Set(travelRoads(state));
  for (const vehicle of state.vehicles) {
    if (vehicle.activity !== 'idle' || !activeVehicles.has(vehicle.id) || vehicle.cargo) continue;
    const candidate = bestCandidate(state, vehicle, roads);
    if (candidate) assignTask(candidate);
  }
}

export function cargoLabel(cargo: Cargo | null): string {
  return cargo ? `${cargo.good} × ${cargo.amount}` : 'Vacío';
}
