import { BUILDINGS } from '../../data/definitions';
import { add, amount } from '../goods';
import { addEvent, addLedger } from '../helpers';
import type { GameState } from '../types';

export function updateDailyEconomy(state: GameState): void {
  if (state.tick % 24 !== 0) return;

  let wages = 0;
  let maintenance = 0;
  for (const building of state.buildings) {
    if (building.status !== 'active') continue;
    const definition = BUILDINGS[building.type];
    wages += Math.round(building.workers.length * definition.wage * building.budget);
    maintenance += Math.round(definition.upkeep * building.budget);
  }
  if (wages > 0) addLedger(state, 'wages', -wages, 'Nómina diaria');
  if (maintenance > 0) addLedger(state, 'maintenance', -maintenance, 'Mantenimiento diario');
  state.stats.lastDailyBalance = -(wages + maintenance);

  const required = Math.ceil(state.citizens.length / 8);
  let delivered = 0;
  const markets = state.buildings.filter((building) => building.type === 'market' && building.status === 'active');
  for (const market of markets) {
    const quantity = Math.min(required - delivered, Math.floor(amount(market.inputs, 'maize')));
    add(market.inputs, 'maize', -quantity);
    delivered += quantity;
    market.alert = amount(market.inputs, 'maize') < required
      ? 'Reservas de alimento bajas'
      : 'Abastecimiento normal';
  }

  const satisfaction = required === 0 ? 100 : Math.round((delivered / required) * 100);
  state.stats.foodSatisfaction = satisfaction;
  for (const citizen of state.citizens) {
    citizen.food = Math.max(0, Math.min(100, citizen.food + (satisfaction >= 100 ? 15 : -35)));
  }
  if (satisfaction < 100) {
    addEvent(state, `Escasez de alimentos: se cubrió el ${satisfaction} % de la demanda diaria.`, 'warning');
  }
}
