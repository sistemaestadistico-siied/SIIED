/* MISIONES DE CAMPAÑA — Operación Ruta Joven.
 * Un solo caso (¿cómo llegan a estudiar los jóvenes de Cali?), ocho etapas
 * encadenadas. Cada misión expone decisor y puede registrar fallos de
 * calidad en ctx.camp.err / ctx.camp.hallazgos que persisten entre etapas
 * y vuelven como enemigos en la Evaluación. */
import * as THREE from 'three';
import { bot, wpsLibres, puntoLibre, lejosJugador } from './missions.js';
import { Pickup, Zona, Antena, Botiquin } from './objetos.js';
import { sprite, basic } from './engine.js';

const $ = id => document.getElementById(id);

/* ---------- Decisor: panel [1]/[2] con cola ---------- */
export function nuevoDecisor(e, ctx) {
    const el = $('decide');
    return {
        activa: null, pendientes: [], ctx,
        pedir(o) {
            if (this.activa) { this.pendientes.push(o); return; }
            this.activa = o; this._p = { 1: false, 2: false };
            el.innerHTML = `<div class="dq">${o.q}</div>` + o.ops.map((op, i) =>
                `<div class="dop" id="dop${i}"><b>[${i + 1}]</b> ${op.t}` +
                (op.d ? `<span>${op.d}</span>` : '') + `</div>`).join('');
            el.classList.add('on');
            e.sfx.alert();
        },
        _cerrar() { el.classList.remove('on'); },
        cerrar() { this._cerrar(); this.pendientes = []; this.activa = null; },
        tick() {
            const a = this.activa;
            if (!a) { if (this.pendientes.length) this.pedir(this.pendientes.shift()); return; }
            const k1 = !!(e.keys.Digit1 || e.keys.Numpad1);
            const k2 = !!(e.keys.Digit2 || e.keys.Numpad2);
            let sel = -1;
            if (k1 && !this._p[1]) sel = 0;
            else if (k2 && !this._p[2]) sel = 1;
            this._p = { 1: k1, 2: k2 };
            if (sel < 0 || sel >= a.ops.length) return;
            const correcta = sel === a.ok;
            $('dop' + sel)?.classList.add(correcta ? 'ok' : 'ko');
            e.emit('msg', correcta ? '✓ ' + a.bien : '✗ ' + a.mal);
            if (correcta) { e.emit('puntos', a.puntos ?? 30); e.sfx.deliver(); }
            else { e.emit('puntos', -40); e.sfx.wrong(); }
            this._cerrar();
            const cb = a.cb;
            this.activa = null;
            cb?.(correcta, sel);
        },
    };
}


/* lejosJugador devuelve [x,z]; bot() espera pos [x,0,z]. */
function spawn3(e, pts, d) { const p = lejosJugador(e, pts, d); return [p[0], 0, p[1]]; }

/* ---------- Registro de fallo de calidad ---------- */
export function fallo(ctx, texto) {
    if (!ctx.camp) return;
    ctx.camp.err++;
    ctx.camp.hallazgos.push({ etapa: ctx.camp.etapa, texto });
    ctx.e?.sfx.hallazgo();
}

/* ---------- Helpers visuales ---------- */
/* Etiqueta flotante sobre un pickup; viaja en su group, así que desaparece
 * con él al recogerse. */
function etiqueta(p, txt, color = '#eaf2f8', y = 2.5) {
    const sp = sprite(txt, color, 24);
    sp.position.y = y;
    p.group.add(sp);
    return sp;
}

/* Revierte una Antena a su estado "por activar" (uso: orden incorrecto). */
function resetAntena(a) {
    a.activada = false; a.carga = 0;
    a.luz.material.color.setHex(0xe84c3c);
    a.panel.material.emissive.setHex(0x8B3FBF);
    a.panel.material.emissiveIntensity = .5;
    a.etiqueta.material.opacity = 1;
}

/* Desactiva una Antena como si nunca hubiera existido. */
function offAntena(a) {
    a.activada = true; a.carga = a.tiempo; a._off = true;
    a.etiqueta.material.opacity = 0;
    a.luz.material.color.setHex(0x555555);
}

/* ============ ETAPA 1 · Detección (Barrio) ============
 * Seis actores piden cosas. El operador escucha (mantén E) y clasifica:
 * ¿necesidad de información nueva o dato existente / simple opinión? */
function mDeteccion(e, ctx) {
    const wps = wpsLibres(e, ctx);
    const ACTORES = [
        { x: -8, z: -14, q: '«¿Cuántos jóvenes de 14 a 19 usan el MIO para llegar al colegio?» — concejal de juventudes', nueva: true },
        { x: 8, z: -13, q: '«Necesito el PIB municipal por sector para una tesis» — estudiante de maestría', nueva: false },
        { x: -19, z: -12, q: '«Todos dicen que el MIO es malísimo; confírmamelo en el informe» — líder vecinal', nueva: false },
        { x: 24, z: -11, q: '«¿Cuántos estudiantes tardan más de una hora en llegar a clase?» — ONG Terrazas', nueva: true },
        { x: 16, z: 9, q: '«Pásenme las matrículas por institución educativa» — contratista del SENA', nueva: false },
        { x: -18, z: 13, q: '«¿A qué horas se concentran los viajes escolares?» — gerente de Metro Cali', nueva: true },
    ];
    const actores = ACTORES.map(a => {
        const p = puntoLibre(e, a.x, a.z) || [a.x, a.z];
        const an = new Antena(e, { y: 0, x: p[0], z: p[1], nombre: 'ACTOR', tiempo: 1.3 });
        return { ...a, an, hecha: false };
    });
    const dec = nuevoDecisor(e, ctx);
    bot(e, ctx, spawn3(e, wps, 0), { hp: 60, dano: 7, nombre: 'PRISA-MUNICIPAL' });
    new Botiquin(e, { x: 5, z: 14 });
    new Botiquin(e, { x: -5, z: 18 });

    const M = {
        obj: () => `Escucha a los actores (${actores.filter(a => a.hecha).length}/${actores.length}) — mantén E y clasifica con 1/2`,
        iniciar() {
            e.on('antena', a => {
                const ac = actores.find(x => x.an === a);
                if (!ac || ac.hecha) return;
                e.emit('msg', ac.q);
                dec.pedir({
                    q: ac.q,
                    ops: [
                        { t: 'Necesidad de información nueva', d: 'nadie tiene ese dato; hay que producirlo' },
                        { t: 'Dato existente u opinión', d: 'ya lo publica otra fuente o es una apreciación personal' },
                    ],
                    ok: ac.nueva ? 0 : 1,
                    bien: 'Clasificación correcta: ' + (ac.nueva ? 'es una necesidad real de información.' : 'ya existe una fuente o es solo una opinión.'),
                    mal: 'Mal clasificado: ' + (ac.nueva ? 'esa necesidad sí era nueva y se perdió.' : 'eso ya existía o era opinión; llenará la operación de ruido.'),
                    cb: ok => { ac.hecha = true; if (!ok) fallo(ctx, 'Se clasificó mal una petición en la detección'); },
                });
            });
        },
        marcas() { return actores.filter(a => !a.hecha).map(a => a.an); },
        textoHud() { const b = e.bots.find(x => x.vivo); return b ? `Ruido de presión: ${Math.ceil(b.hp)}` : ''; },
        tick(dt) { dec.tick(); if (actores.every(a => a.hecha) && !dec.activa && !dec.pendientes.length) e.emit('mision_ok'); },
        cerrar() { dec.cerrar(); },
    };
    return M;
}

/* ============ ETAPA 2 · Diseño (Arena) ============
 * Cinco decisiones de diseño, cada una con dos opciones físicas: lees el
 * rótulo, tomas una pieza y la instalas en la mesa. La que elijas queda en
 * el instrumento — la mala queda como sesgo registrado. */
function mDiseno(e, ctx) {
    const PARES = [
        { tema: 'UNIVERSO', ok: 'Jóvenes 14-19 de toda Cali', mal: 'Quienes quieran responder', dMal: 'El universo se definió por voluntariedad, no por población' },
        { tema: 'MUESTRA', ok: 'Aleatoria de hogares por comuna', mal: 'Sondeo en un centro comercial', dMal: 'La muestra se tomó en un punto de conveniencia' },
        { tema: 'PREGUNTA', ok: '¿Cómo llegaste hoy al colegio?', mal: '¿No crees que el MIO es pésimo?', dMal: 'Una pregunta sugestiva quedó en el cuestionario' },
        { tema: 'PERIODICIDAD', ok: 'Cada año, el mismo mes', mal: 'Cuando haya presupuesto', dMal: 'La periodicidad quedó sujeta a disponibilidad presupuestal' },
        { tema: 'VARIABLE', ok: 'Modo principal de transporte', mal: 'Opinión sobre la administración', dMal: 'Se midió una variable ajena a la pregunta del estudio' },
    ];
    const LUGARES = [[-12, -6], [12, -6], [16, 6], [0, 8], [-16, 8]];
    const mesa = new Zona(e, { x: 0, z: -17, r: 2.4, color: 0xc98bff });
    let i = 0, lleva = null, inst = [];
    let pOk = null, pMal = null;

    function limpiarPar() {
        for (const p of [pOk, pMal]) {
            if (p && !p.recogido) { e.scene.remove(p.group); e.ents = e.ents.filter(x => x !== p); }
        }
        pOk = pMal = null;
    }
    function armarPar() {
        const par = PARES[i], [px, pz] = LUGARES[i];
        const lado = Math.random() < .5;              // true: la correcta a la izquierda
        const mk = (x, texto, esOk) => {
            const p = new Pickup(e, { y: 0, x, z: pz, color: 0xc98bff, valor: esOk ? 1 : 0 });
            p.esOk = esOk; p.dMal = par.dMal;
            etiqueta(p, texto, '#eaf2f8');
            return p;
        };
        pOk = mk(lado ? px - 2 : px + 2, par.ok, true);
        pMal = mk(lado ? px + 2 : px - 2, par.mal, false);
        e.emit('msg', `Pieza ${i + 1}/${PARES.length} — ${par.tema}: elige una opción y llévala a la mesa`);
    }

    const M = {
        obj: () => lleva
            ? `Instala «${PARES[i].tema}» en la mesa`
            : `Elige una pieza de ${PARES[i].tema} (${inst.length}/${PARES.length})`,
        iniciar() {
            armarPar();
            e.on('pickup', p => {
                if (p !== pOk && p !== pMal) return;
                lleva = p;
                // la opción no elegida se retira: la decisión ya se tomó
                const otro = p === pOk ? pMal : pOk;
                if (otro && !otro.recogido) { e.scene.remove(otro.group); e.ents = e.ents.filter(x => x !== otro); }
                e.emit('msg', 'Llevas la opción elegida a la mesa de diseño');
            });
        },
        marcas() {
            if (lleva) return [mesa];
            return [pOk, pMal].filter(p => p && !p.recogido);
        },
        textoHud() { return ''; },
        tick(dt) {
            if (lleva && mesa.contiene(e.jugador.pos)) {
                const buena = lleva.esOk;
                inst.push(buena ? 'ok' : 'mal');
                if (!buena) {
                    fallo(ctx, lleva.dMal);
                    e.emit('msg', '✗ Esa opción introduce sesgo; quedó instalada en el instrumento');
                    e.sfx.wrong();
                } else {
                    e.emit('puntos', 40);
                    e.emit('msg', '✓ Pieza correcta instalada en el diseño');
                    e.sfx.deliver();
                }
                e.particulas.emit(new THREE.Vector3(mesa.x, 1.2, mesa.z), 0xc98bff, 30);
                lleva = null; limpiarPar();
                i++;
                if (i >= PARES.length) { e.emit('mision_ok'); return; }
                armarPar();
            }
        },
        cerrar() {},
    };
    return M;
}

/* ============ ETAPA 3 · Construcción (Torres) ============
 * Montaje → piloto → corrección → capacitación, en ese orden. El piloto
 * destapa errores; saltárselo los deja para el campo, más caros. */
function mConstruccion(e, ctx) {
    const wps = wpsLibres(e, ctx);
    const dec = nuevoDecisor(e, ctx);
    const EST = {
        montaje: { a: new Antena(e, { y: 0, x: -10, z: 21, nombre: 'MONTAJE', tiempo: 1.8 }), rotulo: 'Armar el aplicativo' },
        piloto: { a: new Antena(e, { y: 0, x: 10, z: 21, nombre: 'PILOTO', tiempo: 2.2 }), rotulo: 'Prueba piloto' },
        correccion: { a: new Antena(e, { y: 0, x: 18, z: 10, nombre: 'CORRECCIÓN', tiempo: 2 }), rotulo: 'Corregir el instrumento' },
        capacitacion: { a: new Antena(e, { y: 0, x: -18, z: 10, nombre: 'CAPACITACIÓN', tiempo: 2 }), rotulo: 'Capacitar al equipo' },
    };
    let secuencia = ['montaje', 'piloto', 'correccion', 'capacitacion'];
    let paso = 0, bugs = 0, fueraOrden = 0, decidido = false, bugsEnCampo = false;

    function spawnBugs(nombres, dano) {
        nombres.forEach(nombre => {
            const p = lejosJugador(e, wps, 12);
            bot(e, ctx, [p[0], 0, p[1]], { hp: 90, dano, nombre });
        });
        bugs += nombres.length;
    }

    const M = {
        obj: () => {
            if (!decidido) return 'Monta el aplicativo (mantén E en la estación MONTAJE)';
            const esperado = secuencia[paso];
            if (!esperado) return 'Instrumento listo: revisa el informe';
            if (bugs > 0) return `El piloto destapó fallos: escanea ${bugs} error${bugs > 1 ? 'es' : ''}`;
            return `Siguiente paso: ${EST[esperado].rotulo} (mantén E)`;
        },
        iniciar() {
            e.emit('msg', 'El orden importa: MONTAJE → PILOTO → CORRECCIÓN → CAPACITACIÓN');
            e.on('antena', a => {
                const est = Object.entries(EST).find(([, s]) => s.a === a);
                if (!est) return;
                const [k, s] = est;
                const esperado = secuencia[paso];
                if (k !== esperado) {
                    resetAntena(a);
                    fueraOrden++;
                    if (fueraOrden === 3) fallo(ctx, 'Se forzó el orden de la construcción sin revisión');
                    e.emit('msg', `Todavía no toca: primero ${esperado ? EST[esperado].rotulo : 'termina los errores'}`);
                    e.sfx.wrong();
                    return;
                }
                if (k === 'correccion' && bugs > 0) {
                    resetAntena(a);
                    e.emit('msg', `Hay ${bugs} errores sin escanear: corrígelos primero`);
                    e.sfx.wrong();
                    return;
                }
                if (k === 'montaje') {
                    dec.pedir({
                        q: 'El aplicativo está montado. ¿Cómo sigue la construcción?',
                        ops: [
                            { t: 'Prueba piloto con ~30 hogares', d: 'detecta errores antes del campo, barato' },
                            { t: 'Salir directo al campo', d: 'más rápido, pero los errores aparecerán tarde' },
                        ],
                        ok: 0,
                        bien: 'Piloto programado: los errores saldrán ahora, no en campo.',
                        mal: 'Sin piloto los errores quedaron dentro; los encontrarás ya en operación.',
                        cb: ok => {
                            decidido = true;
                            if (ok) { paso++; }
                            else {
                                bugsEnCampo = true;
                                secuencia = ['montaje', 'correccion', 'capacitacion'];
                                offAntena(EST.piloto.a);
                                paso = 1;
                                fallo(ctx, 'Se salió a campo sin prueba piloto');
                            }
                        },
                    });
                    return;
                }
                if (k === 'piloto') {
                    paso++;
                    e.emit('msg', 'El piloto destapó 3 errores del instrumento — escanéalos');
                    spawnBugs(['PREGUNTA-CONFUSA', 'SALTO-ROTO', 'VALIDACIÓN-AUSENTE'], 6);
                    return;
                }
                if (k === 'correccion') {
                    paso++;
                    e.emit('puntos', 50);
                    e.emit('msg', '✓ Instrumento corregido con evidencia');
                    return;
                }
                if (k === 'capacitacion') { paso++; e.emit('puntos', 50); e.emit('msg', '✓ Equipo capacitado: el instrumento está en producción'); }
            });
            e.on('depurado', () => { if (bugs > 0) bugs--; });
        },
        marcas() {
            const m = [];
            if (bugs > 0) m.push(...e.bots.filter(b => b.vivo));
            const esperado = secuencia[paso];
            if (esperado && !(esperado === 'correccion' && bugs > 0)) m.push(EST[esperado].a);
            return m;
        },
        textoHud() { return fueraOrden ? `Activaciones fuera de orden: ${fueraOrden}` : ''; },
        tick(dt) {
            dec.tick();
            if (bugsEnCampo && secuencia[paso] === 'correccion' && bugs === 0 && !e.bots.some(b => b.vivo)) {
                bugsEnCampo = false;
                e.emit('msg', 'Sin piloto, los errores aparecieron en campo — escanéalos');
                spawnBugs(['ERROR-CAMPO-1', 'ERROR-CAMPO-2', 'ERROR-CAMPO-3'], 10);
            }
            if (paso >= secuencia.length && bugs === 0 && !dec.activa) e.emit('mision_ok');
        },
        cerrar() { dec.cerrar(); },
    };
    return M;
}

/* ============ ETAPA 4 · Recolección (Barrio) ============
 * Ocho hogares de la muestra aleatoria + dos no-respuestas que exigen
 * insistir. Los atajos (círculos naranja) son entrevistas de conveniencia:
 * suman volumen pero sesgan la muestra. */
function mRecoleccion(e, ctx) {
    const wps = wpsLibres(e, ctx);
    const N = 8;
    const pts = [...ctx.spec.puntosPickup]
        .sort((a, b) => Math.hypot(a[0], a[1] - 23) - Math.hypot(b[0], b[1] - 23));
    const atajos = pts.slice(0, 4).map(([x, z]) => {
        const p = new Pickup(e, { y: 0, x, z, color: 0xff8c42, valor: 5 });
        p.esMuestra = false;
        etiqueta(p, 'ATAJO', '#ffb076');
        return p;
    });
    const muestra = pts.slice(-N).map(([x, z], i) => {
        const p = new Pickup(e, { y: 0, x, z, color: 0x3fb1ff, valor: 10 });
        p.esMuestra = true;
        etiqueta(p, `HOGAR ${i + 1}`, '#9fd8ff');
        return p;
    });
    const resto = pts.slice(4, -N);
    const puertas = resto.slice(0, 2).map(([x, z], i) =>
        new Antena(e, { y: 0, x, z, nombre: `NO RESPUESTA ${i + 1}`, tiempo: 2.6 }));
    const kiosco = new Zona(e, { x: ctx.spec.zonaKiosco[0], z: ctx.spec.zonaKiosco[1], r: 2.6, color: 0x3fe081 });
    const nBots = 2 + (ctx.dif > 0 ? 1 : 0);
    for (let i = 0; i < nBots; i++) {
        const p = lejosJugador(e, wps, 14);
        bot(e, ctx, [p[0], 0, p[1]], { hp: 70, dano: 8, nombre: 'APATÍA-' + (i + 1) });
    }
    new Botiquin(e, { x: 0, z: -3 });
    new Botiquin(e, { x: 24, z: 16 });

    const M = {
        llevaM: 0, llevaA: 0, entregadas: 0, tomadasA: 0,
        obj: () => {
            const faltan = N - M.entregadas;
            const pv = puertas.filter(p => !p.activada).length;
            if (M.llevaM || M.llevaA) return `Deposita las entrevistas en el kiosco (${faltan} de muestra faltan)`;
            return `Entrevista hogares de la muestra (${M.entregadas}/${N})` + (pv ? ` · ${pv} no-respuesta${pv > 1 ? 's' : ''} por insistir` : '');
        },
        iniciar() {
            e.on('pickup', p => {
                if (p.esMuestra) { M.llevaM++; e.emit('puntos', 10); }
                else {
                    M.llevaA++; M.tomadasA++;
                    if (M.tomadasA <= 2) {
                        fallo(ctx, 'Se rellenó la muestra con entrevistas de conveniencia');
                        e.emit('msg', '⚠ Ese hogar no estaba en la muestra: sesgo de conveniencia');
                        e.sfx.wrong();
                    } else e.emit('msg', 'Otro atajo fuera de la muestra');
                    e.emit('puntos', 5);
                }
            });
            e.on('antena', a => {
                if (puertas.includes(a)) {
                    e.emit('puntos', 25);
                    e.emit('msg', '✓ No-respuesta recuperada: insistir también es método');
                }
            });
        },
        marcas() {
            const m = [];
            if (M.llevaM || M.llevaA) return [kiosco];
            m.push(...muestra.filter(p => !p.recogido));
            m.push(...puertas.filter(p => !p.activada));
            return m;
        },
        textoHud() {
            return `Muestra: ${M.entregadas}/${N} · llevas ${M.llevaM + M.llevaA}` +
                (M.tomadasA ? ` · atajos: ${M.tomadasA}` : '');
        },
        tick(dt) {
            if ((M.llevaM || M.llevaA) && kiosco.contiene(e.jugador.pos)) {
                M.entregadas += M.llevaM;
                e.emit('puntos', 15 * (M.llevaM + M.llevaA));
                e.emit('msg', `Kiosco: ${M.llevaM + M.llevaA} entrevista(s) depositadas`);
                e.sfx.deliver();
                M.llevaM = M.llevaA = 0;
            }
            if (M.entregadas >= N && puertas.every(p => p.activada)) e.emit('mision_ok');
        },
        cerrar() {},
    };
    return M;
}

/* ============ ETAPA 5 · Procesamiento (Pila) ============
 * Lotes de registros: el ruido rojo se escanea; los válidos verdes se
 * conservan (escanearlos degrada el dato); los atípicos amarillos hay que
 * decidir: verificar o borrar. */
function mProcesamiento(e, ctx) {
    const wps = wpsLibres(e, ctx);
    const dec = nuevoDecisor(e, ctx);
    const LOTES = [
        { ruido: 3, validos: 1, atipicos: 0 },
        { ruido: 4, validos: 2, atipicos: 1 },
        { ruido: 4, validos: 2, atipicos: 2 },
    ];
    let lote = 0, errores = 0, entreLot = 0;

    function spawnLote() {
        const L = LOTES[lote];
        for (let i = 0; i < L.ruido; i++)
            bot(e, ctx, spawn3(e, wps, 12), { hp: 70, dano: 8, nombre: 'CORRUPTO-' + (i + 1) });
        for (let i = 0; i < L.validos; i++)
            bot(e, ctx, spawn3(e, wps, 10), { hp: 50, inofensivo: true, color: 0x3fe081, nombre: 'VÁLIDO-' + (i + 1) });
        for (let i = 0; i < L.atipicos; i++) {
            const b = bot(e, ctx, spawn3(e, wps, 10),
                { hp: 50, inofensivo: true, color: 0xffd166, nombre: 'ATÍPICO-' + (i + 1) });
            b._atipico = true; b._resuelto = false;
        }
        e.emit('msg', `Lote ${lote + 1}/${LOTES.length}: escanea el ruido rojo; no alteres los válidos`);
    }

    const M = {
        obj: () => `Depura el lote ${lote + 1}/${LOTES.length}: ruido al escáner, válidos intactos`,
        iniciar() {
            spawnLote();
            e.on('escaneo_valido', d => {
                errores++;
                const eraAtipico = d.b._atipico && !d.b._resuelto;
                if (eraAtipico) { d.b._resuelto = true; }
                fallo(ctx, eraAtipico
                    ? 'Se escaneó un atípico sin verificarlo: dato alterado'
                    : 'Se alteró un registro válido durante la depuración');
                e.emit('msg', '✗ Alteraste un registro que debía conservarse');
                if (errores >= 3) e.emit('mision_fail', 'Tres registros válidos dañados: el lote quedó inservible');
            });
            e.on('depurado', () => e.emit('puntos', 15));
        },
        marcas() { return e.bots.filter(b => b.vivo); },
        textoHud() { return `Lote ${lote + 1}/${LOTES.length} · errores: ${errores}/3`; },
        tick(dt) {
            dec.tick();
            for (const b of e.bots) {
                if (!b._atipico || b._resuelto || !b.vivo) continue;
                const dj = Math.hypot(b.pos.x - e.jugador.pos.x, b.pos.z - e.jugador.pos.z);
                if (dj < 3.6) {
                    b._resuelto = 'pend';
                    dec.pedir({
                        q: `ATÍPICO: un estudiante reporta 3 h de viaje diario. ¿Qué haces?`,
                        ops: [
                            { t: 'Verificar la respuesta antes de decidir', d: 'los extremos también son realidad' },
                            { t: 'Eliminarlo: parece un error', d: 'rápido, pero puede ser un caso real' },
                        ],
                        ok: 0,
                        bien: 'Verificado: el caso era real y quedó en la base.',
                        mal: 'Borraste un caso real: el dato extremo se perdió.',
                        cb: ok => {
                            b._resuelto = true;
                            if (ok) { e.emit('puntos', 25); e.emit('msg', '✓ Atípico verificado y conservado'); }
                            else {
                                fallo(ctx, 'Se eliminó un atípico real sin verificación');
                                b.muerto = true;
                                e.scene.remove(b.group);
                            }
                        },
                    });
                }
            }
            const quedaTrabajo = e.bots.some(b => b.vivo && (!b.cfg.inofensivo || (b._atipico && !b._resuelto)));
            if (!quedaTrabajo && !dec.activa && !dec.pendientes.length) {
                if (entreLot <= 0) {
                    lote++;
                    if (lote >= LOTES.length) { e.emit('mision_ok'); return; }
                    entreLot = 2.4;
                } else {
                    entreLot -= dt;
                    if (entreLot <= 0) spawnLote();
                }
            }
        },
        cerrar() { dec.cerrar(); },
    };
    return M;
}

/* ============ ETAPA 6 · Análisis (Pila) ============
 * Las respuestas se leen y se clasifican por modo de transporte; las
 * torres crecen con cada acierto hasta dibujar el hallazgo. */
function mAnalisis(e, ctx) {
    const wps = wpsLibres(e, ctx);
    const dec = nuevoDecisor(e, ctx);
    const MODOS = [
        { nombre: 'A PIE', color: 0x35e07c },
        { nombre: 'VEHÍCULO PARTICULAR', color: 0xff8c42 },
        { nombre: 'BICI·MOTO', color: 0xc98bff },
        { nombre: 'MIO', color: 0x3fb1ff },
    ];
    const RESP = [
        ['«camino 40 minutos»', 0], ['«voy a pie con mis amigos»', 0], ['«vivo al lado del cole»', 0],
        ['«mi mamá me lleva en carro»', 1], ['«voy en la buseta de la empresa»', 1], ['«me recogen en carro»', 1],
        ['«voy en bicicleta»', 2], ['«mi hermano me lleva en moto»', 2],
        ['«tomo el MIO en la estación»', 3], ['«MIO hasta el centro»', 3], ['«dos rutas del MIO»', 3],
    ];
    ctx.spec.torres.forEach((t, i) => {
        if (t.et) t.et.visible = false;
        const sp = sprite(MODOS[i].nombre, '#' + MODOS[i].color.toString(16).padStart(6, '0'), 26);
        sp.position.set(t.x, 9.6, t.z);
        e.add(sp);
        t.modo = MODOS[i];
    });
    const pendientes = RESP.map(([txt, modo], i) => {
        const p = lejosJugador(e, wps, 8);
        const pk = new Pickup(e, { y: 0, x: p[0], z: p[1], color: 0xf4f6f7, valor: 10 });
        pk.modo = modo; pk.txt = txt; pk._errZona = false;
        etiqueta(pk, txt, '#eaf2f8', 2.7);
        return pk;
    });
    let lleva = null, entregadas = 0, malEntregadas = 0, cerrado = false;

    const M = {
        obj: () => lleva
            ? `Llevas ${lleva.txt} — ¿a qué torre va?`
            : `Clasifica respuestas por modo (${entregadas}/${pendientes.length})`,
        iniciar() {
            e.emit('msg', 'Cada respuesta es un caso: léela y deposítala en la torre de su modo');
            e.on('pickup', p => { if (pendientes.includes(p)) lleva = p; });
        },
        marcas() {
            if (lleva) return ctx.spec.torres.map(t => new THREE.Vector3(t.x, 1, t.z));
            return pendientes.filter(p => !p.recogido);
        },
        textoHud() { return `Clasificadas: ${entregadas}/${pendientes.length}` + (malEntregadas ? ` · mal: ${malEntregadas}` : ''); },
        tick(dt) {
            dec.tick();
            if (lleva) {
                const t = ctx.spec.torres.find(t => Math.hypot(t.x - e.jugador.pos.x, t.z - e.jugador.pos.z) < 2.6);
                if (t) {
                    entregadas++;
                    if (t.modo !== MODOS[lleva.modo] && !lleva._errZona) {
                        lleva._errZona = true;
                        malEntregadas++;
                        fallo(ctx, 'Una respuesta quedó clasificada en el modo equivocado');
                        e.emit('msg', `✗ Esa respuesta no va en ${t.modo.nombre}`);
                        e.sfx.wrong();
                    } else {
                        e.emit('puntos', 20);
                        e.particulas.emit(new THREE.Vector3(t.x, 2, t.z), MODOS[lleva.modo].color, 24);
                        e.sfx.deliver();
                    }
                    lleva = null;
                }
            }
            if (!cerrado && entregadas >= pendientes.length && !dec.activa) {
                cerrado = true;
                dec.pedir({
                    q: 'La torre A PIE quedó como la más alta. ¿Qué concluye el informe?',
                    ops: [
                        { t: 'La mayoría de encuestados llega a pie', d: 'describe solo lo que midió la muestra' },
                        { t: 'Caminar es la mejor opción para todos', d: 'va más allá de lo que midieron los datos' },
                    ],
                    ok: 0,
                    bien: 'Conclusión limitada a los datos: así se informa.',
                    mal: 'El dato no soporta esa conclusión; es una sobreinterpretación.',
                    cb: ok => { if (!ok) fallo(ctx, 'El análisis concluyó más de lo que midieron los datos'); e.emit('mision_ok'); },
                });
            }
        },
        cerrar() { dec.cerrar(); },
    };
    return M;
}

/* ============ ETAPA 7 · Difusión (Barrio) ============
 * Un informe, cuatro audiencias: para cada canal hay que elegir el
 * producto adecuado. Publicar mal también publica — y queda registro. */
function mDifusion(e, ctx) {
    const wps = wpsLibres(e, ctx);
    const dec = nuevoDecisor(e, ctx);
    const CANALES = [
        { x: -18, z: -14, nombre: 'PORTAL WEB',
            q: 'Portal de datos abiertos. ¿Qué publicas?',
            ops: [{ t: 'Microdatos anonimizados + ficha técnica', d: 'abiertos, reutilizables, sin identificar personas' },
                { t: 'La base completa con nombres', d: 'más transparente, pero expone encuestados' }],
            bien: 'Publicación abierta y protegida: así se difunde.',
            mal: 'Publicar datos identificables viola la protección de datos.',
            hallazgo: 'Se publicó material que expone a los encuestados' },
        { x: 18, z: -14, nombre: 'ADDA · AUDIENCIA TÉCNICA',
            q: 'Presentación ante la agencia de datos del distrito. ¿Qué entregas?',
            ops: [{ t: 'Informe técnico: método, márgenes y series', d: 'audiencia experta, detalle completo' },
                { t: 'Un meme con el resultado', d: 'vistoso, pero sin sustento técnico' }],
            bien: 'La audiencia técnica recibió el producto adecuado.',
            mal: 'Sin metodología, el hallazgo no resiste escrutinio técnico.',
            hallazgo: 'La difusión técnica salió sin sustento metodológico' },
        { x: 18, z: 14, nombre: 'PRENSA',
            q: 'Rueda de prensa sobre la operación. ¿Qué les das?',
            ops: [{ t: 'Boletín: cifras clave + advertencias del método', d: 'contexto junto al titular' },
                { t: 'Un titular exagerado sin contexto', d: 'impacto inmediato, precisión nula' }],
            bien: 'La prensa salió con cifras y contexto.',
            mal: 'El titular sin contexto se convertirá en desinformación.',
            hallazgo: 'Se alimentó a la prensa con un titular engañoso' },
        { x: -18, z: 14, nombre: 'CARTELERA BARRIAL',
            q: 'Cartelera de la comuna. ¿Qué cuelgas?',
            ops: [{ t: 'Infografía simple con el hallazgo', d: 'legible para toda la comunidad' },
                { t: 'La tabla de 200 columnas', d: 'completa pero ilegible' }],
            bien: 'La comunidad recibió el hallazgo en formato legible.',
            mal: 'El formato equivocado impide que la gente use el dato.',
            hallazgo: 'Se entregó a la comunidad un formato ilegible' },
    ];
    const canales = CANALES.map(c => ({
        ...c, hecha: false,
        zona: new Zona(e, { x: c.x, z: c.z, r: 2.6, color: 0x3fb1ff, nombre: c.nombre.split(' ')[0] }),
    }));
    const informe = new Pickup(e, { y: 0, x: 0, z: 0, color: 0xfff3a0, valor: 0 });
    etiqueta(informe, 'INFORME RUTA JOVEN', '#fff3a0');
    let lleva = false, publicados = 0, aparicion = 0;

    const M = {
        obj: () => !lleva ? 'Recoge el informe Ruta Joven (centro del barrio)'
            : `Difunde el informe en cada canal (${publicados}/${canales.length})`,
        iniciar() {
            e.on('pickup', p => {
                if (p !== informe) return;
                lleva = true;
                e.emit('msg', 'Llevas el informe: elige el producto correcto para cada audiencia');
            });
        },
        marcas() { return lleva ? canales.filter(c => !c.hecha).map(c => c.zona) : [informe]; },
        textoHud() { return `Publicaciones: ${publicados}/${canales.length}`; },
        tick(dt) {
            dec.tick();
            if (!lleva) return;
            for (const c of canales) {
                if (c.hecha || !c.zona.contiene(e.jugador.pos) || dec.activa) continue;
                c.hecha = true;
                dec.pedir({
                    q: c.q, ops: c.ops, ok: 0, bien: c.bien, mal: c.mal,
                    cb: ok => {
                        publicados++;
                        c.zona.apagar();
                        if (!ok) fallo(ctx, c.hallazgo);
                        if (publicados >= canales.length) return;
                        e.emit('msg', 'Tu difusión generó contrarréplicas: desmiente las noticias falsas');
                        for (let i = 0; i < 2; i++) {
                            const p = lejosJugador(e, wps, 10);
                            bot(e, ctx, [p[0], 0, p[1]], { hp: 80, dano: 10, nombre: 'FAKE-NEWS-' + (i + 1) });
                        }
                    },
                });
            }
            if (publicados >= canales.length && !dec.activa && !dec.pendientes.length) e.emit('mision_ok');
        },
        cerrar() { dec.cerrar(); },
    };
    return M;
}

/* ============ ETAPA 8 · Evaluación (Arena) ============
 * Los errores acumulados en la operación vuelven como hallazgos. La
 * evaluación honesta los enfrenta todos y cierra con un plan de mejora. */
function mEvaluacion(e, ctx) {
    const wps = wpsLibres(e, ctx);
    const dec = nuevoDecisor(e, ctx);
    const prev = ctx.campData || {};
    const NOMBRES = {
        deteccion: 'PETICIÓN MAL CLASIFICADA', diseno: 'SESGO DE DISEÑO',
        construccion: 'INSTRUMENTO FRÁGIL', recoleccion: 'MUESTRA SESGADA',
        procesamiento: 'DATO ALTERADO', analisis: 'SOBREINTERPRETACIÓN',
        difusion: 'DIFUSIÓN DEFICIENTE',
    };
    const oleada = [{ ronda: 1, bots: [] }];
    for (const [etapa, n] of Object.entries(prev.err || {})) {
        const veces = Math.min(2, n);
        for (let i = 0; i < veces; i++)
            oleada[0].bots.push({ hp: 90, dano: 9, nombre: NOMBRES[etapa] || 'HALLAZGO' });
    }
    if (!oleada[0].bots.length) oleada[0].bots.push({ hp: 80, dano: 8, nombre: 'REVISIÓN DE RUTINA' });
    oleada.push({ ronda: 2, bots: [{ hp: 300, dano: 15, nombre: 'HALLAZGO CRÍTICO', boss: true }] });
    let ronda = 0, espera = 1.6, vivos = 0, cerrado = false, totalErr = 0;
    totalErr = Object.values(prev.err || {}).reduce((a, b) => a + b, 0);

    function spawn(r) {
        r.bots.forEach(b => {
            const p = lejosJugador(e, wps, 12);
            const bt = bot(e, ctx, [p[0], 0, p[1]], { hp: b.hp, dano: b.dano, nombre: b.nombre });
            if (b.boss) bt.group.scale.setScalar(1.5);
        });
        vivos += r.bots.length;
        e.emit('msg', r.ronda === 1
            ? (totalErr ? `${totalErr} fallo(s) de la operación vuelven como hallazgos` : 'Operación limpia: solo queda la revisión de rutina')
            : 'HALLAZGO CRÍTICO: el cierre exige responder por todo');
    }

    const M = {
        obj: () => `Evaluación honesta: responde los hallazgos de la operación (ronda ${ronda}/2)`,
        iniciar() {
            e.on('depurado', () => { vivos--; e.emit('puntos', 25); });
        },
        marcas() { return e.bots.filter(b => b.vivo); },
        textoHud() {
            const critic = e.bots.find(b => b.vivo && b.nombre === 'HALLAZGO CRÍTICO');
            if (critic) return `HALLAZGO CRÍTICO: ${Math.ceil(critic.hp)}/300`;
            return `Ronda ${ronda}/2 · hallazgos abiertos: ${vivos} · fallos de la operación: ${totalErr}`;
        },
        tick(dt) {
            dec.tick();
            if (vivos === 0 && !dec.activa && !dec.pendientes.length) {
                if (ronda >= 2) {
                    if (!cerrado) {
                        cerrado = true;
                        dec.pedir({
                            q: 'Evaluación terminada. ¿Qué hace la operación con lo aprendido?',
                            ops: [
                                { t: 'Plan de mejora para la próxima operación', d: 'el ciclo estadístico se alimenta de sus errores' },
                                { t: 'Archivar y repetir igual', d: 'nada cambia' }],
                            ok: 0,
                            bien: 'La operación aprende: eso es calidad estadística.',
                            mal: 'Sin plan de mejora los mismos errores volverán.',
                            cb: ok => { if (!ok) fallo(ctx, 'La evaluación no dejó plan de mejora'); e.emit('mision_ok'); },
                        });
                    }
                } else {
                    espera -= dt;
                    if (espera <= 0) { espera = 1.6; ronda++; spawn(oleada[ronda - 1]); }
                }
            }
        },
        cerrar() { dec.cerrar(); },
    };
    return M;
}

export const CAMPANA = {
    deteccion: mDeteccion, diseno: mDiseno, construccion: mConstruccion,
    recoleccion: mRecoleccion, procesamiento: mProcesamiento, analisis: mAnalisis,
    difusion: mDifusion, evaluacion: mEvaluacion,
};
