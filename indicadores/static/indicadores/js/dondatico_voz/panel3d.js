/* panel3d.js — escenario 3D del presentador.
 * Monta los tiles del laboratorio como paneles flotantes en la escena
 * de Don Datico: cada figura Plotly se rasteriza con Plotly.toImage y
 * se pega a un plano con marco; KPIs/tablas/texto se dibujan a canvas.
 * El escenario (piso + telón curvo) se crea una sola vez.
 * API global: window.DDStage = { init, montar, limpiar, tick }.
 */
import * as THREE from 'three';

const S = {
    scene: null, camera: null, root: null, dom: null,
    panels: [], tw: [], t: 0, montando: false,
    ray: null, ndc: null, foco: null,
};

const _cv = (w, h) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return [c, c.getContext('2d')];
};

/* ---------- escenario ---------- */

function _piso() {
    const [cv, g] = _cv(512, 512);
    const gr = g.createRadialGradient(256, 256, 30, 256, 256, 256);
    gr.addColorStop(0, 'rgba(38,55,88,.95)');
    gr.addColorStop(.55, 'rgba(24,34,56,.75)');
    gr.addColorStop(1, 'rgba(18,26,44,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
    const tex = new THREE.CanvasTexture(cv);
    const m = new THREE.Mesh(
        new THREE.CircleGeometry(7.5, 64),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true,
                                      depthWrite: false }));
    m.rotation.x = -Math.PI / 2;
    m.position.y = 0.005;
    m.renderOrder = -2;
    return m;
}

function _telon() {
    // Muro lejano detrás de la ciudad (theta≈π → -z), r=15: queda
    // tras la jungla de cemento como horizonte difuso.
    const geo = new THREE.CylinderGeometry(15, 15, 11, 64, 1, true,
                                           Math.PI - 1.15, 2.3);
    const mat = new THREE.MeshBasicMaterial({
        color: 0x101c33, transparent: true, opacity: .88,
        side: THREE.DoubleSide, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.y = 4.4;
    m.renderOrder = -4;
    return m;
}

/* Fachada procedural: rejilla de ventanas, unas iluminadas, sobre
   concreto azul oscuro. Determinística por semilla. */
function _texEdificio(semilla) {
    const [cv, g] = _cv(128, 256);
    g.fillStyle = '#0c1526'; g.fillRect(0, 0, 128, 256);
    let rng = semilla | 1;
    const rnd = () => (rng = (rng * 9301 + 49297) % 233280) / 233280;
    for (let y = 8; y < 244; y += 14) {
        for (let x = 8; x < 116; x += 16) {
            const r = rnd();
            g.fillStyle = r > .74 ? '#ffd47e'
                        : r > .38 ? '#2b3f5f' : '#16223a';
            g.fillRect(x, y, 10, 8);
        }
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 2;
    return tex;
}

/* Jungla de cemento caleña: manzanas de edificios en arco detrás del
   escenario, con alturas variadas — los paneles flotan frente a ella
   como vallas gigantes. */
function _ciudad() {
    const grp = new THREE.Group();
    const texs = [0, 1, 2].map(i => _texEdificio(17 + i * 31));
    for (let i = 0; i < 26; i++) {
        const a = (-84 + i * (168 / 25) + (i % 3) * 1.7) * Math.PI / 180;
        const r = 9 + (i * 37 % 50) / 10;                  // 9–14
        const h = 2.4 + (i * 53 % 56) / 10;                // 2.4–8
        const w = 1.1 + (i * 29 % 12) / 10;
        const d = 1.1 + (i * 17 % 10) / 10;
        const m = new THREE.Mesh(
            new THREE.BoxGeometry(w, h, d),
            new THREE.MeshBasicMaterial({ map: texs[i % 3],
                transparent: true, opacity: .92 }));
        m.position.set(r * Math.sin(a), h / 2,
                       -r * Math.cos(a) + .5);
        m.rotation.y = -a * .4;
        grp.add(m);
        // Antena en los edificios altos
        if (h > 6.2) {
            const ant = new THREE.Mesh(
                new THREE.BoxGeometry(.04, .9, .04),
                new THREE.MeshBasicMaterial({ color: 0x1c2c48 }));
            ant.position.copy(m.position);
            ant.position.y = h + .45;
            grp.add(ant);
        }
    }
    return grp;
}

/* ---------- texturas ---------- */

function _loadPlotly() {
    if (window.Plotly) return Promise.resolve();
    return new Promise((ok, err) => {
        const s = document.createElement('script');
        s.src = (window.DD_VOZ && window.DD_VOZ.plotlyUrl)
            || 'https://cdn.plot.ly/plotly-2.35.2.min.js';
        s.onload = ok; s.onerror = err;
        document.head.appendChild(s);
    });
}

async function _texFigura(plotly, wPx, hPx) {
    await _loadPlotly();
    const layout = Object.assign({}, plotly.layout || {}, {
        width: wPx, height: hPx,
        paper_bgcolor: 'rgba(255,255,255,1)',
        plot_bgcolor: 'rgba(255,255,255,1)',
        margin: Object.assign({ t: 46, l: 52, r: 24, b: 44 },
                              (plotly.layout || {}).margin || {}),
    });
    const url = await window.Plotly.toImage(
        { data: plotly.data || [], layout },
        { format: 'png', width: wPx, height: hPx });
    const tex = new THREE.TextureLoader().load(url);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
}

function _roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
}

function _texKpi(tile, W, H) {
    const [cv, g] = _cv(W, H);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    const k = tile.plotly.kpi;
    g.fillStyle = '#64748b'; g.font = '600 26px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(String(tile.titulo || '').slice(0, 44), W / 2, 46);
    g.fillStyle = '#16336e';
    g.font = '800 96px system-ui, sans-serif';
    const valor = Number(k.valor).toLocaleString('es-CO',
        { maximumFractionDigits: 2 });
    g.fillText(valor, W / 2, H / 2 + 42);
    g.fillStyle = '#475569'; g.font = '500 28px system-ui, sans-serif';
    g.fillText(String(k.unidad || '').slice(0, 30), W / 2, H - 40);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

function _texTabla(tile, W, H) {
    const [cv, g] = _cv(W, H);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    const t = tile.plotly.tabla;
    g.fillStyle = '#16336e'; g.font = '700 26px system-ui, sans-serif';
    g.fillText(String(tile.titulo || '').slice(0, 50), 24, 42);
    g.font = '600 22px system-ui, sans-serif'; g.fillStyle = '#64748b';
    g.fillText(String(t.headers[0] || ''), 24, 82);
    g.textAlign = 'right';
    g.fillText(String(t.headers[1] || ''), W - 24, 82);
    g.textAlign = 'left';
    g.strokeStyle = '#e2e8f0'; g.beginPath();
    g.moveTo(24, 94); g.lineTo(W - 24, 94); g.stroke();
    g.font = '500 22px system-ui, sans-serif'; g.fillStyle = '#1e293b';
    (t.filas || []).slice(0, Math.floor((H - 110) / 32)).forEach((f, i) => {
        const y = 126 + i * 32;
        g.fillText(String(f[0]).slice(0, 34), 24, y);
        g.textAlign = 'right'; g.fillStyle = '#16336e';
        g.fillText(Number(f[1]).toLocaleString('es-CO',
            { maximumFractionDigits: 2 }), W - 24, y);
        g.textAlign = 'left'; g.fillStyle = '#1e293b';
    });
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

function _texTexto(tile, W, H) {
    const [cv, g] = _cv(W, H);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#16336e'; g.font = '700 28px system-ui, sans-serif';
    g.fillText(String(tile.titulo || 'Nota').slice(0, 50), 24, 48);
    g.font = '400 22px system-ui, sans-serif'; g.fillStyle = '#334155';
    const palabras = String(tile.texto || '').split(/\s+/);
    let linea = '', y = 92;
    palabras.forEach(p => {
        if (g.measureText(linea + p).width > W - 48) {
            g.fillText(linea, 24, y); y += 30; linea = '';
        }
        linea += p + ' ';
    });
    if (y < H - 20) g.fillText(linea.trim(), 24, y);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

/* Diagrama institucional: el SVG llega como URL → Image → canvas.
   Guarda tile._aspect para que el panel ajuste su alto real. */
async function _texImg(tile) {
    const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = tile.svg;
    });
    const iw = img.naturalWidth || 800, ih = img.naturalHeight || 500;
    tile._aspect = iw / ih;
    const W = Math.min(1600, iw), H = Math.round(W / tile._aspect);
    const [cv, g] = _cv(W, H);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.drawImage(img, 0, 0, W, H);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

function _wrap(g, texto, x, y, maxW, lh) {
    const palabras = String(texto || '').split(/\s+/);
    let linea = '';
    for (const p of palabras) {
        const prueba = linea ? linea + ' ' + p : p;
        if (g.measureText(prueba).width > maxW && linea) {
            g.fillText(linea, x, y); y += lh; linea = p;
        } else linea = prueba;
    }
    if (linea) { g.fillText(linea, x, y); y += lh; }
    return y;
}

/* Ficha de UNA fase de la operación estadística: número, nombre,
   qué se hace y un ejemplo práctico en caja. */
function _texFase(tile) {
    const W = 760, H = 540;
    tile._aspect = W / H;
    const [cv, g] = _cv(W, H);
    const f = tile.fase || {};
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    // Cabecera: círculo numerado + nombre.
    g.fillStyle = '#16336e';
    g.beginPath(); g.arc(64, 62, 30, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '800 34px system-ui, sans-serif';
    g.fillText(String(f.numero || ''), 64, 64);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = '#16336e';
    g.font = '700 36px system-ui, sans-serif';
    g.fillText(String(f.nombre || tile.titulo || 'Fase').slice(0, 24), 112, 76);
    g.strokeStyle = '#dbe4ee'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(24, 104); g.lineTo(W - 24, 104); g.stroke();
    // Qué se hace en la fase.
    g.fillStyle = '#0f172a';
    g.font = '400 25px system-ui, sans-serif';
    const y = _wrap(g, f.resumen, 32, 148, W - 64, 34);
    // Ejemplo práctico en caja.
    const ejTop = Math.max(y + 30, 258);
    g.fillStyle = '#eaf1f8';
    _rr(g, 24, ejTop, W - 48, H - ejTop - 32, 14); g.fill();
    g.fillStyle = '#0d3a66'; g.font = '700 22px system-ui, sans-serif';
    g.fillText(f.etiqueta || 'Ejemplo práctico', 44, ejTop + 36);
    g.fillStyle = '#1e3a5f'; g.font = '400 23px system-ui, sans-serif';
    _wrap(g, f.ejemplo, 44, ejTop + 70, W - 88, 32);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

function _rr(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
}

/* Ciclo de las 8 fases de la operación estadística (Ley 2335):
   elipse con 'Operación estadística' al centro, nodos numerados y
   flechas en sentido horario. */
function _texFases(tile) {
    const W = 1100, H = 640;
    tile._aspect = W / H;
    const [cv, g] = _cv(W, H);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#16336e';
    g.font = '700 42px system-ui, sans-serif';
    g.fillText(String(tile.titulo || 'Las 8 fases').slice(0, 60),
               W / 2, 52);
    g.font = '400 22px system-ui, sans-serif';
    g.fillStyle = '#64748b';
    g.fillText('Conforme a la Ley 2335 de 2023', W / 2, 88);

    const fases = tile.fases || [];
    const n = fases.length;
    const cx = W / 2, cy = 370, rx = 400, ry = 190;

    // órbita guía
    g.strokeStyle = '#bfdbfe'; g.lineWidth = 2; g.setLineDash([8, 7]);
    g.beginPath(); g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    g.stroke(); g.setLineDash([]);

    // centro
    g.fillStyle = '#eff6ff';
    g.beginPath(); g.ellipse(cx, cy, 148, 74, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1e40af'; g.font = '700 27px system-ui, sans-serif';
    g.fillText('Operación', cx, cy - 14);
    g.fillText('estadística', cx, cy + 15);
    g.font = '400 17px system-ui, sans-serif'; g.fillStyle = '#64748b';
    g.fillText('ciclo continuo', cx, cy + 44);

    // flechas en los puntos medios entre nodos (tangente al óvalo)
    for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (i + .5) * (Math.PI * 2 / n);
        const x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a);
        const ta = Math.atan2(ry * Math.cos(a), -rx * Math.sin(a));
        g.save(); g.translate(x, y); g.rotate(ta);
        g.beginPath(); g.moveTo(11, 0); g.lineTo(-7, -7);
        g.lineTo(-7, 7); g.closePath();
        g.fillStyle = '#60a5fa'; g.fill(); g.restore();
    }

    // nodos: empiezan arriba (-90°), en sentido horario
    for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + i * (Math.PI * 2 / n);
        const x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a);
        const label = (i + 1) + ' · ' + fases[i];
        let px = 24;
        g.font = `700 ${px}px system-ui, sans-serif`;
        while (px > 13 &&
               g.measureText(label).width > 196) {
            px -= 1; g.font = `700 ${px}px system-ui, sans-serif`; }
        const bw = Math.max(150, g.measureText(label).width + 34);
        const bh = 56;
        g.fillStyle = '#0e1a30';
        _rr(g, x - bw / 2 + 3, y - bh / 2 + 4, bw, bh, 13); g.fill();
        g.fillStyle = '#3b82f6';
        _rr(g, x - bw / 2, y - bh / 2, bw, bh, 13); g.fill();
        g.fillStyle = '#ffffff';
        g.fillText(label, x, y + 1);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

async function _texTile(tile) {
    const W = 640, H = 400;
    try {
        if (tile.tipo === 'fases' && tile.fases)
            return _texFases(tile);
        if (tile.tipo === 'fase' && tile.fase)
            return _texFase(tile);
        if (tile.tipo === 'diagrama' && tile.svg)
            return await _texImg(tile);
        if (tile.plotly && tile.plotly.data)
            return await _texFigura(tile.plotly, W, H);
        if (tile.plotly && tile.plotly.kpi) return _texKpi(tile, W, H);
        if (tile.plotly && tile.plotly.tabla) return _texTabla(tile, W, H);
        if (tile.tipo === 'texto' || tile.texto) return _texTexto(tile, W, H);
        if (tile.viz && tile.viz.tipo === 'mapa')
            return _texTexto({ titulo: tile.titulo,
                               texto: 'Mapa coroplético — ábrelo en el Laboratorio para explorarlo.' }, W, H);
    } catch (e) { /* cae al placeholder */ }
    return _texTexto({ titulo: tile.titulo || 'Tile',
                       texto: tile.error || 'Sin contenido.' }, W, H);
}

/* ---------- paneles ---------- */

function _texTitulo(texto, w) {
    // Tira superior del panel con el título del tile.
    const W = 512, H = 84;
    const [cv, g] = _cv(W, H);
    g.fillStyle = '#0e1a30'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#3b82f6'; g.fillRect(0, H - 7, W, 7);
    g.fillStyle = '#e8eef7'; g.textAlign = 'center';
    g.textBaseline = 'middle';
    let txt = String(texto || 'Visualización').slice(0, 60);
    let px = 34;
    g.font = `600 ${px}px system-ui, sans-serif`;
    while (px > 18 && g.measureText(txt).width > W - 32) {
        px -= 2; g.font = `600 ${px}px system-ui, sans-serif`; }
    g.fillText(txt, W / 2, (H - 7) / 2 + 2);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

function _panelMesh(tex, w, h, titulo) {
    const grp = new THREE.Group();
    // sombra suelta
    const sombra = new THREE.Mesh(
        new THREE.PlaneGeometry(w + .14, h + .14),
        new THREE.MeshBasicMaterial({ color: 0x000000,
            transparent: true, opacity: .25, depthWrite: false }));
    sombra.position.set(.045, -.05, -.02);
    // marco
    const marco = new THREE.Mesh(
        new THREE.PlaneGeometry(w + .07, h + .09),
        new THREE.MeshBasicMaterial({ color: 0x0e1a30,
            transparent: true, depthWrite: false }));
    marco.position.z = -.008;
    // imagen
    const img = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    // tira de título sobre el marco
    const th = .15;
    const barra = new THREE.Mesh(
        new THREE.PlaneGeometry(w + .07, th),
        new THREE.MeshBasicMaterial({ map: _texTitulo(titulo, w),
            transparent: true }));
    barra.position.set(0, h / 2 + .045 + th / 2, .001);
    grp.add(sombra, marco, img, barra);
    grp.userData.mats = grp.children.map(c => c.material);
    grp.userData.opac = grp.userData.mats.map(m => m.opacity);
    return grp;
}

function _layout(n) {
    // Muro ordenado: dos filas centradas detrás del ave, lectura
    // izquierda→derecha y de arriba abajo — nada se empalma.
    if (n <= 1) return [{ x: 0, y: 2.3, z: -3.2, ry: 0, w: 3.4, h: 2.0 }];
    if (n >= 5) {
        const top = Math.ceil(n / 2), bottom = n - top;
        const filas = [{ m: top, y: 3.12 }, { m: bottom, y: 1.5 }];
        const slots = [];
        for (const f of filas) {
            const paso = Math.min(2.75, 11.5 / Math.max(f.m, 1));
            for (let c = 0; c < f.m; c++) {
                const x = (c - (f.m - 1) / 2) * paso;
                slots.push({
                    x, y: f.y,
                    z: -4.7 - Math.abs(x) * .14,   // curva suave al fondo
                    ry: -x * .055,                 // leve giro hacia la cámara
                    w: 2.05, h: 1.45,
                });
            }
        }
        return slots;
    }
    // 2-4 paneles: arco amplio como antes.
    const abertura = Math.min(66, 24 + n * 7);   // semiancho del arco
    const slots = [];
    for (let i = 0; i < n; i++) {
        const f = n === 2 ? (i ? 1 : -1) * .5
                          : (i / (n - 1)) * 2 - 1;        // -1..1
        const a = f * abertura;
        const rad = a * Math.PI / 180;
        const alta = i % 2 === 1;                          // alterna filas
        const r = alta ? 6.0 : 4.6;
        slots.push({
            x: r * Math.sin(rad),
            y: alta ? 3.05 : 1.85,
            z: -r * Math.cos(rad) + 1.1,
            ry: -rad * .6,
            w: alta ? 2.35 : 2.0,
            h: alta ? 1.5 : 1.3,
        });
    }
    return slots;
}

function _fade(grp, a) {
    grp.userData.mats.forEach((m, i) => {
        m.opacity = grp.userData.opac[i] * a; });
}

function _tweenPanel(grp, destino, retardo) {
    const ini = {
        p: new THREE.Vector3(destino.x, destino.y - .55,
                             destino.z + .45),
        s: .7, o: 0 };
    grp.position.copy(ini.p);
    grp.scale.setScalar(ini.s);
    _fade(grp, 0);
    S.tw.push({
        grp, ini, fin: { p: new THREE.Vector3(destino.x, destino.y,
                                             destino.z), s: 1, o: 1 },
        t0: S.t + retardo, dur: .75,
    });
}

function _tieneContenido(t) {
    // Solo tiles con gráfico/KPI/tabla — nada de cuadros de texto ni
    // placeholders de mapa en la presentación.
    if (!t || typeof t !== 'object' || t.error) return false;
    if (t.tipo === 'diagrama' && t.svg) return true;
    if (t.tipo === 'fases' && t.fases && t.fases.length) return true;
    if (t.tipo === 'fase' && t.fase) return true;
    const p = t.plotly;
    return !!(p && ((p.data && p.data.length) || p.kpi || p.tabla));
}

async function montar(tiles) {
    if (!S.root || !tiles || !tiles.length) return 0;
    if (S.montando) return 0;
    S.montando = true;
    limpiar(true);
    tiles = tiles.filter(_tieneContenido);   // nada de carteles vacíos
    if (!tiles.length) { S.montando = false; return 0; }
    const slots = _layout(Math.min(tiles.length, 8));
    // Responsive: media anchura visible del frustum para clampear el arco
    const cam = S.camera, fovY = (cam ? cam.fov : 38) * Math.PI / 180;
    const aspecto = (cam && cam.aspect) || 1;
    let ok = 0;
    for (let i = 0; i < slots.length; i++) {
        const tile = tiles[i];
        const L = slots[i];
        // Clampear x al ancho visible a la profundidad del panel
        const dist = Math.max((cam ? cam.position.z : 3.45) - L.z, .5);
        const mediaW = Math.tan(fovY / 2) * dist * aspecto;
        if (Math.abs(L.x) > mediaW * .72) {
            L.x = Math.sign(L.x) * mediaW * .72;
            L.ry *= .6;                            // menos giro al estar cerca
        }
        const esc = Math.min(1, mediaW / 1.9);     // achicar si hay poco ancho
        L.w *= esc; L.h *= esc;
        try {
            const tex = await _texTile(tile);
            if (tile._aspect)
                L.h = Math.max(.7, L.w / tile._aspect); // imagen real
            const grp = _panelMesh(tex, L.w, L.h, tile.titulo);
            grp.position.set(L.x, L.y, L.z);
            grp.rotation.y = L.ry;
            grp.userData.base = { x: L.x, y: L.y, z: L.z, ry: L.ry };
            grp.userData.flotando = false;
            grp.userData.idx = i;
            grp.userData.dim = 1;                   // foco del director
            grp.userData.url = tile.fuente_url || null;  // click → fuente
            grp.userData.w = L.w;
            grp.userData.h = L.h;
            S.root.add(grp);
            S.panels.push(grp);
            _tweenPanel(grp, L, .12 * i);
            ok++;
        } catch (e) { /* tile sin textura → saltar */ }
    }
    S.montando = false;
    return ok;
}

function limpiar(instantaneo) {
    S.panels.forEach(grp => {
        S.root.remove(grp);
        grp.traverse(o => {
            if (o.material) {
                if (o.material.map) o.material.map.dispose();
                o.material.dispose();
            }
            if (o.geometry) o.geometry.dispose();
        });
    });
    S.panels = [];
    S.tw = S.tw.filter(t => !t.grp.userData || !t.grp.userData.base);
}

function _tick(dt) {
    S.t += dt;
    for (let i = S.tw.length - 1; i >= 0; i--) {
        const tw = S.tw[i];
        const p = Math.min(Math.max((S.t - tw.t0) / tw.dur, 0), 1);
        const e = 1 - Math.pow(1 - p, 3);            // easeOutCubic
        tw.grp.position.lerpVectors(tw.ini.p, tw.fin.p, e);
        const s = tw.ini.s + (tw.fin.s - tw.ini.s) * e;
        tw.grp.scale.setScalar(s);
        _fade(tw.grp, tw.ini.o + (tw.fin.o - tw.ini.o) * e);
        if (p >= 1) {
            tw.grp.userData.flotando = true;
            S.tw.splice(i, 1);
        }
    }
    // flotación sutil + atenuación de los paneles no enfocados
    S.panels.forEach(g => {
        if (!g.userData.flotando) return;
        const b = g.userData.base;
        g.position.y = b.y + Math.sin(S.t * .9 + g.userData.idx * 1.3) * .012;
        const objetivo = (S.foco == null || g.userData.idx === S.foco)
            ? 1 : .1;
        const dim = g.userData.dim + (objetivo - g.userData.dim)
            * Math.min(1, dt * 4.5);
        if (Math.abs(dim - g.userData.dim) > .001) {
            g.userData.dim = dim;
            _fade(g, dim);
        }
    });
}

/* El director de cámara pide foco: los demás paneles se atenúan para
   que nada tape el acercamiento. ``null`` restaura todos. */
function enfocar(idx) {
    S.foco = (idx == null) ? null : idx;
}

/* Raycastea un evento de puntero contra los paneles y devuelve el
   GRUPO del panel (los hits caen en los meshes hijos). */
function _pick(ev) {
    if (!S.dom || !S.ray || !S.panels.length) return null;
    const r = S.dom.getBoundingClientRect();
    S.ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1,
              -((ev.clientY - r.top) / r.height) * 2 + 1);
    S.ray.setFromCamera(S.ndc, S.camera);
    const hits = S.ray.intersectObjects(S.panels, true);
    for (const h of hits) {
        let o = h.object;
        while (o && o !== S.root) {
            if (o.userData && o.userData.url) return o;
            o = o.parent;
        }
    }
    return null;
}

function init(scene, camera, dom) {
    if (S.root) return;
    S.scene = scene; S.camera = camera; S.dom = dom || null;
    S.root = new THREE.Group();
    S.root.add(_telon());          // el piso/tarima ya lo crea el presentador
    S.root.add(_ciudad());         // jungla de cemento caleña
    scene.add(S.root);
    if (dom) {
        S.ray = new THREE.Raycaster();
        S.ndc = new THREE.Vector2();
        // Click en un panel → abrir su fuente en pestaña nueva
        dom.addEventListener('click', ev => {
            const p = _pick(ev);
            if (p) window.open(p.userData.url, '_blank', 'noopener');
        });
        // Hover → cursor de enlace
        dom.addEventListener('pointermove', ev => {
            dom.style.cursor = _pick(ev) ? 'pointer' : '';
        });
    }
}

function paneles() {
    // Posiciones/dimensiones de los paneles — para el director de cámara.
    return S.panels.map(g => ({ pos: g.position.clone(),
        w: g.userData.w || 1.2, h: g.userData.h || .8,
        ry: g.rotation.y, idx: g.userData.idx }));
}

window.DDStage = { init, montar, limpiar, paneles, enfocar, tick: _tick };
