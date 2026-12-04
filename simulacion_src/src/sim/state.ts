import { BUILDINGS, CONTRACT, TRUCK_CAPACITY } from '../data/definitions';
import { tileIndex, inBounds, VALLEY_MAP, MAP_HEIGHT } from './map';
import { refreshAccess } from './routing';
import type { Building, BuildingType, GameState, Vehicle, Zone } from './types';

export function createBuilding(state: GameState, type: BuildingType, x: number, z: number, active = false, facing = 0): Building {
  const building: Building = {
    id: state.nextIds.building++, type, x, z, facing,
    status: active ? 'active' : 'blueprint',
    construction: active ? BUILDINGS[type].construction : 0,
    workers: [], inputs: {}, outputs: {}, reservedIn: {}, reservedOut: {},
    cycle: { active: false, progress: 0, fertilized: false },
    budget: 1, access: null,
    alert: active ? 'Sin novedades' : 'Esperando obreros',
  };
  state.buildings.push(building);

  if (active && BUILDINGS[type].trucks > 0) {
    for (let index = 0; index < BUILDINGS[type].trucks; index += 1) {
      state.vehicles.push(createVehicle(state, building.id));
    }
  }
  return building;
}

function createVehicle(state: GameState, depotId: number): Vehicle {
  return {
    id: state.nextIds.vehicle++, depotId, activity: 'idle', location: 0,
    route: { path: [], segment: 0, progress: 0 }, capacity: TRUCK_CAPACITY, timer: 0,
    cargo: null, task: null,
  };
}

export function createInitialState(): GameState {
  const state: GameState = {
    version: 1,
    tick: 0,
    speed: 1,
    money: 25000,
    nextIds: { building: 1, citizen: 1, vehicle: 1, shipment: 1, event: 1, ledger: 1 },
    roads: [], buildings: [], citizens: [], vehicles: [], shipments: [],
    zoning: {},
    contract: {
      status: 'available', good: 'sugar', target: CONTRACT.target,
      progress: 0, deadline: 0, reward: CONTRACT.reward, durationDays: CONTRACT.durationDays,
    },
    events: [], ledger: [],
    stats: {
      exported: {}, imported: {}, foodSatisfaction: 100,
      lastDailyBalance: 0, totalConstruction: 0, negativeDays: 0,
    },
    rng: 882023,
    disastersEnabled: true,
    gameOver: null,
    milestones: [],
    effects: [],
  };

  // Corredor a Buenaventura (oeste), puente sobre el río y troncal paralela al río.
  // Anclado al paso occidental escalado (z42) — el río corre cerca de x66.
  for (let x = 2; x <= 90; x += 1) state.roads.push(tileIndex(x, 42));
  for (let z = 3; z <= 79; z += 1) state.roads.push(tileIndex(57, z));
  state.roads = [...new Set(state.roads)];

  // Plan POT inicial: el casco heredado llega ya clasificado y legal.
  const seed = (x0: number, z0: number, x1: number, z1: number, zone: Zone) => {
    for (let zz = z0; zz <= z1; zz += 1) {
      for (let xx = x0; xx <= x1; xx += 1) {
        if (inBounds(xx, zz) && VALLEY_MAP.tiles[tileIndex(xx, zz)].terrain !== 'water') {
          state.zoning[tileIndex(xx, zz)] = zone;
        }
      }
    }
  };
  // Corredor comercial a lo largo de la vía (terminal, mercado, gobierno).
  seed(2, 38, 17, 45, 'comercial');
  // Casco residencial: cubre las cuatro casas (x22-35, z43-44).
  seed(18, 38, 36, 45, 'residencial');
  // Patio industrial: alrededor del depósito de transporte y hacia el
  // oriente — debe quedar espacio libre contiguo para el primer ingenio,
  // o el tutorial se rompe antes de empezar (x24-33, z38-41).
  seed(24, 38, 35, 41, 'industrial');
  seed(4, 46, 20, 58, 'rural');
  seed(21, 46, 37, 58, 'rural');
  seed(4, 47, 9, 56, 'verde');
  seed(10, 47, 16, 54, 'verde');
  for (let zz = 0; zz < MAP_HEIGHT; zz += 1) {
    const rx = VALLEY_MAP.river[zz].x;
    // El cauce es fraccional: se itera la columna entera equivalente a
    // riverCorridor (|ix - rx| <= 2).
    for (let xx = Math.ceil(rx - 3.4); xx <= Math.floor(rx + 3.4); xx += 1) {
      if (inBounds(xx, zz) && VALLEY_MAP.tiles[tileIndex(xx, zz)].terrain !== 'water') {
        state.zoning[tileIndex(xx, zz)] = 'verde';
      }
    }
  }

  const terminal = createBuilding(state, 'roadTerminal', 3, 40, true);
  createBuilding(state, 'market', 12, 40, true).inputs.maize = 24;
  createBuilding(state, 'admin', 16, 40, true);
  createBuilding(state, 'constructionOffice', 22, 40, true);
  createBuilding(state, 'transportDepot', 26, 40, true);
  createBuilding(state, 'house', 22, 43, true);
  createBuilding(state, 'house', 26, 43, true);
  createBuilding(state, 'house', 30, 43, true);
  createBuilding(state, 'house', 34, 43, true);

  refreshAccess(state.buildings, state.roads);
  for (const vehicle of state.vehicles) {
    const depot = state.buildings.find((building) => building.id === vehicle.depotId);
    vehicle.location = depot?.access ?? tileIndex(40, 38);
    vehicle.route.path = [vehicle.location];
  }

  for (let index = 0; index < 32; index += 1) {
    state.citizens.push({
      id: state.nextIds.citizen++, name: `Habitante ${String(index + 1).padStart(2, '0')}`,
      homeId: null, jobId: null, activity: 'home', location: terminal.access ?? tileIndex(3, 38),
      destinationId: null, route: { path: [], segment: 0, progress: 0 }, food: 100,
    });
  }

  state.events.push({
    id: state.nextIds.event++, tick: 0, tone: 'info',
    message: 'El Distrito está listo. Construya caña y un ingenio para iniciar la exportación.',
  });
  return state;
}
