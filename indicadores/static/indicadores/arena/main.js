/* Don Datico — Misiones · arranque, menú, briefing, HUD y ciclo de misión.
 * Single-player: sin red, progreso y ajustes en localStorage. */
import { Engine } from './engine.js';
import { cargarDatico } from './datico.js';
import { MAPAS } from './mapas.js';
import { CAMPANA } from './campana.js';
import { ETAPAS, CASO } from './campaign.js';
// Registro de misiones: solo las etapas de la campaña (sin misiones sueltas).
const MREG = CAMPANA;
import { HUD } from './hud.js';

const $ = id => document.getElementById(id);
const LS_KEY = 'dd_misiones_v2';
const LS_CAMP = 'dd_campana_v1';
const LS_AJ = 'dd_ajustes_v1';
const DIFS = ['Recluta', 'Operador', 'Analista'];   // 0 fácil / 1 normal / 2 difícil
const GLB_URL = window.GLB_URL;
const IMG = (window.DD_STATIC || '/static/') + 'indicadores/images/';
const LOGO_SIIED = IMG + 'unnamed.png';
const LOGO_PLAN = IMG + 'planeaci%C3%B3n.png';

const engine = new Engine($('game'));
const e = engine;
window.__eng = e;   // hook de depuración/pruebas
const hud = new HUD(e);
let mision = null, nivel = null, dif = 1, tIni = 0, killsIni = 0;
let puntos = 0;
let camp = -1;                 // etapa de campaña activa
let campCtx = null;            // {etapa, err, hallazgos} de la etapa en curso
let enPantalla = null;
let guardTimer = null;

/* ---------- Progreso y ajustes ----------
 * Guardar partida requiere sesión (window.LOGGED_IN lo inyecta el
 * template). Sin login se juega en memoria: el progreso vuelve a
 * cero al recargar. Los AJUSTES sí persisten siempre (son
 * preferencias, no partida). */
const PUEDE_GUARDAR = window.LOGGED_IN !== false;
let _memPartida = {};        // respaldo en memoria para la sesión anónima
let _memCamp = {};
function progreso() {
    if (!PUEDE_GUARDAR) return _memPartida;
    try { return JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch (x) { return {}; }
}
function guardar(id, data) {
    const p = progreso();
    p[id] = Object.assign(p[id] || {}, data);
    if (!PUEDE_GUARDAR) { _memPartida = p; return; }
    try { localStorage.setItem(LS_KEY, JSON.stringify(p)); } catch (x) {}
}
/* Progreso de campaña: {paso, pts, dif, err:{etapa:n}, hallazgos:[{etapa,texto}]}
 * paso = próxima etapa (0..8); err y hallazgos acumulan la calidad entre etapas. */
function campProgreso() {
    if (!PUEDE_GUARDAR) return Object.assign({ paso: 0, pts: 0, err: {}, hallazgos: [] }, _memCamp);
    try { return Object.assign({ paso: 0, pts: 0, err: {}, hallazgos: [] }, JSON.parse(localStorage.getItem(LS_CAMP)) || {}); }
    catch (x) { return { paso: 0, pts: 0, err: {}, hallazgos: [] }; }
}
function campGuardar(d) {
    const c = Object.assign(campProgreso(), d);
    if (!PUEDE_GUARDAR) { _memCamp = c; return; }
    try { localStorage.setItem(LS_CAMP, JSON.stringify(c)); } catch (x) {}
}

function ajustes() {
    const d = { sens: .95, fov: 74, vol: .8, calidad: 1, verFps: true, invertirY: false, sombras: true };
    try { return Object.assign(d, JSON.parse(localStorage.getItem(LS_AJ)) || {}); } catch (x) { return d; }
}
function guardarAj(a) { try { localStorage.setItem(LS_AJ, JSON.stringify(a)); } catch (x) {} }
function aplicarAjustes(a) {
    e.aplicarAjustes(a);
    $('fps').style.display = a.verFps ? '' : 'none';
}

/* ---------- Overlays ---------- */
function overlay(html, cls = '') {
    cerrarOverlay();
    enPantalla = document.createElement('div');
    enPantalla.className = 'overlay ' + cls;
    enPantalla.innerHTML = html;
    document.body.appendChild(enPantalla);
    return enPantalla;
}
function cerrarOverlay() { enPantalla?.remove(); enPantalla = null; }
const marca = () => `<div class="brandline"><img class="siied" src="${LOGO_SIIED}" alt="SIIED"><img class="planea" src="${LOGO_PLAN}" alt="Planeación"></div>`;
const pie = () => `<div class="brandfoot">SIIED · SECRETARÍA DE PLANEACIÓN · SIMULADOR DE ENTRENAMIENTO</div>`;

function htmlAjustes(a) {
    return `
    <h2 style="margin-top:10px;font-size:15px">AJUSTES</h2>
    <div class="ajrow"><label>SENSIBILIDAD</label><input id="ajsens" type="range" min=".2" max="2.4" step=".05" value="${a.sens}"><span class="val" id="v_sens">${a.sens.toFixed(2)}</span></div>
    <div class="ajrow"><label>CAMPO VISUAL</label><input id="ajfov" type="range" min="60" max="100" step="1" value="${a.fov}"><span class="val" id="v_fov">${a.fov}°</span></div>
    <div class="ajrow"><label>VOLUMEN</label><input id="ajvol" type="range" min="0" max="1" step=".05" value="${a.vol}"><span class="val" id="v_vol">${Math.round(a.vol * 100)}%</span></div>
    <div class="ajrow"><label>CALIDAD</label><select id="ajcal">
        <option value=".55" ${a.calidad === .55 ? 'selected' : ''}>Baja</option>
        <option value=".8" ${a.calidad === .8 ? 'selected' : ''}>Media</option>
        <option value="1" ${a.calidad === 1 ? 'selected' : ''}>Alta</option>
    </select><span class="val"></span></div>
    <div class="ajrow"><label>INVERTIR Y</label><select id="ajinv">
        <option value="0" ${!a.invertirY ? 'selected' : ''}>No</option>
        <option value="1" ${a.invertirY ? 'selected' : ''}>Sí</option>
    </select><span class="val"></span></div>
    <div class="ajrow"><label>SOMBRAS</label><select id="ajsom">
        <option value="1" ${a.sombras ? 'selected' : ''}>Activadas</option>
        <option value="0" ${!a.sombras ? 'selected' : ''}>Desactivadas</option>
    </select><span class="val"></span></div>
    <div class="ajrow"><label>MOSTRAR FPS</label><select id="ajfps">
        <option value="1" ${a.verFps ? 'selected' : ''}>Sí</option>
        <option value="0" ${!a.verFps ? 'selected' : ''}>No</option>
    </select><span class="val"></span></div>`;
}
function wireAjustes(o) {
    const a = ajustes();
    const upd = () => {
        a.sens = +o.querySelector('#ajsens').value;
        a.fov = +o.querySelector('#ajfov').value;
        a.vol = +o.querySelector('#ajvol').value;
        a.calidad = +o.querySelector('#ajcal').value;
        a.invertirY = o.querySelector('#ajinv').value === '1';
        a.sombras = o.querySelector('#ajsom').value === '1';
        a.verFps = o.querySelector('#ajfps').value === '1';
        o.querySelector('#v_sens').textContent = a.sens.toFixed(2);
        o.querySelector('#v_fov').textContent = a.fov + '°';
        o.querySelector('#v_vol').textContent = Math.round(a.vol * 100) + '%';
        aplicarAjustes(a); guardarAj(a);
    };
    o.querySelectorAll('#ajsens,#ajfov,#ajvol,#ajcal,#ajinv,#ajsom,#ajfps')
        .forEach(el => el.addEventListener('input', upd));
}

/* ---------- Pantallas ---------- */
function pantallaMenu() {
    e.activo = false; e.unlock(); cerrarOverlay();
    const a = ajustes(), c = campProgreso();
    const paso = Math.min(c.paso || 0, ETAPAS.length);
    const completa = paso >= ETAPAS.length;
    const track = ETAPAS.map((et, i) => {
        const st = i < paso ? 'ok' : i === paso ? 'now' : 'lock';
        return `<div class="cst ${st}" title="${i + 1}. ${et.etapa}">
            <span class="ci">${i < paso ? '✓' : i === paso ? et.icon : '·'}</span>
            <span class="cn">${et.etapa}</span></div>`;
    }).join('');
    const o = overlay(`
    <div class="card menu">
      ${marca()}
      <h1>DON DATICO</h1>
      <div class="sub">Simulador de misiones del SIIED — un jugador</div>
      <div class="difs">${DIFS.map((d, i) =>
          `<button class="dif ${i === dif ? 'on' : ''}" data-d="${i}">${d}</button>`).join('')}
      </div>
      <div class="campbox">
        <div class="camptit">CAMPAÑA · ${CASO.titulo.toUpperCase()}</div>
        <div class="camppreg">${CASO.pregunta}</div>
        <div class="camptrack">${track}</div>
        <button class="btn" id="bcamp">${completa ? '↺ REINICIAR CAMPAÑA'
            : paso > 0 ? `CONTINUAR · ETAPA ${paso + 1}/${ETAPAS.length}` : '▸ COMENZAR CAMPAÑA'}</button>
        ${c.pts ? `<div class="camppts">${c.pts} pts acumulados en la operación</div>` : ''}
      </div>
      ${htmlAjustes(a)}
      <div class="ctrl" style="margin-top:10px"><b>WASD</b> mover · <b>Shift</b> correr · <b>C/Ctrl</b> agacharse · <b>Espacio</b> saltar<br>
      <b>Clic izq. (mantener)</b> escanear · <b>Clic der.</b> enfocar · <b>R</b> recalibrar · <b>F</b> inspeccionar · <b>E</b> interactuar · <b>Esc</b> pausa</div>
      <div class="ctrl dim">El DT-7 normaliza registros corruptos: mantén el rayo sobre ellos hasta sincronizar. Aléjate de su aura de ruido para no perder señal.<br>${PUEDE_GUARDAR
          ? 'Progreso guardado en este navegador · sin conexión al servidor'
          : '⚠ Sin sesión: el progreso no se guarda — inicia sesión para conservar la campaña'}</div>
      ${pie()}
    </div>`);
    o.querySelectorAll('.dif').forEach(b => b.onclick = () => { e.sfx.click(); dif = +b.dataset.d; pantallaMenu(); });
    o.querySelector('#bcamp').onclick = () => {
        e.sfx.click();
        if (completa) { campGuardar({ paso: 0, pts: 0, err: {}, hallazgos: [] }); return pantallaMenu(); }
        pantallaBriefing(paso);
    };
    wireAjustes(o);
}

function pantallaBriefing(campIdx) {
    const et = ETAPAS[campIdx];
    const mapId = et.mapa;
    const datos = MAPAS[mapId];
    const o = overlay(`
    <div class="card brief">
      ${marca()}
      <div class="objmini">CAMPAÑA · ETAPA ${campIdx + 1}/${ETAPAS.length} · ${DIFS[dif].toUpperCase()}</div>
      <h1 style="font-size:26px">${et.etapa.toUpperCase()}</h1>
      ${campIdx === 0 ? `<div class="campcaso"><b>${CASO.titulo}</b> · ${CASO.intro}<div class="camprol">${CASO.rol}</div></div>` : ''}
      <div class="campmapa">${et.icon} territorio: ${datos.nombre}</div>
      <div class="camppreg">❓ ${et.pregunta}</div>
      <div class="objt">BRIEFING</div>
      <div class="objd">${et.lore}</div>
      <div class="campencargo"><b>TU ENCARGO</b> · ${et.encargo}</div>
      <div class="campnota">▸ ${et.nota}</div>
      <div class="campaprende">★ ${et.aprende}</div>
      <div class="datos">
        <span>📡 Escáner DT-7 · carga autorrecargable</span>
        <span>⚠ Registros de ruido activos</span>
        <span>🎯 ${DIFS[dif]}</span>
      </div>
      <button class="btn" id="bgo">INICIAR ▸</button>
      <button class="btn ghost" id="bback">◂ MENÚ</button>
      ${pie()}
    </div>`);
    o.querySelector('#bgo').onclick = () => { e.sfx.deliver(); iniciarMision(mapId, campIdx); };
    o.querySelector('#bback').onclick = () => { e.sfx.click(); pantallaMenu(); };
}

function pantallaPausa() {
    const a = ajustes();
    const o = overlay(`
    <div class="card">
      <h2>PAUSA</h2>
      <div class="objmini">${mision?.titulo || ''} — ${DIFS[dif]}</div>
      <div class="obj">${mision?.objetivo || ''}</div>
      ${htmlAjustes(a)}
      <button class="btn" id="bcont">CONTINUAR</button>
      <button class="btn ghost" id="bmenu">SALIR AL MENÚ</button>
    </div>`);
    wireAjustes(o);
    o.querySelector('#bcont').onclick = () => { e.sfx.click(); cerrarOverlay(); e.lock(); };
    o.querySelector('#bmenu').onclick = () => { e.sfx.click(); mision?.cerrar?.(); mision = null; e.limpiar(); pantallaMenu(); };
}

function grado(acc, t, k) {
    const p = acc * .6 + Math.min(1, k / 10) * .25 + Math.min(1, 180 / (t + 30)) * .15;
    return p > .85 ? 'S' : p > .7 ? 'A' : p > .5 ? 'B' : 'C';
}

function pantallaFin(ok, st = {}) {
    let sigLabel = 'REPETIR';
    let sigAccion = () => iniciarMision(nivel, camp);
    if (ok) {
        const c = campProgreso();
        const err = Object.assign({}, c.err || {});
        const hs = (c.hallazgos || []).slice();
        if (campCtx && campCtx.err) {
            err[campCtx.etapa] = (err[campCtx.etapa] || 0) + campCtx.err;
            hs.push(...campCtx.hallazgos);
        }
        campGuardar({ paso: Math.max(c.paso || 0, camp + 1), pts: (c.pts || 0) + st.pts, dif, err, hallazgos: hs });
    }
    const ultima = camp >= ETAPAS.length - 1;
    if (ok && ultima) { sigLabel = 'CERRAR LA OPERACIÓN ▸'; sigAccion = pantallaCampanaFin; }
    else if (ok) {
        const nx = ETAPAS[camp + 1];
        sigLabel = `SIGUIENTE: ETAPA ${camp + 2} · ${nx.etapa}`;
        sigAccion = () => pantallaBriefing(camp + 1);
    }
    const stats = `
      <div class="stat"><div class="v">${Math.floor(st.t / 60)}:${String(st.t % 60).padStart(2, '0')}</div><div class="k">TIEMPO</div></div>
      <div class="stat"><div class="v">${st.k}</div><div class="k">DEPURADOS</div></div>
      <div class="stat"><div class="v">${st.acc}%</div><div class="k">PRECISIÓN</div></div>
      <div class="stat"><div class="v">${st.pts}</div><div class="k">PUNTOS</div></div>`;
    const o = overlay(`
    <div class="card fin ${ok ? 'ok' : 'ko'}">
      ${marca()}
      <h2>${ok ? 'MISIÓN CUMPLIDA' : 'MISIÓN NO COMPLETADA'}</h2>
      <div class="objmini">${mision?.titulo || ''}</div>
      ${ok ? `<div class="grade">${grado(st.acc / 100, st.t, st.k)}</div>` : '<div class="big">✕</div>'}
      <div class="stats">${stats}</div>
      ${ok ? `<div class="campcierre">${ETAPAS[camp].cierre}</div>
        <div class="campaprende">★ ${ETAPAS[camp].aprende}</div>` : ''}
      ${campCtx && campCtx.err ? `<div class="camphall">⚠ ${campCtx.err} fallo${campCtx.err > 1 ? 's' : ''} de calidad quedaron en la operación — volverán en la evaluación</div>` : ''}
      ${ok && st.mejor ? '<div class="nbest" style="font-size:13px">★ ¡NUEVO RÉCORD! ★</div>' : ''}
      ${ok ? `<button class="btn" id="bsig">${sigLabel}</button>` : ''}
      <button class="btn ${ok ? 'ghost' : ''}" id="brep">REINTENTAR</button>
      <button class="btn ghost" id="bmenu">MENÚ</button>
      ${pie()}
    </div>`);
    o.querySelector('#brep').onclick = () => { e.sfx.click(); iniciarMision(nivel, camp); };
    o.querySelector('#bmenu').onclick = () => { e.sfx.click(); mision?.cerrar?.(); mision = null; e.limpiar(); pantallaMenu(); };
    o.querySelector('#bsig')?.addEventListener('click', () => { e.sfx.click(); sigAccion(); });
}

/* Cierre de la operación: resumen estilo ICED con los puntos acumulados */
function pantallaCampanaFin() {
    const c = campProgreso();
    const pts = c.pts || 0;
    const errMap = c.err || {}, hall = c.hallazgos || [];
    const totalErr = Object.values(errMap).reduce((a, b) => a + b, 0);
    const ices = Math.max(10, 100 - totalErr * 5);         // índice de calidad real acumulada
    const etapas = ETAPAS.map((et, i) => {
        const n = errMap[et.id] || 0;
        return `<div class="cst ${n ? 'ko' : 'ok'} wide"><span class="ci">${et.icon}</span><span class="cn">${i + 1}. ${et.etapa}${n ? ` · ${n} fallo${n > 1 ? 's' : ''}` : ''}</span></div>`;
    }).join('');
    const hallazgos = hall.slice(0, 6).map(h =>
        `<div class="cst ko wide"><span class="ci">⚠</span><span class="cn">${h.texto}</span></div>`).join('');
    const o = overlay(`
    <div class="card fin ok">
      ${marca()}
      <h2>OPERACIÓN CERRADA</h2>
      <div class="objmini">Las 8 etapas del ciclo estadístico completadas</div>
      <div class="grade">CALIDAD ${ices}</div>
      <div class="objd" style="text-align:center">${CASO.pregunta} — respondida con ${totalErr} fallo${totalErr === 1 ? '' : 's'} de calidad · ${pts} puntos de operación</div>
      <div class="camptrack wrap">${etapas}</div>
      ${hallazgos ? `<div class="objmini" style="margin-top:8px">— HALLAZGOS DE LA OPERACIÓN —</div><div class="camptrack wrap">${hallazgos}</div>` : '<div class="campaprende" style="text-align:center;margin-top:8px">★ Operación limpia: sin hallazgos pendientes</div>'}
      <button class="btn" id="breset">↺ NUEVA OPERACIÓN</button>
      <button class="btn ghost" id="bmenu">MENÚ</button>
      ${pie()}
    </div>`);
    o.querySelector('#breset').onclick = () => { campGuardar({ paso: 0, pts: 0, err: {}, hallazgos: [] }); pantallaMenu(); };
    o.querySelector('#bmenu').onclick = pantallaMenu;
}

/* ---------- Puntuación ---------- */
function punt(n, msg) {
    puntos += n;
    hud.score(puntos);
    if (msg) hud.msg(`${n >= 0 ? '+' : ''}${n} ${msg}`);
}

/* ---------- Ciclo de misión ---------- */
function iniciarMision(id, campIdx = -1) {
    nivel = id; camp = campIdx;
    cerrarOverlay();
    e.limpiar();
    const spec = MAPAS[id].build(e);
    e.mapa = spec;
    e.spawn(spec.spawn, spec.yaw ?? 0);
    // limpiar() liberó los listeners de 'depurado': re-registrar el global
    // (destello de sincronía + puntos) ANTES de crear la misión, que puede
    // añadir el suyo propio.
    e.on('depurado', d => {
        punt(100);
        hud.syncFlash();
        hud.depurado(d.b?.nombre || 'Registro normalizado');
        e.sfx.depurado();
    });
    const ctx = { spec, dif };
    ctx.e = e;                    // SFX y engine a disposición de la etapa
    ctx.camp = { etapa: ETAPAS[camp].id, err: 0, hallazgos: [] };
    ctx.campData = campProgreso();
    campCtx = ctx.camp;
    const mkey = ETAPAS[camp].mision;
    mision = MREG[mkey](e, ctx);
    /* Las misiones de campaña exponen obj() dinámico y no siempre titulo:
     * se adaptan al contrato {titulo, objetivo} que espera el HUD. */
    if (mision.obj && !('objetivo' in mision))
        Object.defineProperty(mision, 'objetivo', { get: () => mision.obj() });
    if (!mision.titulo)
        mision.titulo = `Etapa ${camp + 1} · ${ETAPAS[camp].etapa}`;
    mision.iniciar?.();
    tIni = e.t; killsIni = kills();
    e.stats.tOn = 0; e.stats.tTotal = 0; e.stats.depurados = 0;
    puntos = 0; hud.score(0); hud.hp(100);
    e.activo = true;
    hud.obj(mision.objetivo);
    $('hud').style.display = 'block';
    e.lock();
    // Pad + viento urbano: el barrio de noche sopla más fuerte.
    e.audio.ambient(id === 'barrio' ? [48, 72, 96] : [55, 82.5, 110], .03,
        id === 'barrio' ? .038 : .02);
    clearInterval(guardTimer);
    guardTimer = setInterval(() => {
        if (!mision) return;
        const s = Math.floor(e.t - tIni);
        $('timer').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    }, 500);
    hud.bandera(mision.titulo.toUpperCase(),
        (camp >= 0 ? `ETAPA ${camp + 1}/${ETAPAS.length} · ` : '') + DIFS[dif].toUpperCase() + ' · ' + mision.objetivo);
}
function kills() { return e.bots.filter(b => !b.vivo).length; }

function finMision(ok) {
    if (!mision) return;
    e.activo = false; e.unlock();
    const t = Math.max(0, Math.round(e.t - tIni));
    const k = kills() - killsIni;
    const acc = e.stats.tTotal > 0 ? Math.round(e.stats.tOn / e.stats.tTotal * 100) : 100;
    const st = { t, k, acc: Math.min(100, acc), pts: puntos };
    if (ok) {
        e.sfx.win();
        const key = `${nivel}_d${dif}`;
        const prev = progreso()[key];
        if (!prev || t < prev.t) { guardar(key, { t, k }); st.mejor = true; }
        hud.bandera('MISIÓN CUMPLIDA', '');
        setTimeout(() => pantallaFin(true, st), 1600);
    } else {
        e.sfx.lose();
        setTimeout(() => pantallaFin(false, st), 1500);
    }
    $('hud').style.display = 'none';
    clearInterval(guardTimer);
    mision.cerrar?.();
    mision = { titulo: mision.titulo, objetivo: mision.objetivo };
}

/* ---------- Eventos del engine ----------
 * Nota: el listener de 'depurado' se registra dentro de iniciarMision()
 * porque limpiar() libera ese canal por misión (ver engine.js). */
e.on('danio', (n, desde, hp) => { hud.hp(hp); hud.danio(desde); });
e.on('hp', v => hud.hp(v));
e.on('muerte', () => { e.sfx.death(); hud.bandera('SEÑAL PERDIDA', 'REINICIALIZANDO'); finMision(false); });
e.on('mision_ok', () => { punt(200); finMision(true); });
e.on('mision_fail', m => { hud.bandera('MISIÓN NO COMPLETADA', m || ''); finMision(false); });
e.on('msg', t => hud.msg(t));
e.on('avisto', () => e.sfx.alert());
e.on('caida', () => { if (e.jugador.vivo) { e.jugador.pos.set(...e.mapa.spawn); e.jugador.vy = 0; e.daniar(15); } });
e.on('lock', locked => {
    if (!locked && e.activo && !enPantalla) pantallaPausa();
    if (locked && enPantalla?.className.includes('overlay')) cerrarOverlay();
});
e.on('puntos', punt);
e.on('bandera', (t, s) => hud.bandera(t, s));

engine.iniciar((dt, t) => {
    if (!mision) return;
    mision.tick?.(dt, t);
    for (let i = e.bots.length - 1; i >= 0; i--) {
        if (e.bots[i].muerto) { e.scene.remove(e.bots[i].group); e.bots.splice(i, 1); }
    }
    hud.obj(mision.textoHud ? mision.textoHud() : mision.objetivo);
    hud.setMarcas(mision.marcas ? mision.marcas() : []);
    if (e.activo && !document.hidden) hud.tick(dt);
});

/* ---------- Carga ---------- */
const lf = $('loadfill');
lf.style.width = '20%';
$('loadmsg').textContent = 'CARGANDO MODELO DE OPERADOR';
cargarDatico(GLB_URL)
    .then(() => {
        lf.style.width = '100%';
        $('loadmsg').textContent = 'LISTO';
        setTimeout(() => { $('loading')?.remove(); aplicarAjustes(ajustes()); pantallaMenu(); }, 350);
    })
    .catch(err => {
        console.error(err);
        $('loading')?.remove();
        overlay(`<div class="card"><h2>Error</h2>
            <div class="obj">No cargó el modelo de Don Datico (dondaticolite.glb).
            Revisa que <code>static/indicadores/models/</code> esté servido.</div>
            <button class="btn" onclick="location.reload()">REINTENTAR</button></div>`);
    });
