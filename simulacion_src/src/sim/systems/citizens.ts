import { BUILDINGS } from '../../data/definitions';
import { getBuilding, siteNeedsMaterials } from '../helpers';
import { MAP_WIDTH } from '../map';
import { advanceRoute, findRoadPath, makeRoute } from '../routing';
import { travelRoads } from './events';
import type { Building, Citizen, GameState } from '../types';

function distanceBetweenBuildings(a: Building | undefined, b: Building | undefined): number {
  if (!a || !b) return 1000;
  return Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
}

function distanceToTile(citizen: Citizen, building: Building): number {
  const x = citizen.location % MAP_WIDTH;
  const z = Math.floor(citizen.location / MAP_WIDTH);
  return Math.abs(x - building.x) + Math.abs(z - building.z);
}

export function syncPopulation(state: GameState): void {
  for (const building of state.buildings) building.workers = [];

  for (const citizen of state.citizens) {
    const home = getBuilding(state, citizen.homeId);
    if (citizen.homeId !== null && (!home || home.status === 'blueprint' || BUILDINGS[home.type].housing === 0)) {
      citizen.homeId = null;
    }
    const job = getBuilding(state, citizen.jobId);
    if (citizen.jobId !== null && (!job || job.status === 'blueprint')) citizen.jobId = null;
  }

  for (const house of state.buildings) {
    if (house.status === 'blueprint' || BUILDINGS[house.type].housing === 0) continue;
    const capacity = BUILDINGS[house.type].housing;
    let occupants = state.citizens.filter((citizen) => citizen.homeId === house.id).length;
    for (const citizen of state.citizens) {
      if (occupants >= capacity) break;
      if (citizen.homeId !== null) continue;
      citizen.homeId = house.id;
      citizen.location = house.access ?? citizen.location;
      citizen.route = makeRoute([citizen.location]);
      occupants += 1;
    }
  }

  for (const citizen of state.citizens) {
    if (citizen.jobId !== null) getBuilding(state, citizen.jobId)?.workers.push(citizen.id);
  }

  for (const workplace of state.buildings) {
    const definition = BUILDINGS[workplace.type];
    if (workplace.status !== 'active' || workplace.access === null) continue;
    const missing = definition.jobs - workplace.workers.length;
    if (missing <= 0) continue;

    const candidates = state.citizens
      .filter((citizen) => citizen.jobId === null && citizen.homeId !== null)
      .sort((a, b) => {
        const homeA = getBuilding(state, a.homeId);
        const homeB = getBuilding(state, b.homeId);
        return distanceBetweenBuildings(homeA, workplace) - distanceBetweenBuildings(homeB, workplace) || a.id - b.id;
      });

    for (const citizen of candidates.slice(0, missing)) {
      citizen.jobId = workplace.id;
      workplace.workers.push(citizen.id);
    }
  }
}

function commute(state: GameState, citizen: Citizen, destination: Building, activity: 'toWork' | 'toHome'): boolean {
  if (destination.access === null) return false;
  const path = findRoadPath(travelRoads(state), citizen.location, destination.access);
  if (!path) return false;
  citizen.destinationId = destination.id;
  citizen.route = makeRoute(path);
  if (path.length === 1) {
    citizen.activity = activity === 'toWork' ? 'work' : 'home';
    if (activity === 'toHome') citizen.destinationId = null;
  } else {
    citizen.activity = activity;
  }
  return true;
}

function chooseConstructionSite(state: GameState, citizen: Citizen): Building | undefined {
  return state.buildings
    .filter((building) => building.status === 'blueprint' && building.access !== null && !siteNeedsMaterials(building))
    .sort((a, b) => distanceToTile(citizen, a) - distanceToTile(citizen, b) || a.id - b.id)[0];
}

function goHome(state: GameState, citizen: Citizen): void {
  const home = getBuilding(state, citizen.homeId);
  if (!home || !commute(state, citizen, home, 'toHome')) {
    citizen.activity = 'home';
    citizen.destinationId = null;
    citizen.route = makeRoute([citizen.location]);
  }
}

function goToWork(state: GameState, citizen: Citizen): void {
  const workplace = getBuilding(state, citizen.jobId);
  if (!workplace || workplace.status !== 'active') return;
  const destination = BUILDINGS[workplace.type].builder
    ? chooseConstructionSite(state, citizen) ?? workplace
    : workplace;
  commute(state, citizen, destination, 'toWork');
}

export function updateCitizens(state: GameState): void {
  const hour = state.tick % 24;

  for (const citizen of state.citizens) {
    if (hour >= 18 || hour < 6) {
      if (citizen.activity === 'work' || citizen.activity === 'toWork') goHome(state, citizen);
    } else if (citizen.activity === 'home' && citizen.jobId !== null) {
      goToWork(state, citizen);
    }

    if (citizen.activity === 'toWork' || citizen.activity === 'toHome') {
      // 6 losetas/tick: el traslado abstrae transporte (bus, bici, moto),
      // no solo caminata. La velocidad escala con el valle: al ampliar el
      // mapa ×1.5 la orilla oriental volvió a quedar inhabitable a 4/tick
      // (ida y vuelta imposible dentro de la jornada) — mismo criterio que
      // la corrección original de 2→4.
      const result = advanceRoute(citizen.location, citizen.route, 6);
      citizen.location = result.location;
      if (result.arrived) {
        if (citizen.activity === 'toWork') {
          citizen.activity = 'work';
        } else {
          citizen.activity = 'home';
          citizen.destinationId = null;
        }
      }
    }

    if (citizen.activity === 'work' && hour >= 6 && hour < 18) {
      const destination = getBuilding(state, citizen.destinationId);
      const workplace = getBuilding(state, citizen.jobId);
      if (!workplace || workplace.status !== 'active') {
        goHome(state, citizen);
      } else if (BUILDINGS[workplace.type].builder) {
        if (destination?.status !== 'blueprint' || (destination && siteNeedsMaterials(destination))) {
          goToWork(state, citizen);
        }
      } else if (!destination || destination.status !== 'active') {
        goHome(state, citizen);
      }
    }
  }
}
