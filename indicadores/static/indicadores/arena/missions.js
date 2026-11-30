/* Utilidades de misión compartidas por las etapas de la campaña.
 * (Antes también albergaba las misiones sueltas por mapa: ya no existen,
 * el juego es solo la campaña secuencial de campana.js/campaign.js.) */
import * as THREE from 'three';
import { Bot } from './bot.js';

/* Los «enemigos» del simulador son registros corruptos del acervo:
 * su nombre es el tipo de error que representan (también enseña). */
const NOMBRES_BOT = ['NULL-REF', 'DUP-XX', 'OUTLIER-9', 'SESGO-13',
    'FORMATO-ERR', 'RANGO-ERR', 'TYPO-01', 'UTF8-ERR', 'INFERIDO',
    'CACHE-VIEJO', 'Error404', 'NullPointer', 'DatoZombie', 'RegistroRoto'];

const COLORES_BOT = [0xa05cff, 0xff6a5c, 0xffb37a, 0xff7b9c, 0x7cd8ff];

/* Convierte al bot en un «registro corrupto»: wireframe translúcido y
 * emisivo del color de su error. Así el enemigo es el dato roto y no el
 * personaje Don Datico (la mascota institucional no debe ser el blanco). */
function glitch(b) {
    b.model.traverse(o => {
        if (!o.isMesh) return;
        const mats = (Array.isArray(o.material) ? o.material : [o.material]).map(m => {
            const c = m.clone();
            c.wireframe = true; c.transparent = true; c.opacity = .55;
            c.color = new THREE.Color(b.color);
            if ('emissive' in c) { c.emissive = new THREE.Color(b.color); c.emissiveIntensity = .4; }
            return c;
        });
        o.material = mats.length === 1 ? mats[0] : mats;
    });
}

/* Añade un registro (bot) al mundo. Los de ruido se ven como glitch;
 * los registros válidos (inofensivo) conservan su aspecto limpio. */
export function bot(e, ctx, pos, cfg = {}) {
    const b = new Bot({
        engine: e, scene: e.scene,
        nombre: cfg.nombre || NOMBRES_BOT[(Math.random() * NOMBRES_BOT.length) | 0],
        color: cfg.color ?? COLORES_BOT[(Math.random() * COLORES_BOT.length) | 0],
        hp: cfg.hp ?? 100, pos,
        cfg: Object.assign({ waypoints: ctx.wps || ctx.spec.wps || [] }, cfg),
    });
    e.scene.add(b.group);
    e.bots.push(b);
    if (!cfg.inofensivo) glitch(b);
    e.particulas.emit(b.pos.clone().setY(b.pos.y + .7), b.color, 14, 2.5, .5, 1.6);
    return b;
}

/* Waypoints fuera de colliders (p.ej. el estadio del Barrio cubre algunos).
 * Se cachean en ctx.wps para patrullas y spawns. */
export function wpsLibres(e, ctx) {
    if (ctx.wps) return ctx.wps;
    const l = (ctx.spec.wps || []).filter(p => !e.enSolido(p[0], p[1], .7));
    ctx.wps = l.length ? l : (ctx.spec.wps || []);
    return ctx.wps;
}

/* Si el punto cae dentro de un collider, busca un hueco en espiral.
 * Devuelve [x,z] libre o null si no encontró. */
export function puntoLibre(e, x, z, pad = .6) {
    if (!e.enSolido(x, z, pad)) return [x, z];
    for (const r of [.9, 1.6, 2.4, 3.4, 4.5]) {
        for (let a = 0; a < Math.PI * 2 - .01; a += Math.PI / 4) {
            const nx = x + Math.cos(a) * r, nz = z + Math.sin(a) * r;
            if (!e.enSolido(nx, nz, pad)) return [nx, nz];
        }
    }
    return null;
}

export function lejosJugador(e, pts, dist = 10) {
    const j = e.jugador.pos;
    const libres = pts.filter(p => Math.hypot(p[0] - j.x, p[1] - j.z) > dist);
    const set = libres.length ? libres : pts;
    return set[(Math.random() * set.length) | 0];
}
