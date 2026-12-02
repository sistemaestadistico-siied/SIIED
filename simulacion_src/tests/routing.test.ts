import { describe, expect, it } from 'vitest';
import { findRoadPath } from '../src/sim/routing';
import { tileIndex } from '../src/sim/map';

 describe('red vial', () => {
  it('encuentra una ruta conexa y rechaza nodos aislados', () => {
    const roads = [tileIndex(2, 24), tileIndex(3, 24), tileIndex(4, 24), tileIndex(8, 24)];
    expect(findRoadPath(roads, tileIndex(2, 24), tileIndex(4, 24))).toEqual([
      tileIndex(2, 24), tileIndex(3, 24), tileIndex(4, 24),
    ]);
    expect(findRoadPath(roads, tileIndex(2, 24), tileIndex(8, 24))).toBeNull();
  });
});
