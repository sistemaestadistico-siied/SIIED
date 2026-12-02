import { describe, expect, it } from 'vitest';
import { createInitialState } from '../src/sim/state';
import { medirSimulacion, lecturaEspejo, CALI_REAL, TRANSFORMACION } from '../src/ui/caliReal';
import { GOODS } from '../src/data/definitions';

describe('espejo con el Cali real', () => {
  it('toda mercancía del juego está clasificada por escalón', () => {
    for (const good of Object.keys(GOODS)) {
      expect(TRANSFORMACION[good as keyof typeof TRANSFORMACION]).toBeDefined();
    }
  });

  it('sin exportaciones la lectura lo dice sin inventar', () => {
    const state = createInitialState();
    const sim = medirSimulacion(state);
    expect(sim.totalExportado).toBe(0);
    expect(lecturaEspejo(sim)).toContain('Todavía no hay exportaciones');
  });

  it('el desempleo simulado se calcula como tasa', () => {
    const state = createInitialState();
    // 32 ciudadanos, algunos sin empleo al inicio
    const sim = medirSimulacion(state);
    expect(sim.desempleoPct).toBeGreaterThanOrEqual(0);
    expect(sim.desempleoPct).toBeLessThanOrEqual(100);
  });

  it('una canasta de crudos se lee como trampa del subdesarrollo', () => {
    const state = createInitialState();
    state.stats.exported = { sugarcane: 100, coffeeBeans: 50 };
    const sim = medirSimulacion(state);
    expect(sim.exportaciones.crudo).toBe(100);
    expect(lecturaEspejo(sim)).toContain('materia prima cruda');
  });

  it('una canasta de valor agregado celebra la lección correcta', () => {
    const state = createInitialState();
    state.stats.exported = { roastedCoffee: 50, sweets: 50 };
    const sim = medirSimulacion(state);
    expect(sim.exportaciones.alta).toBe(100);
    expect(lecturaEspejo(sim)).toContain('valor agregado');
  });

  it('la referencia del Valle real suma 100 y cita fuente', () => {
    const suma = CALI_REAL.exportaciones.crudo + CALI_REAL.exportaciones.primera + CALI_REAL.exportaciones.alta;
    expect(suma).toBe(100);
    expect(CALI_REAL.fuente.length).toBeGreaterThan(10);
  });

  it('los porcentajes simulados suman ~100 cuando hay canasta', () => {
    const state = createInitialState();
    state.stats.exported = { sugar: 30, coffee: 20, sugarcane: 10 };
    const sim = medirSimulacion(state);
    const suma = sim.exportaciones.crudo + sim.exportaciones.primera + sim.exportaciones.alta;
    expect(suma).toBeGreaterThanOrEqual(98);
    expect(suma).toBeLessThanOrEqual(102);
  });
});
