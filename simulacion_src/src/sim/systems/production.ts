import { BUILDINGS, GOODS } from '../../data/definitions';
import { add, amount } from '../goods';
import { presentWorkers } from '../helpers';
import { tileIndex, VALLEY_MAP } from '../map';
import { farmEfficiencyFactor } from './events';
import type { Building, GameState } from '../types';

function canStoreOutput(building: Building, good: keyof typeof GOODS, quantity: number): boolean {
  const capacity = BUILDINGS[building.type].outputCapacity;
  return amount(building.outputs, good) + quantity <= capacity;
}

function beginCycle(building: Building): void {
  const definition = BUILDINGS[building.type];
  const recipe = definition.recipe;
  if (!recipe) return;

  if (!canStoreOutput(building, recipe.output.good, recipe.output.amount)) {
    building.alert = 'Inventario de salida lleno';
    return;
  }

  for (const [good, required] of Object.entries(recipe.inputs)) {
    if (amount(building.inputs, good as keyof typeof GOODS) < (required ?? 0)) {
      building.alert = `Falta ${GOODS[good as keyof typeof GOODS].name.toLowerCase()}`;
      return;
    }
  }

  for (const [good, required] of Object.entries(recipe.inputs)) {
    add(building.inputs, good as keyof typeof GOODS, -(required ?? 0));
  }

  building.cycle.fertilized = false;
  if (definition.optionalInput && amount(building.inputs, definition.optionalInput) >= 1) {
    add(building.inputs, definition.optionalInput, -1);
    building.cycle.fertilized = true;
  }
  building.cycle.active = true;
  building.cycle.progress = 0;
}

export function updateProduction(state: GameState): void {
  for (const building of state.buildings) {
    const definition = BUILDINGS[building.type];
    const recipe = definition.recipe;
    if (building.status === 'blueprint' || !recipe || !definition.cycleHours) continue;
    if (building.status === 'disabled') {
      building.alert = 'Detenido por el jugador';
      continue;
    }
    if (building.access === null) {
      building.alert = 'Sin acceso por carretera';
      continue;
    }

    const assigned = building.workers.length;
    const present = presentWorkers(state, building.id);
    if (assigned === 0) {
      building.alert = 'Sin trabajadores asignados';
      continue;
    }
    if (present === 0) {
      building.alert = 'Trabajadores ausentes o en camino';
      continue;
    }

    if (!building.cycle.active) beginCycle(building);
    if (!building.cycle.active) continue;

    let efficiency = Math.min(1, present / definition.jobs) * building.budget;
    if (definition.farm) {
      const fertility = VALLEY_MAP.tiles[tileIndex(building.x + 1, building.z + 1)]?.fertility ?? 0.5;
      efficiency *= fertility;
    }
    // Plagas e invierno: los eventos de ciudad pegan en el rendimiento,
    // no en mensajes decorativos.
    efficiency *= farmEfficiencyFactor(state);
    building.cycle.progress += efficiency;
    building.alert = definition.farm
      ? `Cultivo en desarrollo · ${Math.round(efficiency * 100)} % de eficiencia`
      : `Produciendo · ${Math.round(efficiency * 100)} % de eficiencia`;

    if (building.cycle.progress < definition.cycleHours) continue;
    const baseAmount = recipe.output.amount;
    const yieldAmount = building.cycle.fertilized ? Math.round(baseAmount * 1.5) : baseAmount;
    if (!canStoreOutput(building, recipe.output.good, yieldAmount)) {
      building.alert = 'Cosecha o producción lista, pero la salida está llena';
      building.cycle.progress = definition.cycleHours;
      continue;
    }

    add(building.outputs, recipe.output.good, yieldAmount);
    building.cycle.active = false;
    building.cycle.progress = 0;
    building.alert = `${GOODS[recipe.output.good].name} listo para recoger`;
  }
}
