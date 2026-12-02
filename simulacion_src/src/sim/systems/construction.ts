import { BUILDINGS, GOODS, TRUCK_CAPACITY } from '../../data/definitions';
import { amount } from '../goods';
import { addEvent, constructionWorkers } from '../helpers';
import type { Building, GameState, GoodId } from '../types';

function materialShortages(site: Building): string[] {
  const materials = BUILDINGS[site.type].materials ?? {};
  return Object.entries(materials)
    .filter(([good, required]) => amount(site.inputs, good as GoodId) < (required ?? 0))
    .map(([good, required]) => `${GOODS[good as GoodId].name.toLowerCase()} ${amount(site.inputs, good as GoodId)}/${required}`);
}

export function updateConstruction(state: GameState): void {
  for (const site of state.buildings) {
    if (site.status !== 'blueprint') continue;
    const shortages = materialShortages(site);
    if (shortages.length > 0) {
      site.alert = `Faltan materiales: ${shortages.join(', ')}`;
      continue;
    }
    const workers = constructionWorkers(state, site.id);
    if (workers > 0) {
      site.construction += workers;
      site.alert = `Obra en curso · ${workers} ${workers === 1 ? 'obrero' : 'obreros'}`;
    } else {
      site.alert = site.access === null ? 'Sin acceso por carretera' : 'Esperando obreros en la obra';
    }

    if (site.construction >= BUILDINGS[site.type].construction) {
      site.status = 'active';
      site.construction = BUILDINGS[site.type].construction;
      site.alert = 'Sin novedades';
      if (BUILDINGS[site.type].trucks > 0) {
        // La creación comparte el mismo camino que los edificios iniciales.
        createOperationalVehicles(state, site.id);
      }
      site.inputs = {};
      addEvent(state, `${BUILDINGS[site.type].name}: construcción terminada.`, 'success');
    }
  }
}

function createOperationalVehicles(state: GameState, depotId: number): void {
  const depot = state.buildings.find((building) => building.id === depotId);
  if (!depot) return;
  const existing = state.vehicles.filter((vehicle) => vehicle.depotId === depotId).length;
  for (let index = existing; index < BUILDINGS[depot.type].trucks; index += 1) {
    state.vehicles.push({
      id: state.nextIds.vehicle++, depotId, activity: 'idle', location: depot.access ?? 0,
      route: { path: depot.access === null ? [] : [depot.access], segment: 0, progress: 0 },
      capacity: TRUCK_CAPACITY, timer: 0, cargo: null, task: null,
    });
  }
}
