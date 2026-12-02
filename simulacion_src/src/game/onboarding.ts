import { BUILDINGS } from '../data/definitions';
import type { GameState } from '../sim/types';

/* Onboarding contextual: la guía original era una lista fija de
   pasos — útil el primer minuto, muda después. Este módulo responde
   una sola pregunta: dado el estado actual, ¿cuál es el siguiente
   paso que la partida necesita? La lógica es pura y se prueba sin
   navegador; la detección de atasco (tiempo real sin actuar) vive
   en el controlador. */

export interface Hint {
  id: string;
  message: string;
}

function countActive(state: GameState, type: string): number {
  return state.buildings.filter((building) => building.type === type && building.status !== 'blueprint').length;
}

/** El siguiente paso pedagógico según el estado — null si la partida va sola. */
export function nextHint(state: GameState): Hint | null {
  const contract = state.contract;
  if (contract.status === 'available') {
    return {
      id: 'accept-contract',
      message: 'Acepte el contrato de la junta comercial en el panel derecho: es la primera fuente de ingresos del Distrito.',
    };
  }

  const good = contract.good;
  const chains: Record<string, { farms: string[]; processor: string; farmLabel: string; processorLabel: string }> = {
    sugar: { farms: ['sugarcaneFarm'], processor: 'sugarMill', farmLabel: 'cultivos de caña', processorLabel: 'un ingenio azucarero' },
    coffee: { farms: ['coffeeFarm'], processor: 'coffeeProcessor', farmLabel: 'un cafetal de ladera', processorLabel: 'un beneficio de café' },
    cheese: { farms: ['cattleRanch'], processor: 'dairy', farmLabel: 'una finca ganadera', processorLabel: 'una quesería' },
    planks: { farms: ['loggingCamp'], processor: 'sawmill', farmLabel: 'un campamento maderero', processorLabel: 'un aserradero' },
  };
  const chain = chains[good];
  if (!chain) return null;

  const farms = chain.farms.reduce((sum, type) => sum + countActive(state, type), 0);
  const neededFarms = good === 'sugar' ? 3 : 1;
  if (contract.status === 'active' && farms < neededFarms) {
    return {
      id: 'build-farms',
      message: `Necesita ${neededFarms} ${chain.farmLabel}. Extienda la carretera hacia la orilla oriental y construya sobre suelo fértil — la capa Fertilidad del mapa lo orienta.`,
    };
  }
  if (contract.status === 'active' && countActive(state, chain.processor) === 0) {
    const materials = Object.entries(BUILDINGS[chain.processor as keyof typeof BUILDINGS].materials ?? {});
    const materialNote = materials.length > 0
      ? ' Ojo: la obra exige madera — monte antes un campamento y un aserradero, o la construcción se detendrá.'
      : '';
    return {
      id: 'build-processor',
      message: `Levante ${chain.processorLabel} en el patio industrial, junto a una carretera.${materialNote}`,
    };
  }
  if (contract.status === 'failed') {
    return {
      id: 'contract-failed',
      message: 'El contrato venció. No es el fin: la junta ofrece otros — revise el panel y ajuste la meta a lo que su producción real puede sostener.',
    };
  }
  if (contract.status === 'completed' && countActive(state, 'house') < 6) {
    return {
      id: 'grow-city',
      message: 'Contrato cumplido. Para que lleguen más trabajadores necesita viviendas libres, alimento cubierto y plazas de empleo — la ciudad crece sola cuando las tres cosas se dan.',
    };
  }
  return null;
}
