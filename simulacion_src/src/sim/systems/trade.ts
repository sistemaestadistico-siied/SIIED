import { BUILDINGS, GOODS } from '../../data/definitions';
import { add, amount, total } from '../goods';
import { addEvent, addLedger, presentWorkers } from '../helpers';
import { isPortClosed } from './events';
import type { Cargo, GameState, GoodId, Shipment } from '../types';

const EXPORT_PRIORITY: GoodId[] = [
  'roastedCoffee', 'sweets', 'coffee', 'cheese', 'fruitPulp', 'sugar', 'planks', 'panela',
];
const EXPORT_CAPACITY = 24;

function activeTerminal(state: GameState) {
  return state.buildings.find((building) => building.type === 'roadTerminal' && building.status === 'active');
}

function completeExport(state: GameState, shipment: Shipment): void {
  addLedger(state, 'export', shipment.value, `Exportación a ${shipment.destination}`);
  for (const cargo of shipment.cargo) {
    add(state.stats.exported, cargo.good, cargo.amount);
    if (state.contract.status === 'active' && cargo.good === state.contract.good) {
      state.contract.progress = Math.min(state.contract.target, state.contract.progress + cargo.amount);
    }
  }
  addEvent(state, `Exportación recibida en ${shipment.destination}: +$${shipment.value.toLocaleString('es-CO')}.`, 'success');

  if (state.contract.status === 'active' && state.contract.progress >= state.contract.target) {
    state.contract.status = 'completed';
    addLedger(state, 'contract', state.contract.reward, `Contrato de ${GOODS[state.contract.good].name.toLowerCase()} del Distrito`);
    addEvent(state, `Contrato cumplido. Prima recibida: $${state.contract.reward.toLocaleString('es-CO')}.`, 'success');
  }
}

function completeImport(state: GameState, shipment: Shipment): boolean {
  const terminal = activeTerminal(state);
  if (!terminal) return false;
  const quantity = shipment.cargo.reduce((sum, cargo) => sum + cargo.amount, 0);
  const capacity = BUILDINGS.roadTerminal.outputCapacity - total(terminal.outputs);
  if (quantity > capacity) return false;

  for (const cargo of shipment.cargo) {
    add(terminal.outputs, cargo.good, cargo.amount);
    add(state.stats.imported, cargo.good, cargo.amount);
  }
  addEvent(state, `Importación disponible en la terminal: ${quantity} sacos de fertilizante.`, 'success');
  return true;
}

function dispatchExport(state: GameState): void {
  const terminal = activeTerminal(state);
  if (!terminal || terminal.access === null) return;
  if (isPortClosed(state)) {
    terminal.alert = 'Puerto cerrado por paro: la mercancía espera en la terminal';
    return;
  }
  if (presentWorkers(state, terminal.id) === 0) {
    terminal.alert = 'La salida diaria espera personal en la terminal';
    return;
  }

  let remaining = EXPORT_CAPACITY;
  const cargo: Cargo[] = [];
  let value = 0;
  const priorities = state.contract.status === 'active'
    ? [state.contract.good, ...EXPORT_PRIORITY.filter((good) => good !== state.contract.good)]
    : EXPORT_PRIORITY;
  for (const good of priorities) {
    const quantity = Math.min(remaining, Math.floor(amount(terminal.inputs, good)));
    if (quantity <= 0) continue;
    add(terminal.inputs, good, -quantity);
    cargo.push({ good, amount: quantity });
    value += quantity * GOODS[good].price;
    remaining -= quantity;
  }
  if (cargo.length === 0) {
    terminal.alert = 'Sin mercancía para la salida diaria de las 15:00';
    return;
  }

  const quantity = cargo.reduce((sum, item) => sum + item.amount, 0);
  state.shipments.push({
    id: state.nextIds.shipment++, direction: 'export', destination: 'Buenaventura',
    cargo, ticksRemaining: 8, value,
  });
  terminal.alert = 'Mercancía en camino a Buenaventura';
  addEvent(state, `Salió un convoy a Buenaventura con ${quantity} unidades de carga.`);
}

export function updateTrade(state: GameState): void {
  if (state.contract.status === 'active' && state.tick > state.contract.deadline) {
    state.contract.status = 'failed';
    addEvent(state, `El contrato de ${GOODS[state.contract.good].name.toLowerCase()} venció antes de completar el volumen acordado.`, 'warning');
  }

  for (let index = state.shipments.length - 1; index >= 0; index -= 1) {
    const shipment = state.shipments[index];
    shipment.ticksRemaining -= 1;
    if (shipment.ticksRemaining > 0) continue;
    if (shipment.direction === 'export') {
      completeExport(state, shipment);
      state.shipments.splice(index, 1);
    } else if (completeImport(state, shipment)) {
      state.shipments.splice(index, 1);
    } else {
      shipment.ticksRemaining = 0;
    }
  }

  // Los convoyes nuevos empiezan su viaje en el siguiente tick, no en su salida.
  if (state.tick % 24 === 15) dispatchExport(state);
}

export function importArrivalCapacity(state: GameState): number {
  const terminal = activeTerminal(state);
  return terminal ? BUILDINGS.roadTerminal.outputCapacity - total(terminal.outputs) : 0;
}
