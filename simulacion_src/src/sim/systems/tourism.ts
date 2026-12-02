import { BUILDINGS } from '../../data/definitions';
import { add, amount } from '../goods';
import { addEvent, addLedger } from '../helpers';
import type { GameState } from '../types';

/* Cadena de turismo: la única que no exporta bultos — exporta
   experiencias y cobra en la puerta. El flujo completo:

     atractivos (Cristo Rey, zoo, teatro) → llegan visitantes
     hotel → los visitantes pernoctan (sin camas, pasan de largo)
     restaurante → los visitantes comen y consumen la despensa local

   Es la lección económica espejo de las cadenas agroindustriales:
   allá el valor está en transformar materia prima; acá en retener
   al visitante una noche más. Un turista de paso deja propina;
   un turista alojado deja estadía, cena y desayuno.

   Todo corre en la corrida de medianoche: llegadas, salidas y la
   liquidación de la noche anterior. Los visitantes son un stock
   abstracto — no agentes — porque lo que importa es la economía,
   no la simulación peatonal. */

const STAY_DAYS = 3;
const NIGHTLY_RATE = 14;       // lo que deja un visitante alojado por noche
const MEAL_RATE = 8;           // lo que deja en restaurante por noche

function activeAttractionPoints(state: GameState): number {
  let points = 0;
  for (const building of state.buildings) {
    if (building.status !== 'active') continue;
    points += BUILDINGS[building.type].attraction ?? 0;
  }
  return points;
}

function totalBeds(state: GameState): number {
  let beds = 0;
  for (const building of state.buildings) {
    if (building.status !== 'active') continue;
    beds += BUILDINGS[building.type].beds ?? 0;
  }
  return beds;
}

function updateArrivals(state: GameState): void {
  state.tourism ??= { visitors: 0 };
  const attraction = activeAttractionPoints(state);
  if (attraction === 0) {
    state.tourism.visitors = 0;
    return;
  }

  // Demanda: puntos de atractivo filtrados por la reputación de la
  // ciudad — con hambruna nadie recomienda el viaje.
  const reputation = (state.stats.foodSatisfaction ?? 100) >= 70 ? 1 : 0.4;
  const arrivals = Math.max(1, Math.round(attraction * reputation / 2));

  // Rotación: los visitantes se quedan STAY_DAYS días de promedio,
  // así que el stock tiende a llegadas × permanencia.
  const demandStock = arrivals * STAY_DAYS;

  // Sin camas los visitantes no pernoctan: quedan los de paso,
  // que gastan una fracción mínima y se van el mismo día.
  const beds = totalBeds(state);
  const capacity = beds > 0 ? beds : 2;
  const target = Math.min(demandStock, capacity);

  const current = state.tourism.visitors;
  if (current < target) {
    const arrived = Math.min(target - current, arrivals);
    state.tourism.visitors = current + arrived;
    if (arrived > 0 && state.tick % 24 === 0) {
      addEvent(state, `Llegaron ${arrived} visitantes al Distrito${beds === 0 ? ' — pasan de largo: no hay hotel' : ''}.`, 'info');
    }
  } else if (current > target) {
    state.tourism.visitors = Math.max(target, current - Math.ceil(current / STAY_DAYS));
  }
}

function settleNight(state: GameState): void {
  const visitors = state.tourism?.visitors ?? 0;
  if (visitors <= 0) return;

  // Hoteles: la nómina de la noche, repartida por camas ocupadas.
  const hotels = state.buildings.filter((building) =>
    building.type === 'hotel' && building.status === 'active');
  const beds = totalBeds(state);
  if (beds > 0) {
    let lodging = 0;
    for (const hotel of hotels) {
      const share = Math.min(visitors, Math.round(visitors * (BUILDINGS.hotel.beds ?? 0) / beds));
      lodging += share * NIGHTLY_RATE;
      hotel.alert = share > 0
        ? `${share} huéspedes esta noche`
        : 'Sin huéspedes — ¿hay atractivos que los traigan?';
    }
    if (lodging > 0) {
      addLedger(state, 'tourism', lodging, `Hospedaje de ${visitors} visitantes`);
    }
  }

  // Restaurantes: comen los visitantes si hay despensa. Una noche de
  // servicio consume 2 maíz + 1 queso o pulpa — el eslabón que conecta
  // el turismo con las cadenas agroindustriales.
  const restaurants = state.buildings.filter((building) =>
    building.type === 'restaurant' && building.status === 'active');
  for (const restaurant of restaurants) {
    const hasMaize = amount(restaurant.inputs, 'maize') >= 2;
    const hasProtein = amount(restaurant.inputs, 'cheese') >= 1 || amount(restaurant.inputs, 'fruitPulp') >= 1;
    if (!hasMaize || !hasProtein) {
      restaurant.alert = 'Sin despensa: necesita maíz y queso o pulpa';
      continue;
    }
    add(restaurant.inputs, 'maize', -2);
    if (amount(restaurant.inputs, 'cheese') >= 1) add(restaurant.inputs, 'cheese', -1);
    else add(restaurant.inputs, 'fruitPulp', -1);
    const diners = Math.ceil(visitors / Math.max(1, restaurants.length) * 0.6);
    if (diners > 0) {
      addLedger(state, 'tourism', diners * MEAL_RATE, `Servicio de restaurante (${diners} comensales)`);
      restaurant.alert = `${diners} comensales esta noche`;
    }
  }
}

export function updateTourism(state: GameState): void {
  if (state.gameOver) return;
  state.tourism ??= { visitors: 0 };
  updateArrivals(state);
  // La liquidación corre una vez por noche, a medianoche.
  if (state.tick % 24 === 0) settleNight(state);
}
