import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { updateCityLife, cityTier, MILESTONES } from '../src/sim/systems/cityLife';
import { updateRandomEvents, farmEfficiencyFactor, isPortClosed, nextRandom } from '../src/sim/systems/events';

function midnight(sim: Simulation, days = 1): void {
  // Avanza hasta la próxima medianoche `days` veces
  for (let d = 0; d < days; d += 1) {
    const remaining = 24 - (sim.state.tick % 24);
    sim.runTicks(remaining === 0 ? 24 : remaining);
  }
}

describe('vida urbana del Distrito', () => {
  it('la población no crece sin vivienda libre', () => {
    const sim = new Simulation();
    // Llenar las 4 casas (8 c/u = 32 ciudadanos iniciales exactos)
    updateCityLife(sim.state);
    const before = sim.state.citizens.length;
    midnight(sim, 3);
    // Las casas iniciales alojan exactamente 32 — sin vacantes no hay llegadas
    expect(sim.state.citizens.length).toBe(before);
  });

  it('llega gente cuando hay vivienda, alimento y empleo', () => {
    const sim = new Simulation();
    // Forzar vacantes: quitar ciudadanos manualmente y dar satisfacción alta
    sim.state.citizens = sim.state.citizens.slice(0, 8);
    for (const citizen of sim.state.citizens) { citizen.homeId = null; citizen.jobId = null; }
    sim.state.stats.foodSatisfaction = 100;
    const before = sim.state.citizens.length;
    midnight(sim, 2);
    expect(sim.state.citizens.length).toBeGreaterThan(before);
  });

  it('no llega gente con escasez de alimento', () => {
    const sim = new Simulation();
    sim.state.citizens = sim.state.citizens.slice(0, 16);
    for (const citizen of sim.state.citizens) { citizen.homeId = null; citizen.jobId = null; }
    sim.state.stats.foodSatisfaction = 40; // escasez
    const before = sim.state.citizens.length;
    midnight(sim, 2);
    expect(sim.state.citizens.length).toBe(before);
  });

  it('la quiebra se declara tras cinco días consecutivos en rojo', () => {
    const sim = new Simulation();
    sim.state.money = -100;
    expect(sim.state.gameOver ?? null).toBeNull();
    midnight(sim, 5);
    expect(sim.state.gameOver).not.toBeNull();
    expect(sim.state.speed).toBe(0);
  });

  it('un día en positivo reinicia la cuenta de quiebra', () => {
    const sim = new Simulation();
    sim.state.money = -100;
    midnight(sim, 3);
    expect(sim.state.stats.negativeDays).toBe(3);
    sim.state.money = 500;
    midnight(sim, 1);
    expect(sim.state.stats.negativeDays).toBe(0);
  });

  it('la partida en quiebra congela el mundo y rechaza construcción', () => {
    const sim = new Simulation();
    sim.state.gameOver = { reason: 'prueba', tick: sim.state.tick };
    const tick = sim.state.tick;
    sim.step();
    expect(sim.state.tick).toBe(tick);
    const result = sim.placeBuilding('house', 20, 33);
    expect(result.ok).toBe(false);
  });

  it('los hitos se logran una sola vez y en orden de escala', () => {
    expect(cityTier(10).id).toBe('aldea');
    expect(cityTier(64).id).toBe('villa');
    expect(cityTier(128).id).toBe('ciudad');
    expect(cityTier(256).id).toBe('metropoli');

    const sim = new Simulation();
    // Inyectar población directamente hasta villa
    while (sim.state.citizens.length < 64) {
      sim.state.citizens.push({ ...sim.state.citizens[0], id: sim.state.nextIds.citizen++ });
    }
    const moneyBefore = sim.state.money;
    updateCityLife(sim.state);
    expect(sim.state.milestones).toContain('villa');
    expect(sim.state.money).toBe(moneyBefore + (MILESTONES.find((m) => m.id === 'villa')?.grant ?? 0));
    // No repite el hito en la siguiente corrida
    const events = sim.state.events.length;
    updateCityLife(sim.state);
    expect(sim.state.events.length).toBe(events);
  });
});

describe('eventos aleatorios de ciudad', () => {
  it('el rng es reproducible y viaja en el estado', () => {
    const sim = new Simulation();
    const a = nextRandom(sim.state);
    const b = nextRandom(sim.state);
    expect(a).not.toBe(b);
    const seed = sim.state.rng;
    const serialized = sim.save();
    const restored = new Simulation();
    restored.load(serialized);
    expect(restored.state.rng).toBe(seed);
  });

  it('la plaga reduce la eficiencia agrícola y expira', () => {
    const sim = new Simulation();
    sim.state.effects = [{ kind: 'cropPlague', untilTick: sim.state.tick + 10 }];
    expect(farmEfficiencyFactor(sim.state)).toBeCloseTo(0.5);
    sim.state.tick += 11;
    updateRandomEvents(sim.state);
    expect(farmEfficiencyFactor(sim.state)).toBe(1);
    expect(sim.state.effects).toHaveLength(0);
  });

  it('el cierre de puerto se detecta y expira', () => {
    const sim = new Simulation();
    expect(isPortClosed(sim.state)).toBe(false);
    sim.state.effects = [{ kind: 'portClosed', untilTick: sim.state.tick + 5 }];
    expect(isPortClosed(sim.state)).toBe(true);
    sim.state.tick += 6;
    updateRandomEvents(sim.state);
    expect(isPortClosed(sim.state)).toBe(false);
  });

  it('invierno y plaga se acumulan multiplicativamente', () => {
    const sim = new Simulation();
    sim.state.effects = [
      { kind: 'cropPlague', untilTick: 100 },
      { kind: 'heavyWinter', untilTick: 100 },
    ];
    expect(farmEfficiencyFactor(sim.state)).toBeCloseTo(0.5 * 0.65);
  });

  it('guardar y cargar preserva efectos, hitos y gameOver', () => {
    const sim = new Simulation();
    sim.state.effects = [{ kind: 'heavyWinter', untilTick: 500 }];
    sim.state.milestones = ['villa'];
    const restored = new Simulation();
    restored.load(sim.save());
    expect(restored.state.effects).toHaveLength(1);
    expect(restored.state.milestones).toContain('villa');
    expect(restored.state.gameOver ?? null).toBeNull();
  });
});
