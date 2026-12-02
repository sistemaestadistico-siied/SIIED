import { exitNear } from './map';
import { BUILDINGS } from '../data/definitions';
import { amount } from './goods';
import type { Building, GameEvent, GameState, GoodId, LedgerEntry } from './types';

export function getBuilding(state: GameState, id: number | null): Building | undefined {
  if (id === null) return undefined;
  return state.buildings.find((building) => building.id === id);
}

export function presentWorkers(state: GameState, buildingId: number): number {
  const building = getBuilding(state, buildingId);
  if (!building) return 0;
  return building.workers.filter((workerId) => {
    const citizen = state.citizens[workerId - 1];
    return citizen?.activity === 'work' && citizen.destinationId === buildingId;
  }).length;
}

export function constructionWorkers(state: GameState, siteId: number): number {
  return state.citizens.filter((citizen) => {
    if (citizen.activity !== 'work' || citizen.destinationId !== siteId || citizen.jobId === null) return false;
    const office = getBuilding(state, citizen.jobId);
    return office?.status === 'active' && BUILDINGS[office.type].builder === true;
  }).length;
}

export function siteNeedsMaterials(building: Building): boolean {
  const materials = BUILDINGS[building.type].materials ?? {};
  return Object.entries(materials).some(([good, required]) =>
    amount(building.inputs, good as GoodId) < (required ?? 0));
}

export function addEvent(state: GameState, message: string, tone: GameEvent['tone'] = 'info'): void {
  state.events.unshift({ id: state.nextIds.event++, tick: state.tick, message, tone });
  if (state.events.length > 40) state.events.length = 40;
}

export function addLedger(
  state: GameState,
  category: LedgerEntry['category'],
  amountValue: number,
  description: string,
): void {
  state.money += amountValue;
  state.ledger.unshift({
    id: state.nextIds.ledger++, tick: state.tick, category, amount: amountValue, description,
  });
  if (state.ledger.length > 200) state.ledger.length = 200;
}

export function formatDate(tick: number): string {
  const day = Math.floor(tick / 24) + 1;
  const hour = tick % 24;
  return `Día ${day} · ${String(hour).padStart(2, '0')}:00`;
}

/** Huella efectiva según la orientación: giros impares intercambian ancho×fondo. */
export function dimsFor(definition: { width: number; depth: number }, facing = 0): { width: number; depth: number } {
  return facing % 2
    ? { width: definition.depth, depth: definition.width }
    : { width: definition.width, depth: definition.depth };
}

/** Salida que sirve un edificio-terminal (por proximidad a la salida). */
export function terminalExit(building: { type: string; x: number; z: number }) {
  if (building.type !== 'roadTerminal') return null;
  return exitNear(building.x, building.z);
}
