import { VALLEY_MAP, tileCoordinates } from './map';
import type { BuildingType, Zone } from './types';

export const ZONE_NAMES: Record<Zone, string> = {
  residencial: 'Vivienda', comercial: 'Comercio', industrial: 'Industria',
  rural: 'Agropecuario', verde: 'Verde y corredores',
};
export const ZONE_SHORT: Record<Zone, string> = {
  residencial: 'Viv', comercial: 'Com', industrial: 'Ind', rural: 'Agr', verde: 'Ver',
};
export const ZONE_ICONS: Record<Zone, string> = {
  residencial: 'fa-house', comercial: 'fa-store', industrial: 'fa-industry',
  rural: 'fa-tractor', verde: 'fa-leaf',
};
export const ZONE_COLORS: Record<Zone, number> = {
  residencial: 0xe8c84a, comercial: 0xc2453c, industrial: 0x8a6ba8,
  rural: 0xa8c46a, verde: 0x2e7d4f,
};

const RURAL = new Set<BuildingType>(['maizeFarm', 'sugarcaneFarm', 'coffeeFarm', 'fruitFarm', 'cattleRanch', 'loggingCamp']);
const INDUSTRIAL = new Set<BuildingType>(['sugarMill', 'panelaMill', 'sawmill', 'coffeeProcessor', 'coffeeRoaster', 'dairy', 'confectionery', 'fruitProcessor', 'warehouse']);
const COMERCIAL = new Set<BuildingType>(['market', 'hotel', 'restaurant']);

/** Uso del suelo requerido por cada edificio; null = obra pública exenta. */
export function zoneForBuilding(type: BuildingType): Zone | null {
  if (RURAL.has(type)) return 'rural';
  if (INDUSTRIAL.has(type)) return 'industrial';
  if (COMERCIAL.has(type)) return 'comercial';
  if (type === 'house') return 'residencial';
  return null;
}

/** Franja de dos losetas a cada lado del río: corredor ambiental. */
export function riverCorridor(index: number): boolean {
  const { x, z } = tileCoordinates(index);
  return Math.abs(x - VALLEY_MAP.river[z].x) <= 3.4;
}

export function zoneCounts(zoning: Record<number, Zone>): Record<Zone, number> {
  const counts: Record<Zone, number> = { residencial: 0, comercial: 0, industrial: 0, rural: 0, verde: 0 };
  for (const zone of Object.values(zoning)) counts[zone] += 1;
  return counts;
}
