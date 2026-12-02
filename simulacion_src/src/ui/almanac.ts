import { BUILDINGS, GOODS } from '../data/definitions';
import { amount, total } from '../sim/goods';
import { getBuilding } from '../sim/helpers';
import type { BuildingType, CitizenActivity, GameState, GoodId, VehicleActivity } from '../sim/types';

export interface AlmanacSummary {
  population: {
    total: number;
    employed: number;
    unemployed: number;
    activities: Record<CitizenActivity, number>;
    averageFood: number;
    foodSatisfaction: number;
  };
  buildings: {
    total: number;
    active: number;
    blueprint: number;
    disabled: number;
    jobsFilled: number;
    jobsTotal: number;
    byType: Array<{ type: BuildingType; name: string; count: number }>;
    construction: number;
  };
  economy: {
    money: number;
    dailyBalance: number;
    ledger: Array<{ category: string; amount: number }>;
    exported: Array<{ good: GoodId; name: string; amount: number; value: number }>;
    imported: Array<{ good: GoodId; name: string; amount: number }>;
    contract: { status: string; good: GoodId; progress: number; target: number; reward: number };
  };
  fleet: {
    total: number;
    byActivity: Record<VehicleActivity, number>;
    cargoUnits: number;
    roadTiles: number;
  };
  inventory: Array<{ good: GoodId; name: string; inputs: number; outputs: number; reserved: number }>;
}

export function buildAlmanac(state: GameState): AlmanacSummary {
  const activities: Record<CitizenActivity, number> = { home: 0, toWork: 0, work: 0, toHome: 0 };
  for (const citizen of state.citizens) activities[citizen.activity] += 1;
  const employed = state.citizens.filter((citizen) => citizen.jobId !== null).length;

  const byType = Object.keys(BUILDINGS)
    .map((type) => type as BuildingType)
    .map((type) => ({
      type,
      name: BUILDINGS[type].name,
      count: state.buildings.filter((building) => building.type === type).length,
    }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'es'));

  const jobsTotal = state.buildings.reduce((sum, building) => sum + BUILDINGS[building.type].jobs, 0);
  const jobsFilled = state.buildings.reduce((sum, building) => sum + building.workers.length, 0);

  const ledger = ['construction', 'wages', 'maintenance', 'export', 'import', 'contract'].map((category) => ({
    category,
    amount: state.ledger
      .filter((entry) => entry.category === category)
      .reduce((sum, entry) => sum + entry.amount, 0),
  })).filter((entry) => entry.amount !== 0);

  const exported = (Object.keys(state.stats.exported) as GoodId[])
    .map((good) => ({
      good,
      name: GOODS[good].name,
      amount: amount(state.stats.exported, good),
      value: amount(state.stats.exported, good) * GOODS[good].price,
    }))
    .sort((a, b) => b.value - a.value);

  const imported = (Object.keys(state.stats.imported) as GoodId[])
    .map((good) => ({ good, name: GOODS[good].name, amount: amount(state.stats.imported, good) }))
    .sort((a, b) => b.amount - a.amount);

  const fleetActivity: Record<VehicleActivity, number> = {
    idle: 0, toPickup: 0, loading: 0, toDelivery: 0, unloading: 0, returning: 0,
  };
  for (const vehicle of state.vehicles) fleetActivity[vehicle.activity] += 1;
  const cargoUnits = state.vehicles.reduce((sum, vehicle) => sum + (vehicle.cargo?.amount ?? 0), 0);

  const goods = Object.keys(GOODS) as GoodId[];
  const inventory = goods.map((good) => ({
    good,
    name: GOODS[good].name,
    inputs: state.buildings.reduce((sum, building) => sum + amount(building.inputs, good), 0),
    outputs: state.buildings.reduce((sum, building) => sum + amount(building.outputs, good), 0),
    reserved: state.buildings.reduce((sum, building) =>
      sum + amount(building.reservedIn, good) + amount(building.reservedOut, good), 0),
  })).filter((entry) => entry.inputs + entry.outputs + entry.reserved > 0);

  return {
    population: {
      total: state.citizens.length,
      employed,
      unemployed: state.citizens.length - employed,
      activities,
      averageFood: Math.round(state.citizens.reduce((sum, citizen) => sum + citizen.food, 0) / Math.max(1, state.citizens.length)),
      foodSatisfaction: state.stats.foodSatisfaction,
    },
    buildings: {
      total: state.buildings.length,
      active: state.buildings.filter((building) => building.status === 'active').length,
      blueprint: state.buildings.filter((building) => building.status === 'blueprint').length,
      disabled: state.buildings.filter((building) => building.status === 'disabled').length,
      jobsFilled,
      jobsTotal,
      byType,
      construction: state.buildings.filter((building) => building.status === 'blueprint').length,
    },
    economy: {
      money: state.money,
      dailyBalance: state.stats.lastDailyBalance,
      ledger,
      exported,
      imported,
      contract: {
        status: state.contract.status,
        good: state.contract.good,
        progress: state.contract.progress,
        target: state.contract.target,
        reward: state.contract.reward,
      },
    },
    fleet: {
      total: state.vehicles.length,
      byActivity: fleetActivity,
      cargoUnits,
      roadTiles: state.roads.length,
    },
    inventory,
  };
}

export function employmentRate(summary: AlmanacSummary): number {
  return summary.population.total === 0
    ? 0
    : Math.round((summary.population.employed / summary.population.total) * 100);
}

export function buildingName(state: GameState, id: number | null): string {
  const building = getBuilding(state, id);
  return building ? BUILDINGS[building.type].name : 'Sin empleo';
}

export function inventoryTotal(state: GameState): number {
  return state.buildings.reduce((sum, building) => sum + total(building.inputs) + total(building.outputs), 0);
}
