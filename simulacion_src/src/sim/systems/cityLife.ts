import { BUILDINGS } from '../../data/definitions';
import { addEvent } from '../helpers';
import { makeRoute } from '../routing';
import { tileIndex } from '../map';
import type { GameState, MilestoneId } from '../types';

/* Vida urbana: la ciudad es un organismo que crece, celebra y quiebra.
   Tres mecánicas de ciclo largo, todas evaluadas en la corrida de
   medianoche para que el jugador las lea como "el resumen del día":

   - Inmigración: llega gente cuando hay vivienda libre, alimento
     cubierto y empleo disponible. Es la única fuente de crecimiento —
     sin ella la población inicial es un techo permanente.
   - Hitos de escala: aldea → villa → ciudad → metrópoli según la
     población. Se logran una sola vez y quedan en el estado.
   - Quiebra: cinco días consecutivos con tesorería negativa cierran
     la partida. El margen permite una mala racha, no la inviabilidad. */

export interface MilestoneRule {
  id: MilestoneId;
  population: number;
  name: string;
  grant: number;
  message: string;
}

export const MILESTONES: MilestoneRule[] = [
  { id: 'aldea', population: 1, name: 'Aldea', grant: 0, message: '' },
  { id: 'villa', population: 64, name: 'Villa', grant: 1500, message: 'El Distrito ya es una Villa: la junta comercial reconoce el crecimiento con un estímulo.' },
  { id: 'ciudad', population: 128, name: 'Ciudad', grant: 4000, message: 'El Distrito alcanza categoría de Ciudad. La noticia corre por el Valle y llega inversión.' },
  { id: 'metropoli', population: 256, name: 'Metrópoli', grant: 10000, message: 'Metrópoli del suroccidente: el Distrito dejó de ser un experimento para convertirse en referencia.' },
];

export function cityTier(population: number): MilestoneRule {
  let tier = MILESTONES[0];
  for (const rule of MILESTONES) if (population >= rule.population) tier = rule;
  return tier;
}

function housingVacancy(state: GameState): number {
  let vacant = 0;
  for (const building of state.buildings) {
    const definition = BUILDINGS[building.type];
    if (building.status === 'blueprint' || definition.housing === 0) continue;
    const occupants = state.citizens.filter((citizen) => citizen.homeId === building.id).length;
    vacant += Math.max(0, definition.housing - occupants);
  }
  return vacant;
}

function jobVacancies(state: GameState): number {
  let vacant = 0;
  for (const building of state.buildings) {
    if (building.status !== 'active' || building.access === null) continue;
    vacant += Math.max(0, BUILDINGS[building.type].jobs - building.workers.length);
  }
  return vacant;
}

function updateImmigration(state: GameState): void {
  const vacant = housingVacancy(state);
  if (vacant <= 0) return;
  if ((state.stats.foodSatisfaction ?? 100) < 70) return;
  // La gente migra por trabajo: sin plazas libres no llega nadie,
  // aunque haya casa — como en el Valle real.
  if (jobVacancies(state) <= 0) return;

  // Ritmo: hasta 2 llegadas por día, escaso al principio para que
  // montar alojamiento siga siendo una decisión y no un trámite.
  const arrivals = Math.min(2, vacant);
  const entry = state.buildings.find((building) => building.type === 'roadTerminal');
  for (let index = 0; index < arrivals; index += 1) {
    const number = state.nextIds.citizen;
    state.citizens.push({
      id: state.nextIds.citizen++,
      name: `Habitante ${String(number).padStart(2, '0')}`,
      homeId: null, jobId: null, activity: 'home',
      location: entry?.access ?? tileIndex(3, 38),
      destinationId: null,
      route: makeRoute([entry?.access ?? tileIndex(3, 38)]),
      food: 100,
    });
  }
  addEvent(state, `Llegaron ${arrivals} personas al Distrito buscando trabajo.`, 'success');
}

function updateMilestones(state: GameState): void {
  const achieved = state.milestones ??= [];
  const tier = cityTier(state.citizens.length);
  if (tier.id === 'aldea' || achieved.includes(tier.id)) return;
  achieved.push(tier.id);
  if (tier.grant > 0) state.money += tier.grant;
  addEvent(state, `${tier.message}${tier.grant > 0 ? ` (+$${tier.grant.toLocaleString('es-CO')})` : ''}`, 'success');
}

function updateSolvency(state: GameState): void {
  if (state.gameOver) return;
  const stats = state.stats;
  stats.negativeDays ??= 0;
  if (state.money < 0) {
    stats.negativeDays += 1;
    const remaining = 5 - stats.negativeDays;
    if (remaining > 0) {
      addEvent(state, `Tesorería en rojo: quedan ${remaining} día(s) antes de la quiebra.`, 'warning');
    }
  } else {
    stats.negativeDays = 0;
  }
  if (stats.negativeDays >= 5) {
    state.gameOver = {
      reason: 'La tesorería del Distrito estuvo cinco días en rojo. Los acreedores embargaron la administración.',
      tick: state.tick,
    };
    state.speed = 0;
    addEvent(state, 'QUIEBRA: la administración del Distrito fue embargada.', 'warning');
  }
}

/** Corrida de medianoche: crece, celebra o quiebra — una vez por día. */
export function updateCityLife(state: GameState): void {
  if (state.gameOver) return;
  if (state.tick % 24 !== 0) return;
  updateImmigration(state);
  updateMilestones(state);
  updateSolvency(state);
}
