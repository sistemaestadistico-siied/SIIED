import { GOODS } from '../data/definitions';
import { amount } from '../sim/goods';
import type { GameController } from '../game/GameController';
import type { CitizenActivity, GameState, GoodId, VehicleActivity } from '../sim/types';

/* Serie histórica diaria para el almanaque: una muestra por día de
   simulación (cada 24 ticks), con tope de 180 días. Alimenta los
   gráficos Plotly del modal. */
export interface Muestra {
    dia: number;
    poblacion: number;
    empleados: number;
    satisfaccion: number;
    dinero: number;
    balance: number;
    edificios: number;
    plazasCubiertas: number;
    camiones: number;
    carga: number;
    actividades: Record<CitizenActivity, number>;
    flota: Record<VehicleActivity, number>;
    exportado: Record<GoodId, number>;
}

export const historia: Muestra[] = [];
const MAX_MUESTRAS = 180;
let ultimoDia = -1;

function tomarMuestra(s: GameState): Muestra {
    const actividades: Record<CitizenActivity, number> = { home: 0, toWork: 0, work: 0, toHome: 0 };
    for (const c of s.citizens) actividades[c.activity] += 1;
    const flota: Record<VehicleActivity, number> = {
        idle: 0, toPickup: 0, loading: 0, toDelivery: 0, unloading: 0, returning: 0,
    };
    for (const v of s.vehicles) flota[v.activity] += 1;
    const exportado = {} as Record<GoodId, number>;
    for (const g of Object.keys(GOODS) as GoodId[]) exportado[g] = amount(s.stats.exported, g);
    return {
        dia: Math.floor(s.tick / 24) + 1,
        poblacion: s.citizens.length,
        empleados: s.citizens.filter((c) => c.jobId !== null).length,
        satisfaccion: s.stats.foodSatisfaction,
        dinero: s.money,
        balance: s.stats.lastDailyBalance,
        edificios: s.buildings.length,
        plazasCubiertas: s.buildings.reduce((n, b) => n + b.workers.length, 0),
        camiones: s.vehicles.length,
        carga: s.vehicles.reduce((n, v) => n + (v.cargo?.amount ?? 0), 0),
        actividades,
        flota,
        exportado,
    };
}

/** Se suscribe una vez al controlador; toma una muestra por día. */
export function initHistoria(game: GameController): void {
    game.subscribe(() => {
        const s = game.simulation.state;
        const dia = Math.floor(s.tick / 24);
        if (s.tick % 24 !== 0 || dia === ultimoDia) return;
        ultimoDia = dia;
        historia.push(tomarMuestra(s));
        if (historia.length > MAX_MUESTRAS) historia.shift();
    });
}
