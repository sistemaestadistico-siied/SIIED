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
    // Cielo de atardecer caleño sobre la cordillera: violeta-azul
    // arriba → banda dorada a la altura del skyline (foto de ref.).
    const [cv, g] = _cv(64, 512);
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0.00, '#1c2b4e');   // nubes altas azul violáceo
    gr.addColorStop(0.30, '#41507a');
    gr.addColorStop(0.44, '#8a6a5e');   // transición cálida
    gr.addColorStop(0.52, '#d98f4a');
    gr.addColorStop(0.60, '#ffc76e');   // oro pleno sobre el skyline
    gr.addColorStop(0.75, '#e8a556');
    gr.addColorStop(1.00, '#7a4d35');   // base ocre tras los cerros
    g.fillStyle = gr; g.fillRect(0, 0, 64, 512);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const geo = new THREE.CylinderGeometry(15, 15, 11, 64, 1, true);
    const mat = new THREE.MeshBasicMaterial({
        map: tex, side: THREE.DoubleSide, depthWrite: false,
        fog: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.y = 4.4;
    m.renderOrder = -4;
    return m;
}

/* Fachada procedural: rejilla de ventanas, unas iluminadas, sobre
   concreto azul oscuro. Determinística por semilla. */
function _texEdificio(semilla, base) {
    const [cv, g] = _cv(128, 256);
    g.fillStyle = base; g.fillRect(0, 0, 128, 256);
    let rng = semilla | 1;
    const rnd = () => (rng = (rng * 9301 + 49297) % 233280) / 233280;
    for (let y = 8; y < 244; y += 14) {
        for (let x = 8; x < 116; x += 16) {
            const r = rnd();
            g.fillStyle = r > .76 ? '#ffd08a'        // ventana encendida
                        : r > .44 ? '#4a5468'        // vidrio azulado
                        : '#333b4c';                 // sombra de fachada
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
    // Paleta de la foto: concreto gris, terracota, pizarra, crema,
    // vidrio oscuro y ladrillo — sobre ventanas ámbar encendidas.
    const PALETA = ['#7d7f88', '#a08a74', '#5d6472', '#b5a894',
                    '#3d4553', '#8c7568'];
    const texs = PALETA.map((c, i) => _texEdificio(17 + i * 31, c));
    let k = 0;
    const ERM_X = _ERM_X, ERM_Z = _ERM_Z;
    const meter = (a, r, h, w, d) => {
        const px = r * Math.sin(a), pz = -r * Math.cos(a) + .5;
        const ex = px - ERM_X, ez = pz - ERM_Z;
        if (ex * ex + ez * ez < 3.6) return;   // nadie se le encima
        const m = new THREE.Mesh(
            new THREE.BoxGeometry(w, h, d),
            new THREE.MeshBasicMaterial({ map: texs[k++ % 6] }));
        m.position.set(px, h / 2, pz);
        m.rotation.y = -a * .4;
        grp.add(m);
        if (h > 6) {                          // antena en los altos
            const ant = new THREE.Mesh(
                new THREE.BoxGeometry(.04, .8, .04),
                new THREE.MeshBasicMaterial({ color: 0x2a3648 }));
            ant.position.copy(m.position);
            ant.position.y = h + .4;
            grp.add(ant);
        }
        return m;
    };
    // Núcleo del centro: torres ±32° — la masa urbana que abraza
    // a la Torre de Cali. Alturas 2–3.8 para que el cielo quede
    // por encima en el encuadre (tope visible ≈4.8 a r≈11).
    for (let i = 0; i < 18; i++) {
        const a = (-32 + i * 3.7 + (i % 3) * .8) * Math.PI / 180;
        meter(a, 10.6 + (i * 23 % 24) / 10,
              2.0 + (i * 41 % 18) / 10,        // 2.0–3.8
              1.1 + (i * 29 % 12) / 10, 1.1 + (i * 17 % 10) / 10);
    }
    // Segunda fila detrás del núcleo: da paralaje al paneo.
    for (let i = 0; i < 14; i++) {
        const a = (-56 + i * 8.0 + (i % 4) * 1.2) * Math.PI / 180;
        meter(a, 12.9 + (i * 19 % 18) / 10,
              1.5 + (i * 37 % 15) / 10,
              1.2 + (i * 31 % 14) / 10, 1.2);
    }
    // Sprawl residencial hacia los costados: manzanas bajas que
    // envuelven hasta ±100° para que el paneo no muestre corte.
    for (let i = 0; i < 24; i++) {
        const a = (-100 + i * 8.4) * Math.PI / 180;
        if (Math.abs(a) < .55) continue;       // el centro ya es denso
        meter(a, 11.4 + (i * 13 % 22) / 10,
              .8 + (i * 17 % 10) / 10,
              .85 + (i * 23 % 8) / 10, .85);
    }
    // 🏙️ Torre de Cali — centro-derecha como en la foto: vidrio
    // oscuro con la corona encendida, se separa ~1.5 del núcleo.
    const tc = new THREE.Mesh(
        new THREE.BoxGeometry(1.0, 5.2, 1.0),
        new THREE.MeshBasicMaterial({ map: _texEdificio(7, '#232a38') }));
    tc.position.set(2.1, 2.6, -11.7);
    grp.add(tc);
    const corona = new THREE.Mesh(
        new THREE.BoxGeometry(1.05, .13, 1.05),
        new THREE.MeshBasicMaterial({ color: 0xffc978 }));
    corona.position.set(2.1, 5.25, -11.7); grp.add(corona);
    const antTc = new THREE.Mesh(
        new THREE.BoxGeometry(.04, .7, .04),
        new THREE.MeshBasicMaterial({ color: 0x1a2230 }));
    antTc.position.set(2.1, 5.8, -11.7); grp.add(antTc);
    return grp;
}

/* ---------- hitos urbanos de Cali ----------

   Caleñización de la urbe (los mismos hitos del detalle 3D por
   subtema, adaptados a la escala nocturna del escenario):
   - Cordillera con Cristo Rey y Cerro de las Tres Cruces, que
     asoma por encima del telón como horizonte de la ciudad.
   - Río Cali con cauce sinuoso entre la tarima y los edificios.
   - Gato de Tejada en bronce sobre la ribera.
   - La Ermita: silueta gótica pálida entre las torres.
   - Torre de Cali: la torre más alta y oscura del centro. */

const _ERM_X = 7.6, _ERM_Z = -10.0;      // zona libre de La Ermita

const _MAT = {
    cerro:  new THREE.MeshBasicMaterial({ color: 0x4a5b80, fog: false }),
    cerro2: new THREE.MeshBasicMaterial({ color: 0x3d4e6e, fog: false }),
    cristo: new THREE.MeshBasicMaterial({ color: 0xf0e6d2, fog: false }),
    rio:    new THREE.MeshBasicMaterial({ color: 0x2f5f84,
            transparent: true, opacity: .85 }),
    ribera: new THREE.MeshBasicMaterial({ color: 0x4a4238 }),
    gato:   new THREE.MeshBasicMaterial({ color: 0x8b7355 }),
    ermita: new THREE.MeshBasicMaterial({ color: 0xd9cfba }),
    luz:    new THREE.MeshBasicMaterial({ color: 0xffc978, fog: false }),
};

function _hitosCali() {
    const grp = new THREE.Group();

    /* 🌱 Pradera que cubre todo el suelo fuera de la tarima —
       verde donde pisa la ciudad, marrón tierra hacia los
       costados. Sin esto los giros de cámara mostraban el
       vacío pálido de la niebla. */
    const prado = new THREE.Mesh(
        new THREE.CircleGeometry(22, 48),
        new THREE.MeshBasicMaterial({ color: 0x3f5238 }));
    prado.rotation.x = -Math.PI / 2;
    prado.position.set(0, .004, 0);
    grp.add(prado);

    /* ⛰️ Cordillera Occidental — crestas por encima del telón
       (muro r=15, tope y≈9.9): las cimas se recortan contra el
       cielo como la silueta andina al oeste de Cali. */
    const picos = [
        // [x, z, base, alto] — cresta lejana y baja: el borde
        // violeta entre la ciudad y el cielo dorado.
        [-11.5, -15.5, 3.0, 4.4],    // Cerro de las Tres Cruces
        [ -7.0, -16.0, 3.6, 5.0],    // Cerro Cristo Rey
        [ -2.0, -16.5, 3.3, 3.6],
        [  3.5, -16.5, 3.5, 4.1],
        [  8.5, -16.0, 3.0, 3.6],
        [ 13.0, -15.5, 2.6, 3.2],
    ];
    for (const [x, z, rb, h] of picos) {
        const p = new THREE.Mesh(
            new THREE.CylinderGeometry(rb * .28, rb, h, 7),
            x === -7 ? _MAT.cerro : _MAT.cerro2);   // cerro del Cristo más claro
        p.position.set(x, h / 2, z);
        grp.add(p);
    }
    // Fila de crestas bajas de relleno, extendida a los costados
    for (let i = 0; i < 12; i++) {
        const c = new THREE.Mesh(
            new THREE.ConeGeometry(1.9 + (i * 7 % 12) / 10,
                                   1.9 + (i * 11 % 14) / 10, 5),
            _MAT.cerro2);
        c.position.set(-19 + i * 3.5,
                       (1.9 + (i * 11 % 14) / 10) / 2,
                       -16.2 - (i % 3) * .9);
        grp.add(c);
    }

    /* ✝️ Cerro de las Tres Cruces — tres cruces blancas en la cima */
    [-0.95, 0, 0.95].forEach(dx => {
        const palo = new THREE.Mesh(
            new THREE.BoxGeometry(.07, .6, .07), _MAT.cristo);
        palo.position.set(-11.5 + dx, 4.4 + .3, -15.5);
        grp.add(palo);
        const trave = new THREE.Mesh(
            new THREE.BoxGeometry(.38, .07, .07), _MAT.cristo);
        trave.position.set(-11.5 + dx, 4.4 + .44, -15.5);
        grp.add(trave);
    });

    /* 🕊️ Cristo Rey — brazos abiertos sobre el pedestal,
       el vigilante blanco del suroeste */
    const cr = new THREE.Group();
    const ped = new THREE.Mesh(
        new THREE.CylinderGeometry(.35, .5, 1.1, 8),
        new THREE.MeshBasicMaterial({ color: 0x9aa0a6 }));
    ped.position.y = .55; cr.add(ped);
    const tunica = new THREE.Mesh(
        new THREE.CylinderGeometry(.2, .34, 1.35, 8), _MAT.cristo);
    tunica.position.y = 1.78; cr.add(tunica);
    const torso = new THREE.Mesh(
        new THREE.CylinderGeometry(.17, .2, .55, 8), _MAT.cristo);
    torso.position.y = 2.72; cr.add(torso);
    const cabeza = new THREE.Mesh(
        new THREE.SphereGeometry(.19, 8, 8), _MAT.cristo);
    cabeza.position.y = 3.12; cr.add(cabeza);
    const brazo = new THREE.CylinderGeometry(.07, .06, 1.65, 6);
    for (const sgn of [-1, 1]) {
        const b = new THREE.Mesh(brazo, _MAT.cristo);
        b.rotation.z = sgn * Math.PI / 2;
        b.rotation.x = -.12;
        b.position.set(sgn * .82, 2.7, .1);
        cr.add(b);
    }
    cr.scale.setScalar(.75);
    cr.position.set(-7, 4.9, -16.0);        // en la cima del cerro
    grp.add(cr);

    /* 🌊 Río Cali — cauce sinuoso entre la tarima (r 7.5) y las
       torres del centro (r 9+): su S azul cruza de poniente a
       oriente por la ribera. */
    for (let i = 0; i < 22; i++) {
        const x = -14 + i * 1.33;
        const z = -8.6 + Math.sin(i * .55 + .8) * .9;
        const cauce = new THREE.Mesh(
            new THREE.PlaneGeometry(1.4, 1.6), _MAT.rio);
        cauce.rotation.x = -Math.PI / 2;
        cauce.rotation.z = Math.sin(i * .55 + .8) * .25;
        cauce.position.set(x, .012, z);
        grp.add(cauce);
        for (const lado of [-1, 1]) {
            const orilla = new THREE.Mesh(
                new THREE.PlaneGeometry(1.4, .3), _MAT.ribera);
            orilla.rotation.x = -Math.PI / 2;
            orilla.rotation.z = Math.sin(i * .55 + .8) * .25;
            orilla.position.set(x, .008,
                                z + lado * (.8 + .15));
            grp.add(orilla);
        }
    }

    /* 🐈 Gato de Tejada — bronce de Tejadita junto a la ribera
       sur, mirando la tarima como mira el río de verdad */
    const gato = new THREE.Group();
    const gbase = new THREE.Mesh(
        new THREE.CylinderGeometry(.42, .5, .22, 8),
        new THREE.MeshBasicMaterial({ color: 0x6a6a6a }));
    gbase.position.y = .11; gato.add(gbase);
    const gcuerpo = new THREE.Mesh(
        new THREE.SphereGeometry(.22, 10, 10), _MAT.gato);
    gcuerpo.scale.set(1, 1.35, .85);
    gcuerpo.position.y = .55; gato.add(gcuerpo);
    const gcabeza = new THREE.Mesh(
        new THREE.SphereGeometry(.15, 10, 10), _MAT.gato);
    gcabeza.position.set(0, .85, .06); gato.add(gcabeza);
    const oreja = new THREE.ConeGeometry(.055, .12, 4);
    for (const sgn of [-1, 1]) {
        const o = new THREE.Mesh(oreja, _MAT.gato);
        o.position.set(sgn * .09, .98, .03);
        o.rotation.z = sgn * -.25;
        gato.add(o);
    }
    const hocico = new THREE.Mesh(
        new THREE.SphereGeometry(.07, 8, 8), _MAT.gato);
    hocico.scale.set(.8, .6, .7);
    hocico.position.set(0, .8, .18); gato.add(hocico);
    const cola = new THREE.Mesh(
        new THREE.CylinderGeometry(.04, .02, .5, 6), _MAT.gato);
    cola.position.set(.22, .55, -.2);
    cola.rotation.z = -.5; cola.rotation.x = .35;
    gato.add(cola);
    gato.position.set(5.6, 0, -7.3);
    gato.rotation.y = Math.PI * .88;      // de espaldas al río
    grp.add(gato);

    /* ⛪ La Ermita — aguja gótica de la foto: una sola torre alta
       con pináculo que se afila hacia el cielo, torrecitas bajas
       en las esquinas de la fachada y puerta dorada. */
    const erm = new THREE.Group();
    const piedra = _MAT.ermita;                        // azul-gris pálido
    const filo = new THREE.MeshBasicMaterial({ color: 0xd8dfe5 });
    // Nave alargada con gablete sobre la fachada
    const nave = new THREE.Mesh(
        new THREE.BoxGeometry(1.35, 1.65, 2.2), piedra);
    nave.position.y = .82; erm.add(nave);
    const techo = new THREE.Mesh(
        new THREE.ConeGeometry(.92, .75, 4), filo);
    techo.position.y = 2.0; techo.rotation.y = Math.PI / 4;
    erm.add(techo);
    // Cuerpo de la torre central (el característico de La Ermita)
    const torre = new THREE.Mesh(
        new THREE.BoxGeometry(.62, 2.3, .62), piedra);
    torre.position.set(0, 1.15, .95); erm.add(torre);
    // Aguja: dos conos decrecientes apilados — se afila al cielo
    const aguja1 = new THREE.Mesh(
        new THREE.ConeGeometry(.42, 1.05, 8), filo);
    aguja1.position.set(0, 2.85, .95); erm.add(aguja1);
    const aguja2 = new THREE.Mesh(
        new THREE.ConeGeometry(.22, .9, 8), filo);
    aguja2.position.set(0, 3.75, .95); erm.add(aguja2);
    // Cruz coronando la aguja
    const cruzV = new THREE.Mesh(
        new THREE.BoxGeometry(.035, .3, .035), filo);
    cruzV.position.set(0, 4.3, .95); erm.add(cruzV);
    const cruzH = new THREE.Mesh(
        new THREE.BoxGeometry(.16, .035, .035), filo);
    cruzH.position.set(0, 4.32, .95); erm.add(cruzH);
    // Torrecitas bajas en las cuatro esquinas de la fachada
    for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
        const t = new THREE.Mesh(
            new THREE.BoxGeometry(.22, 1.35, .22), piedra);
        t.position.set(sx * .58, .68, sz * .98);
        erm.add(t);
        const p = new THREE.Mesh(
            new THREE.ConeGeometry(.16, .5, 4), filo);
        p.position.set(sx * .58, 1.6, sz * .98);
        p.rotation.y = Math.PI / 4;
        erm.add(p);
    }
    // Pináculos del arbotante en los flancos de la nave
    for (const sgn of [-1, 1]) {
        for (let z = -.6; z <= .6; z += .6) {
            const pin = new THREE.Mesh(
                new THREE.ConeGeometry(.09, .4, 4), filo);
            pin.position.set(sgn * .7, 1.85, z);
            pin.rotation.y = Math.PI / 4;
            erm.add(pin);
        }
    }
    // Puerta dorada de la fachada
    const puerta = new THREE.Mesh(
        new THREE.BoxGeometry(.34, .5, .06), _MAT.luz);
    puerta.position.set(0, .25, 1.12); erm.add(puerta);
    erm.position.set(_ERM_X, 0, _ERM_Z);
    erm.rotation.y = -.12;
    grp.add(erm);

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
    const acento = f.acento || '#16336e';
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
    // Cabecera: círculo numerado + nombre + etiqueta de tipo.
    g.fillStyle = acento;
    g.beginPath(); g.arc(64, 62, 30, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '800 34px system-ui, sans-serif';
    g.fillText(String(f.numero || ''), 64, 64);
    g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    g.fillStyle = acento;
    g.font = '700 36px system-ui, sans-serif';
    g.fillText(String(f.nombre || tile.titulo || 'Fase').slice(0, 24), 112, 70);
    if (f.badge) {
        g.font = '600 18px system-ui, sans-serif';
        g.fillStyle = '#5b7a99';
        g.fillText(String(f.badge).toUpperCase().slice(0, 34), 112, 98);
    }
    g.strokeStyle = '#dbe4ee'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(24, 116); g.lineTo(W - 24, 116); g.stroke();
    // Qué se hace en la fase / de qué trata la operación.
    g.fillStyle = '#0f172a';
    g.font = '400 25px system-ui, sans-serif';
    const y = _wrap(g, f.resumen, 32, 156, W - 64, 34);
    // Caja destacada (ejemplo en fases, ficha en OOEE).
    const ejTop = Math.max(y + 30, 262);
    g.fillStyle = f.caja || '#eaf1f8';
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
    S.root.add(_hitosCali());      // Cali: cordillera, río, hitos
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
