import type { Goods } from './types';

export function amount(stock: Goods, good: keyof Goods): number {
  return stock[good] ?? 0;
}

export function add(stock: Goods, good: keyof Goods, value: number): void {
  stock[good] = Math.max(0, (stock[good] ?? 0) + value);
}

export function total(stock: Goods): number {
  return Object.values(stock).reduce((sum, value) => sum + (value ?? 0), 0);
}

export function cloneGoods(stock: Goods): Goods {
  return { ...stock };
}
