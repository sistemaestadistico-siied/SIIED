import { GOODS } from '../data/definitions';
import type { GoodId } from '../sim/types';

export function money(value: number): string {
  return `${value < 0 ? '−' : ''}$${Math.abs(Math.round(value)).toLocaleString('es-CO')}`;
}

export function goodName(good: GoodId): string {
  return GOODS[good].name;
}

export function daysRemaining(deadline: number, tick: number): number {
  return Math.max(0, Math.ceil((deadline - tick) / 24));
}
