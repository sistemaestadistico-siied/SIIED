import { GOODS } from '../data/definitions';
import type { GameState, GoodId } from '../sim/types';

/* El espejo: contrastar la economía simulada con el Cali real es la
   razón pedagógica de este juego dentro del SIIED. Sin el espejo es
   un juego de granja; con él es una lección de economía del desarrollo.

   Las cifras de referencia son constantes documentadas — la estructura
   económica de una región no cambia de un trimestre a otro, y las
   fuentes quedan citadas para quien quiera verificarlas en la
   plataforma. Son el punto de comparación, no un dato vivo. */

/** Clasificación de los bienes por escalón de transformación. */
export type Transformacion = 'crudo' | 'primera' | 'alta';

export const TRANSFORMACION: Record<GoodId, Transformacion> = {
  maize: 'crudo',
  sugarcane: 'crudo',
  logs: 'crudo',
  coffeeBeans: 'crudo',
  milk: 'crudo',
  tropicalFruit: 'crudo',
  fertilizer: 'crudo',
  sugar: 'primera',
  panela: 'primera',
  coffee: 'primera',
  planks: 'primera',
  cheese: 'alta',
  roastedCoffee: 'alta',
  sweets: 'alta',
  fruitPulp: 'alta',
};

export const TRANSFORMACION_LABEL: Record<Transformacion, string> = {
  crudo: 'Materia prima',
  primera: 'Primera transformación',
  alta: 'Valor agregado',
};

/* Referencias del Valle real (fuentes públicas, redondeadas):
   - Desempleo Cali ~11 % — DANE GEIH, 2023-2024.
   - Exportaciones del Valle: el azúcar refinada y sus derivados
     dominan la canasta; café verde significativo; casi nada de
     café tostado o agroindustria de frutas — exactamente la lección
     del juego. Estructura aproximada de DANE/DIAN por partidas. */
export const CALI_REAL = {
  desempleoPct: 11,
  exportaciones: {
    crudo: 38,      // café verde, materias primas agrícolas
    primera: 52,    // azúcar refinada y derivados de la caña
    alta: 10,       // manufacturas de mayor valor agregado
  } as Record<Transformacion, number>,
  fuente: 'DANE GEIH 2024 · DIAN exportaciones Valle del Cauca',
};

export interface EspejoSim {
  desempleoPct: number;
  exportaciones: Record<Transformacion, number>;
  totalExportado: number;
}

/** La economía simulada medida con la misma vara que la real. */
export function medirSimulacion(state: GameState): EspejoSim {
  const total = state.citizens.length;
  const unemployed = state.citizens.filter((citizen) => citizen.jobId === null).length;

  const porEscalon: Record<Transformacion, number> = { crudo: 0, primera: 0, alta: 0 };
  let totalExportado = 0;
  for (const [good, amount] of Object.entries(state.stats.exported)) {
    const value = (amount ?? 0) * GOODS[good as GoodId].price;
    if (value <= 0) continue;
    porEscalon[TRANSFORMACION[good as GoodId]] += value;
    totalExportado += value;
  }

  const exportaciones: Record<Transformacion, number> = { crudo: 0, primera: 0, alta: 0 };
  if (totalExportado > 0) {
    for (const escalon of ['crudo', 'primera', 'alta'] as const) {
      exportaciones[escalon] = Math.round((porEscalon[escalon] / totalExportado) * 100);
    }
  }

  return {
    desempleoPct: total === 0 ? 0 : Math.round((unemployed / total) * 100),
    exportaciones,
    totalExportado,
  };
}

/** Lectura pedagógica del contraste — una frase honesta, no un discurso. */
export function lecturaEspejo(sim: EspejoSim): string {
  if (sim.totalExportado === 0) {
    return 'Todavía no hay exportaciones que comparar: la economía del Distrito no ha llegado a Buenaventura.';
  }
  const alta = sim.exportaciones.alta;
  const realAlta = CALI_REAL.exportaciones.alta;
  if (alta > realAlta * 2) {
    return `El ${alta} % de sus exportaciones es de valor agregado — muy por encima del Valle real (${realAlta} %). Su distrito hizo lo que la región lleva décadas intentando.`;
  }
  if (alta > realAlta) {
    return `Su canasta supera al Valle real en valor agregado (${alta} % vs ${realAlta} %): la transformación empieza a pagar.`;
  }
  if (sim.exportaciones.crudo > 50) {
    return `Más de la mitad de sus exportaciones son materia prima cruda — la trampa clásica del subdesarrollo: vender el trabajo barato y comprar el ajeno caro.`;
  }
  return `Su canasta se parece a la del Valle real: fuerte en primera transformación, tímida en valor agregado. La tostaduría y la confitería son el siguiente escalón.`;
}
