import { describe, expect, it } from 'vitest';
import { Simulation } from '../src/sim/Simulation';

describe('construcción', () => {
  it('exige acceso vial y terreno libre', () => {
    const simulation = new Simulation();
    expect(simulation.placeBuilding('maizeFarm', 90, 30).ok).toBe(false);
    // Coordenadas verificadas contra el mapa actual: franja rural del norte
    // con acceso a la troncal (x57). Verificado tras la ampliación del mapa. cauce.
    expect(simulation.placeBuilding('maizeFarm', 54, 3).ok).toBe(true);
    expect(simulation.placeBuilding('maizeFarm', 54, 3).ok).toBe(false);
  });

  it('cobra una carretera y conecta su casilla', () => {
    const simulation = new Simulation();
    const money = simulation.state.money;
    const result = simulation.buildRoad(40, 26);
    expect(result.ok).toBe(true);
    expect(simulation.state.money).toBe(money - 55);
  });

  it('aplica el POT: urbano solo al occidente, agropecuario en ambas orillas', () => {
    const simulation = new Simulation();
    expect(simulation.validatePlacement('house', 75, 40).ok).toBe(false);
    expect(simulation.validatePlacement('sugarMill', 75, 39).ok).toBe(false);
    expect(simulation.validatePlacement('sugarcaneFarm', 75, 39).ok).toBe(true);
  });
});
