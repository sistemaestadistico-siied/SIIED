import { describe, expect, it } from 'vitest';
import { createInitialState, createBuilding } from '../src/sim/state';
import { nextHint } from '../src/game/onboarding';

describe('onboarding contextual', () => {
  it('el primer paso es aceptar el contrato', () => {
    const state = createInitialState();
    expect(nextHint(state)?.id).toBe('accept-contract');
  });

  it('con contrato activo pide las fincas de la cadena', () => {
    const state = createInitialState();
    state.contract.status = 'active';
    state.contract.good = 'sugar';
    expect(nextHint(state)?.id).toBe('build-farms');
  });

  it('con las fincas listas pide la planta procesadora', () => {
    const state = createInitialState();
    state.contract.status = 'active';
    state.contract.good = 'sugar';
    createBuilding(state, 'sugarcaneFarm', 47, 25, true);
    createBuilding(state, 'sugarcaneFarm', 50, 25, true);
    createBuilding(state, 'sugarcaneFarm', 53, 25, true);
    expect(nextHint(state)?.id).toBe('build-processor');
  });

  it('un contrato fallido produce orientación, no silencio', () => {
    const state = createInitialState();
    state.contract.status = 'failed';
    expect(nextHint(state)?.id).toBe('contract-failed');
  });

  it('la cadena completa y el contrato pago no generan ruido temprano', () => {
    const state = createInitialState();
    state.contract.status = 'active';
    state.contract.good = 'sugar';
    createBuilding(state, 'sugarcaneFarm', 47, 25, true);
    createBuilding(state, 'sugarcaneFarm', 50, 25, true);
    createBuilding(state, 'sugarcaneFarm', 53, 25, true);
    createBuilding(state, 'sugarMill', 30, 25, true);
    // En curso, sin nada pendiente inmediato: no hay pista
    expect(nextHint(state)).toBeNull();
  });
});
