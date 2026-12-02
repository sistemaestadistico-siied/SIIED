import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';
import { BUILDINGS, GOODS } from '../src/data/definitions';
import { zoneForBuilding } from '../src/sim/zoning';

describe('cadenas de valor agregado', () => {
  it('el trapiche rinde menos que el ingenio pero cuesta la mitad', () => {
    const trapiche = BUILDINGS.panelaMill;
    const ingenio = BUILDINGS.sugarMill;
    // Decisión económica real: capital intensivo vs entrada barata
    expect(trapiche.cost).toBeLessThan(ingenio.cost);
    const ratioTrapiche = (GOODS.panela.price * 2) / (GOODS.sugarcane.price * 3);
    const ratioIngenio = (GOODS.sugar.price * 2) / (GOODS.sugarcane.price * 4);
    expect(ratioIngenio).toBeGreaterThan(ratioTrapiche); // el ingenio paga mejor por caña
  });

  it('cada escalón de la cadena del café multiplica el valor', () => {
    // cereza → procesado → tostado: la lección de economía del juego
    expect(GOODS.coffee.price).toBeGreaterThan(GOODS.coffeeBeans.price);
    expect(GOODS.roastedCoffee.price).toBeGreaterThan(GOODS.coffee.price);
    // El escalón de tostión agrega valor neto aun con la merma 3→2
    const entrada = GOODS.coffee.price * 3;
    const salida = GOODS.roastedCoffee.price * 2;
    expect(salida).toBeGreaterThan(entrada);
  });

  it('la confitería agrega valor sobre azúcar más leche', () => {
    const entrada = GOODS.sugar.price * 2 + GOODS.milk.price;
    const salida = GOODS.sweets.price * 3;
    expect(salida).toBeGreaterThan(entrada);
  });

  it('la pulpa empacada supera el valor de la fruta cruda', () => {
    const entrada = GOODS.tropicalFruit.price * 4;
    const salida = GOODS.fruitPulp.price * 2;
    expect(salida).toBeGreaterThan(entrada);
  });

  it('frutales son zona rural y las plantas nuevas son industriales', () => {
    expect(zoneForBuilding('fruitFarm')).toBe('rural');
    expect(zoneForBuilding('panelaMill')).toBe('industrial');
    expect(zoneForBuilding('coffeeRoaster')).toBe('industrial');
    expect(zoneForBuilding('confectionery')).toBe('industrial');
    expect(zoneForBuilding('fruitProcessor')).toBe('industrial');
  });

  it('la terminal acepta los nuevos bienes de exportación', () => {
    const terminal = BUILDINGS.roadTerminal;
    for (const good of ['panela', 'roastedCoffee', 'sweets', 'fruitPulp'] as const) {
      expect(terminal.exportable).toContain(good);
    }
  });

  it('la junta comercial negocia los nuevos bienes', () => {
    const sim = new Simulation();
    for (const good of ['panela', 'roastedCoffee', 'sweets', 'fruitPulp'] as const) {
      const result = sim.configureContract(good, 20, 30);
      expect(result.ok).toBe(true);
      sim.state.contract.status = 'available'; // restaurar para el siguiente
    }
    const bad = sim.configureContract('maize', 20, 30);
    expect(bad.ok).toBe(false);
  });

  it('los edificios nuevos tienen receta, empleos y costos coherentes', () => {
    for (const type of ['panelaMill', 'coffeeRoaster', 'confectionery', 'fruitFarm', 'fruitProcessor'] as const) {
      const def = BUILDINGS[type];
      expect(def.recipe).toBeDefined();
      expect(def.jobs).toBeGreaterThan(0);
      expect(def.cost).toBeGreaterThan(0);
      expect(def.cycleHours).toBeGreaterThan(0);
      expect(def.description.length).toBeGreaterThan(20);
    }
  });
});
