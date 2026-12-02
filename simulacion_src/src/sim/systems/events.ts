import { addEvent } from '../helpers';
import { MAP_WIDTH, VALLEY_MAP, tileIndex } from '../map';
import type { ActiveEffect, GameState } from '../types';

/* Eventos de ciudad: azar con memoria. La semilla LCG viaja en el
   estado de la partida — guardar y recargar no cambia el futuro,
   y dos jugadores con la misma partida ven la misma historia.

   Cada evento deja un efecto temporal que otros sistemas respetan:
   - production.ts: cropPlague/heavyWinter reducen la eficiencia.
   - trade.ts: portClosed detiene los convoyes a Buenaventura.

   El azar caleño no es genérico: la plaga de la caña, el invierno
   fuerte del Pacífico y el cierre del puerto son historia económica
   real del Valle, no decoración. */

export interface RandomEventDef {
  kind: ActiveEffect['kind'];
  /** Probabilidad por día (corrida de medianoche). */
  chancePerDay: number;
  /** Duración del efecto en días. */
  durationDays: number;
  message: string;
  /** El evento solo tiene sentido si se cumple esto en la partida. */
  applies: (state: GameState) => boolean;
}

/** LCG clásico — 32 bits, sin dependencias, perfectamente serializable. */
export function nextRandom(state: GameState): number {
  state.rng = ((state.rng ?? 882023) * 1664525 + 1013904223) >>> 0;
  return state.rng / 0xffffffff;
}

export const RANDOM_EVENTS: RandomEventDef[] = [
  {
    kind: 'cropPlague',
    chancePerDay: 0.025,
    durationDays: 6,
    message: 'Plaga en los cultivos: la cosecha rinde a la mitad durante unos días. El Valle ya vivió esto con la caña en los años de crisis.',
    applies: (state) => state.buildings.some((building) => {
      const farmy = building.status === 'active'
        && (building.type === 'sugarcaneFarm' || building.type === 'maizeFarm' || building.type === 'coffeeFarm');
      return farmy;
    }),
  },
  {
    kind: 'portClosed',
    chancePerDay: 0.02,
    durationDays: 4,
    message: 'Cierre del puerto de Buenaventura por paro: no salen convoyes hasta que se reabra. La mercancía se acumula en la terminal.',
    applies: (state) => state.buildings.some((building) => building.type === 'roadTerminal' && building.status === 'active'),
  },
  {
    kind: 'riverFlood',
    chancePerDay: 0.018,
    durationDays: 3,
    message: 'Crecida del río: los vados quedaron bajo el agua y el jarillón no da abasto. No hay paso entre orillas — la lógica norte/sur del valle se hace sentir.',
    applies: (state) => state.roads.length > 0,
  },
  {
    kind: 'heavyWinter',
    chancePerDay: 0.03,
    durationDays: 5,
    message: 'Invierno fuerte del Pacífico: las lluvias lentas reducen el rendimiento de todos los cultivos.',
    applies: (state) => state.buildings.some((building) => {
      const farmy = building.status === 'active'
        && (building.type === 'sugarcaneFarm' || building.type === 'maizeFarm' || building.type === 'coffeeFarm' || building.type === 'cattleRanch');
      return farmy;
    }),
  },
];

/** Multiplicador de eficiencia agrícola vigente según los efectos activos. */
export function farmEfficiencyFactor(state: GameState): number {
  let factor = 1;
  for (const effect of state.effects ?? []) {
    if (effect.kind === 'cropPlague') factor *= 0.5;
    if (effect.kind === 'heavyWinter') factor *= 0.65;
  }
  return factor;
}

/** ¿Está cerrado el puerto de Buenaventura en este tick? */
export function isPortClosed(state: GameState): boolean {
  return (state.effects ?? []).some((effect) => effect.kind === 'portClosed');
}

/** ¿Aprieta el invierno fuerte en este tick? */
export function isWinter(state: GameState): boolean {
  return (state.effects ?? []).some((effect) => effect.kind === 'heavyWinter');
}

/** ¿Hay crecida del río en este tick? */
export function isRiverFlooding(state: GameState): boolean {
  return (state.effects ?? []).some((effect) => effect.kind === 'riverFlood');
}

/** Losetas del corredor del río: el agua se lleva cualquier vado
    que las cruce. El corredor se calcula una vez por la geometría
    del cauce — el río no cambia de sitio en una partida. */
function riverCrossingTiles(): Set<number> {
  const tiles = new Set<number>();
  for (let z = 0; z < VALLEY_MAP.river.length; z += 1) {
    const riverX = VALLEY_MAP.river[z].x;
    for (let dx = -2; dx <= 2; dx += 1) {
      const x = Math.round(riverX) + dx;
      if (x >= 0 && x < MAP_WIDTH) tiles.add(tileIndex(x, z));
    }
  }
  return tiles;
}
let cachedCrossings: Set<number> | null = null;

/** Red vial transitable en este tick: durante la crecida las losetas
    del corredor quedan bloqueadas y las orillas se incomunican.
    Devuelve las vías intactas si no hay crecida — mismo array, sin copia. */
export function travelRoads(state: GameState): number[] {
  if (!isRiverFlooding(state)) return state.roads;
  cachedCrossings ??= riverCrossingTiles();
  return state.roads.filter((index) => !cachedCrossings!.has(index));
}

export function updateRandomEvents(state: GameState): void {
  if (state.gameOver) return;
  state.effects ??= [];

  // Expiración primero: el efecto termina y se nota en el feed.
  for (let index = state.effects.length - 1; index >= 0; index -= 1) {
    if (state.tick >= state.effects[index].untilTick) {
      const expired = state.effects.splice(index, 1)[0];
      const message = expired.kind === 'portClosed'
        ? 'El puerto de Buenaventura reabre: vuelven a salir los convoyes.'
        : expired.kind === 'cropPlague'
          ? 'La plaga cedió: los cultivos vuelven a rendir normalmente.'
          : expired.kind === 'riverFlood'
            ? 'El río volvió a su cauce: los vados entre orillas vuelven a abrir.'
            : 'Escampó: termina el invierno fuerte.';
      addEvent(state, message, 'success');
    }
  }

  // El azar solo corre en la corrida de medianoche: una decisión por día.
  if (state.tick % 24 !== 0) return;
  // Los desastres son opción de dificultad — y los primeros días son de
  // gracia: una plaga sobre una ciudad que aún no tiene nada no es drama,
  // es trampa.
  if (state.disastersEnabled === false) return;
  if (state.tick < 24 * 5) return;
  for (const def of RANDOM_EVENTS) {
    if (!def.applies(state)) continue;
    if (state.effects.some((effect) => effect.kind === def.kind)) continue;
    if (nextRandom(state) >= def.chancePerDay) continue;
    state.effects.push({ kind: def.kind, untilTick: state.tick + def.durationDays * 24 });
    addEvent(state, def.message, 'warning');
    break; // un solo golpe por día — la tragedia simultánea no es drama, es diseño flojo
  }
}
