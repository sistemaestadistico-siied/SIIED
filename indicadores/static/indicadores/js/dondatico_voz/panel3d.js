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
    fx: [],   // efectos ambientales: update(t, dt) por frame
};

/* Escenario según la experiencia: conversación (default) recrea la
   Calle del Sabor de noche — cañón de edificios, banners rojo/amarillo
   con bombillos y letrero de neón. Consulta conserva el atardecer de
   la jungla de cemento para el paneo profundo. */
const NOCHE = !window.DD_VOZ || window.DD_VOZ.modoUi !== 'consulta';

const _cv = (w, h) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return [c, c.getContext('2d')];
};

/* ---------- Sistema de diseño (materiales + tipografía) ----------
 * Tarjeta clara compartida por figuras, KPIs, tablas y notas:
 * esquinas redondeadas, gradiente casi blanco y hairline fino — las
 * tarjetas "flotan" sobre el atardecer en vez de colgar de un marco
 * oscuro. Tipografía con tracking por tamaño (negativo en cifras
 * grandes, positivo en etiquetas pequeñas). */
const FONT = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';

function _rrPath(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
}
/* Abre el clip redondeado + fondo de tarjeta. Cerrar con _tarjetaFin. */
function _tarjetaIni(g, W, H) {
    g.save();
    _rrPath(g, 0, 0, W, H, 18); g.clip();
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, '#ffffff');
    gr.addColorStop(1, '#f2f5f9');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
}
/* Suelta el clip y dibuja el hairline del borde. */
function _tarjetaFin(g, W, H) {
    g.restore();
    g.strokeStyle = 'rgba(15,23,42,.08)'; g.lineWidth = 2;
    _rrPath(g, 1, 1, W - 2, H - 2, 17); g.stroke();
}
function _track(g, px) {        // letter-spacing contextual, si existe
    if ('letterSpacing' in g) g.letterSpacing = px + 'px';
}
function _cvTex(cv) {
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return t;
}
let _texSombraC = null;
function _texSombra() {         // sombra difusa cacheada (tamaño fijo)
    if (_texSombraC) return _texSombraC;
    const [cv, g] = _cv(512, 512);
    const gr = g.createRadialGradient(256, 256, 90, 256, 256, 250);
    gr.addColorStop(0, 'rgba(4,10,24,.42)');
    gr.addColorStop(.7, 'rgba(4,10,24,.14)');
    gr.addColorStop(1, 'rgba(4,10,24,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
    _texSombraC = new THREE.CanvasTexture(cv);
    return _texSombraC;
}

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
    const torres = [];              // para las ventanas que despiertan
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
        torres.push({ m, w, d, h });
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

    /* FX: las ventanas que despiertan — al caer la tarde la ciudad
       se va prendiendo ventana a ventana, cada una en su momento.
       Planos aditivos diminutos sobre las caras que miran al origen;
       aparecen escalonados y se quedan encendidas. */
    if (torres.length) {
        const ventanas = [];
        for (let i = 0; i < 46; i++) {
            const T = torres[(i * 37) % torres.length];
            const { m, w } = T;
            const dir = m.position.clone().setY(0).multiplyScalar(-1).normalize();
            const lat = new THREE.Vector3(-dir.z, 0, dir.x);
            const offL = (((i * 13) % 10) / 10 - .5) * w * .7;
            const altoM = m.position.y * 2;          // h de la torre
            const yy = .45 + ((i * 29) % 100) / 100 * Math.max(altoM - .8, .4);
            const v = new THREE.Mesh(
                new THREE.PlaneGeometry(.09, .12),
                new THREE.MeshBasicMaterial({
                    color: 0xffc668, transparent: true, opacity: 0,
                    depthWrite: false, blending: THREE.AdditiveBlending }));
            v.position.copy(m.position)
                .addScaledVector(dir, .58).addScaledVector(lat, offL);
            v.position.y = Math.min(yy, altoM - .22);
            v.lookAt(0, v.position.y, 0);
            grp.add(v);
            ventanas.push({ v, tOn: 3 + ((i * 53) % 58) });
        }
        S.fx.push(t => ventanas.forEach(({ v, tOn }) => {
            if (t < tOn) return;
            const op = Math.min(.85, (t - tOn) * .5);
            if (v.material.opacity !== op) v.material.opacity = op;
        }));
    }

    /* FX: nubes lentas del atardecer — masas suaves rosadas
       cruzando muy despacio por encima del skyline. El sprite del
       bombillo estirado hace de nube difusa sin textura nueva. */
    const nubes = [];
    for (let i = 0; i < 4; i++) {
        const nube = new THREE.Mesh(
            new THREE.PlaneGeometry(4.6 + i * 1.6, 1.2 + i * .3),
            new THREE.MeshBasicMaterial({
                map: _texBombillo(), color: 0xe89a8a, transparent: true,
                opacity: .22, depthWrite: false }));
        nube.position.set(-12 + i * 7, 6.1 + (i % 2) * 1.5, -13.6);
        grp.add(nube);
        nubes.push(nube);
    }
    S.fx.push(t => nubes.forEach((n, i) => {
        n.position.x = -16 + ((t * (.14 + i * .035) + i * 9.3) % 32);
    }));

    /* FX: bandadas de loros al atardecer — las 6-7pm en Cali son de
       ellos. Cruce en formación de V con aleteo desfasado; vuelan,
       se van, y otra bandada vuelve al rato. */
    const bandada = new THREE.Group();
    for (let i = 0; i < 6; i++) {
        const b = new THREE.Mesh(
            new THREE.PlaneGeometry(.42, .42),
            new THREE.MeshBasicMaterial({
                map: _texAve(), transparent: true, depthWrite: false }));
        // formación en V: el líder adelante, dos alas escalonadas
        const ladoM = i % 2 ? 1 : -1, fila = Math.ceil(i / 2);
        b.position.set(ladoM * fila * .55, 6.6 - fila * .12, -13.2 - fila * .4);
        bandada.add(b);
    }
    grp.add(bandada);
    S.fx.push(t => {
        const ciclo = t % 34;
        if (ciclo < 24) {
            bandada.visible = true;
            bandada.position.x = -17 + (ciclo / 24) * 34;
            bandada.position.y = Math.sin(t * .5) * .25;
            bandada.children.forEach((b, i) => {
                b.scale.y = 1 + Math.sin(t * 7 + i * 1.3) * .32;   // aleteo
            });
        } else bandada.visible = false;
    });

    // FX compartido: polen dorado flotando en la luz del atardecer
    _fxPolvo(grp, 130, 0, 2.2, -4, 6, 2.2, 6, 0xffe0a8, .045);

    return grp;
}

/* ---------- Calle del Sabor de noche ----------
   Recreación de la postal: cañón urbano estrecho, dos filas de
   edificios con ventanas cálidas, y un toldo de banners verticales
   rojo/amarillo colgados sobre la calle con guirnaldas de bombillos.
   El letrero "CALLE DEL SABOR" cruza la calle en neón dorado y el
   asfalto húmedo devuelve las luces. */

function _texCieloNoche() {
    const [cv, g] = _cv(128, 512);
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0.00, '#030614');   // zenit casi negro
    gr.addColorStop(0.35, '#0a1128');
    gr.addColorStop(0.62, '#16204a');   // horizonte azul profundo
    gr.addColorStop(0.82, '#241d3a');   // bruma violeta de la ciudad
    gr.addColorStop(1.00, '#33241f');   // resplandor cálido rasante
    g.fillStyle = gr; g.fillRect(0, 0, 128, 512);
    // Estrellas: puntos diminutos, más densas arriba
    let rng = 77;
    const rnd = () => (rng = (rng * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < 140; i++) {
        const y = rnd() * 300;
        const a = .25 + rnd() * .7 * (1 - y / 340);
        g.fillStyle = `rgba(255,255,255,${a})`;
        const r = rnd() < .12 ? 1.6 : .9;
        g.fillRect(rnd() * 128, y, r, r);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

function _cieloNoche() {
    const geo = new THREE.CylinderGeometry(16, 16, 12, 64, 1, true);
    const mat = new THREE.MeshBasicMaterial({
        map: _texCieloNoche(), side: THREE.DoubleSide,
        depthWrite: false, fog: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.y = 4.6;
    m.renderOrder = -4;
    // Luna: disco pálido alto a la izquierda
    const luna = new THREE.Mesh(
        new THREE.CircleGeometry(.55, 32),
        new THREE.MeshBasicMaterial({ color: 0xf4eeda, fog: false }));
    luna.position.set(-7.5, 8.6, -13.5);
    luna.lookAt(0, 2, 0);
    luna.renderOrder = -3;
    const halo = new THREE.Mesh(
        new THREE.CircleGeometry(1.15, 32),
        new THREE.MeshBasicMaterial({ color: 0x8a90b8, transparent: true,
            opacity: .18, fog: false, depthWrite: false }));
    halo.position.copy(luna.position).z += .01;
    halo.lookAt(0, 2, 0);
    halo.renderOrder = -3;
    const grp = new THREE.Group();
    grp.add(m, halo, luna);
    return grp;
}

/* Fachada republicana nocturna: los edificios de la Calle del Sabor
   son de 4-6 pisos con cornisas entre piso y ventanales alargados —
   no el grid moderno de oficinas. Se dibuja por pisos: banda de
   cornisa, ventanas altas con marco claro (unas encendidas cálidas,
   otras oscuras) y planta baja con portones altos y oscuros. */
function _texEdificioNoche(semilla, base) {
    const [cv, g] = _cv(128, 256);
    g.fillStyle = base; g.fillRect(0, 0, 128, 256);
    let rng = semilla | 1;
    const rnd = () => (rng = (rng * 9301 + 49297) % 233280) / 233280;
    const pisos = 4;
    const altoPiso = 46;
    for (let p = 0; p < pisos; p++) {
        const y0 = 10 + p * (altoPiso + 8);
        // Cornisa: banda clara horizontal que corona cada piso
        g.fillStyle = 'rgba(240,228,200,.28)';
        g.fillRect(0, y0 - 4, 128, 5);
        // Ventanales alargados con marco
        for (let x = 10; x < 112; x += 24) {
            const r = rnd();
            g.fillStyle = 'rgba(235,220,190,.35)';        // marco
            g.fillRect(x - 2, y0 - 2, 16, 32);
            // Mayoría oscuras: la luz viva la ponen las ventanas
            // dinámicas sobre la fachada — si la textura hornea
            // muchas encendidas compiten y no coinciden con nada.
            g.fillStyle = r > .88 ? '#c98d52'             // pocas, tenues
                        : r > .8 ? '#7a5a3a'              // reflejo tibio
                        : '#1c2432';                      // vidrio oscuro
            g.fillRect(x, y0, 12, 28);
            // parteluz vertical del ventanal
            g.fillStyle = 'rgba(235,220,190,.25)';
            g.fillRect(x + 5, y0, 2, 28);
        }
        // Balcón: baranda bajo el ventanal central
        if (rnd() > .4) {
            g.fillStyle = 'rgba(20,22,30,.6)';
            g.fillRect(8, y0 + 30, 112, 3);
        }
    }
    // Planta baja: portones altos oscuros (los negocios cerrados de
    // noche) con marco claro
    const yB = 256 - 52;
    g.fillStyle = 'rgba(240,228,200,.22)';
    g.fillRect(0, yB - 6, 128, 6);                        // cornisa baja
    for (let x = 12; x < 112; x += 34) {
        g.fillStyle = 'rgba(235,220,190,.3)';
        g.fillRect(x - 2, yB - 2, 24, 48);
        g.fillStyle = '#151a24';
        g.fillRect(x, yB, 20, 46);                        // portón
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 2;
    return tex;
}

/* Sprite redondo para los bombillos (un solo canvas, reutilizado). */
let _texBombilloC = null;
function _texBombillo() {
    if (_texBombilloC) return _texBombilloC;
    const [cv, g] = _cv(64, 64);
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    gr.addColorStop(0, 'rgba(255,236,180,1)');
    gr.addColorStop(.35, 'rgba(255,196,110,.85)');
    gr.addColorStop(1, 'rgba(255,170,60,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    _texBombilloC = new THREE.CanvasTexture(cv);
    return _texBombilloC;
}

/* Guirnalda de bombillos en catenaria entre dos puntos. Devuelve un
   THREE.Points — barato y con brillo por el sprite. */
function _guirnalda(x0, y0, z0, x1, y1, z1, sag, n) {
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        const x = x0 + (x1 - x0) * t;
        const y = y0 + (y1 - y0) * t - Math.sin(Math.PI * t) * sag;
        const z = z0 + (z1 - z0) * t;
        pos.set([x, y, z], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
        size: .09, map: _texBombillo(), transparent: true,
        depthWrite: false, blending: THREE.AdditiveBlending,
        color: 0xffd9a0, sizeAttenuation: true });
    return new THREE.Points(geo, mat);
}

/* ---------- arbolito de navidad ----------

   Diciembre en la escena: pino procedural de tres copas con guirnalda
   de luces de colores en espiral, estrella pulsante y regalos en la
   base. Va en la raíz compartida — conversación y consulta lo tienen.
   Las luces parpadean por fase propia en el loop fx, como los LED
   del toldo: la navidad real nunca titila sincronizada. */
function _arbolNavidad() {
    const grp = new THREE.Group();

    // Copa: tres conos escalonados — el clásico pino de postal,
    // verde profundo con variación sutil entre pisos.
    const copas = [
        [0.62, 0.78, 0.62, '#1e4a2e'],
        [0.47, 0.66, 1.12, '#235634'],
        [0.30, 0.55, 1.58, '#2a623b'],
    ];
    for (const [radio, alto, y, color] of copas) {
        const copa = new THREE.Mesh(
            new THREE.ConeGeometry(radio, alto, 9),
            new THREE.MeshStandardMaterial({ color, roughness: .95, flatShading: true }));
        copa.position.y = y;
        grp.add(copa);
    }
    // Tronco
    const tronco = new THREE.Mesh(
        new THREE.CylinderGeometry(.07, .09, .34, 7),
        new THREE.MeshStandardMaterial({ color: 0x5a4030, roughness: 1 }));
    tronco.position.y = 0.17;
    grp.add(tronco);

    // Guirnalda de luces en espiral: 90 bombillos subiendo en hélice
    // por las copas. Colores de la temporada mezclados — rojo, oro,
    // azul y verde — como las luces de verdad, nunca uniformes.
    const N_LUCES = 90;
    const posL = new Float32Array(N_LUCES * 3);
    const colL = new Float32Array(N_LUCES * 3);
    const fases = [];
    const paleta = [
        [1.0, 0.24, 0.22],   // rojo
        [1.0, 0.75, 0.25],   // oro
        [0.3, 0.65, 1.0],    // azul
        [0.35, 1.0, 0.5],    // verde
        [1.0, 0.45, 0.75],   // rosa
    ];
    let rng = 77;
    const rnd = () => (rng = (rng * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < N_LUCES; i++) {
        const t = i / N_LUCES;
        // La espiral sube de la base de la copa baja a la punta:
        // radio decrece con la altura siguiendo el perfil del pino.
        const y = 0.55 + t * 1.28;
        const radioBase = 0.62 * (1 - t * 0.78);
        const ang = t * Math.PI * 9;      // 4.5 vueltas de hélice
        posL[i * 3] = Math.cos(ang) * radioBase * 1.04;
        posL[i * 3 + 1] = y;
        posL[i * 3 + 2] = Math.sin(ang) * radioBase * 1.04;
        const c = paleta[Math.floor(rnd() * paleta.length)];
        colL[i * 3] = c[0]; colL[i * 3 + 1] = c[1]; colL[i * 3 + 2] = c[2];
        fases.push(rnd() * Math.PI * 2);
    }
    const geoL = new THREE.BufferGeometry();
    geoL.setAttribute('position', new THREE.BufferAttribute(posL, 3));
    geoL.setAttribute('color', new THREE.BufferAttribute(colL, 3));
    const coloresBase = colL.slice();
    const matL = new THREE.PointsMaterial({
        size: .11, map: _texBombillo(), transparent: true,
        vertexColors: true, depthWrite: false,
        blending: THREE.AdditiveBlending, sizeAttenuation: true });
    const luces = new THREE.Points(geoL, matL);
    luces.frustumCulled = false;
    grp.add(luces);

    // Esferas: bolas rojas y doradas colgadas de las copas — pocas,
    // el árbol de verdad no es un inventario de adornos.
    for (let i = 0; i < 14; i++) {
        const t = 0.15 + rnd() * 0.75;
        const y = 0.6 + t * 1.1;
        const radio = 0.62 * (1 - t * 0.75) * (0.82 + rnd() * 0.2);
        const ang = rnd() * Math.PI * 2;
        const bola = new THREE.Mesh(
            new THREE.SphereGeometry(0.045, 8, 6),
            new THREE.MeshStandardMaterial({
                color: rnd() > 0.45 ? 0xc8283a : 0xd9a53a,
                roughness: .25, metalness: .55 }));
        bola.position.set(Math.cos(ang) * radio, y, Math.sin(ang) * radio);
        grp.add(bola);
    }

    // Estrella de la punta: sprite con glow aditivo que pulsa — el
    // faro del árbol, visible desde cualquier encuadre.
    const [cvE, ge] = _cv(128, 128);
    ge.translate(64, 64);
    ge.fillStyle = '#ffe9a0';
    ge.shadowColor = '#ffc832'; ge.shadowBlur = 22;
    ge.beginPath();
    for (let p = 0; p < 10; p++) {
        const r = p % 2 === 0 ? 44 : 18;
        const a = (p / 10) * Math.PI * 2 - Math.PI / 2;
        ge[p === 0 ? 'moveTo' : 'lineTo'](Math.cos(a) * r, Math.sin(a) * r);
    }
    ge.closePath(); ge.fill();
    const texEst = new THREE.CanvasTexture(cvE);
    texEst.colorSpace = THREE.SRGBColorSpace;
    const estrella = new THREE.Sprite(new THREE.SpriteMaterial({
        map: texEst, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending }));
    estrella.position.y = 1.98;
    estrella.scale.setScalar(.34);
    grp.add(estrella);

    // Regalos en la base: tres cajas con cinta cruzada — el detalle
    // que delata la fecha sin necesidad de luces encendidas de día.
    const regalos = [
        [.16, 0xc23848, -.3, .28],
        [.13, 0x2a6ab0, .24, .3],
        [.11, 0xd9a53a, .02, -.32],
    ];
    for (const [lado, color, rx, rz] of regalos) {
        const caja = new THREE.Group();
        const cubo = new THREE.Mesh(
            new THREE.BoxGeometry(lado, lado * .8, lado),
            new THREE.MeshStandardMaterial({ color, roughness: .6 }));
        cubo.position.y = lado * .4;
        caja.add(cubo);
        const cinta = new THREE.Mesh(
            new THREE.BoxGeometry(lado * .18, lado * .84, lado * 1.02),
            new THREE.MeshStandardMaterial({ color: 0xf2e8c8, roughness: .5 }));
        cinta.position.y = lado * .4;
        caja.add(cinta);
        const cinta2 = new THREE.Mesh(
            new THREE.BoxGeometry(lado * 1.02, lado * .84, lado * .18),
            cinta.material);
        cinta2.position.y = lado * .4;
        caja.add(cinta2);
        caja.position.set(rx, 0, rz);
        grp.add(caja);
    }

    // Nieve virtual: ninguna — esto es Cali. Brisa sí: el árbol se
    // mece apenas, como cualquier cosa que esté en la calle.
    S.fx.push(t => {
        grp.rotation.z = Math.sin(t * .5) * .008;
        // Twinkle por bombillo: brillo oscilando con fase propia —
        // se escribe el color por vértice, 90 luces son baratas.
        const colAttr = geoL.attributes.color;
        for (let i = 0; i < N_LUCES; i++) {
            const brillo = 0.55 + 0.45 * Math.sin(t * 2.8 + fases[i]);
            colAttr.array[i * 3] = coloresBase[i * 3] * brillo;
            colAttr.array[i * 3 + 1] = coloresBase[i * 3 + 1] * brillo;
            colAttr.array[i * 3 + 2] = coloresBase[i * 3 + 2] * brillo;
        }
        colAttr.needsUpdate = true;
        // La estrella pulsa despacio — faro, no estrobo.
        estrella.material.opacity = .75 + Math.sin(t * 1.6) * .25;
        estrella.scale.setScalar(.34 + Math.sin(t * 1.6) * .04);
    });

    // Ubicación: a la derecha del encuadre, fuera del eje de los
    // paneles y del presentador — decora sin estorbar la función.
    grp.position.set(2.15, 0, -0.75);
    grp.scale.setScalar(0.9);
    return grp;
}

/* ---------- efectos ambientales compartidos ----------

   Cada efecto registra una función update(t, dt) en S.fx al
   construirse la escena; el tick del stage las ejecuta por frame.
   Todo es matemática sobre seeds fijas — sin estado acumulado — así
   los efectos son deterministas y no hay drift de memoria. */

/* Polvo/polen flotando en la luz: n motas con posiciones derivadas
   de seeds — oscilación lenta en los tres ejes + deriva ascendente
   que se recicla. Es el efecto que más vida da por peso invertido:
   sin partículas cualquier escena se siente congelada. */
function _fxPolvo(grp, n, cx, cy, cz, rx, ry, rz, color, size) {
    const pos = new Float32Array(n * 3);
    const sem = [];
    for (let i = 0; i < n; i++)
        sem.push([Math.random(), Math.random(), Math.random()]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({
        size, map: _texBombillo(), transparent: true, opacity: .45,
        color, depthWrite: false, blending: THREE.AdditiveBlending,
        sizeAttenuation: true }));
    pts.frustumCulled = false;
    grp.add(pts);
    S.fx.push(t => {
        for (let i = 0; i < n; i++) {
            const [a, b, c] = sem[i];
            pos[i * 3] = cx + (a * 2 - 1) * rx + Math.sin(t * .12 + b * 9) * .4;
            const sube = (b + t * .011) % 1;      // deriva ascendente lenta
            pos[i * 3 + 1] = cy - ry + sube * ry * 2
                + Math.sin(t * .3 + c * 7) * .1;
            pos[i * 3 + 2] = cz + (c * 2 - 1) * rz + Math.sin(t * .09 + a * 5) * .3;
        }
        geo.attributes.position.needsUpdate = true;
    });
}

let _texAveC = null;
function _texAve() {          // silueta de gaviota en vuelo, para bandadas
    if (_texAveC) return _texAveC;
    const [cv, g] = _cv(64, 64);
    g.strokeStyle = 'rgba(26,22,34,.92)';
    g.lineWidth = 5; g.lineCap = 'round';
    g.beginPath();
    g.moveTo(6, 36);
    g.quadraticCurveTo(19, 16, 32, 31);
    g.quadraticCurveTo(45, 16, 58, 36);
    g.stroke();
    _texAveC = new THREE.CanvasTexture(cv);
    return _texAveC;
}

/* Letrero de neón "CALLE DEL SABOR" cruzando la calle, como el de la
   postal: marco oscuro con tubo dorado y texto cálido con glow. */
function _texLetrero() {
    const W = 1024, H = 192;
    const [cv, g] = _cv(W, H);
    g.fillStyle = '#141008';
    _rrPath(g, 4, 4, W - 8, H - 8, 26);
    g.fill();
    // Tubo del marco
    g.strokeStyle = '#ffce54'; g.lineWidth = 7;
    g.shadowColor = '#ffb428'; g.shadowBlur = 26;
    _rrPath(g, 16, 16, W - 32, H - 32, 20);
    g.stroke();
    // Texto principal
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#ffe9ad';
    g.shadowBlur = 34; g.shadowColor = '#ffc228';
    g.font = '700 92px Georgia, "Times New Roman", serif';
    g.fillText('CALLE', 300, H / 2 - 6);
    g.font = 'italic 700 96px Georgia, "Times New Roman", serif';
    g.fillStyle = '#ffd169';
    g.fillText('del Sabor', 640, H / 2 - 2);
    g.shadowBlur = 0;
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

function _calleSabor() {
    const grp = new THREE.Group();

    /* Asfalto húmedo: base casi negra con vetas cálidas que fingen el
       reflejo de los bombillos sobre el piso mojado de la postal. */
    const [cvA, ga] = _cv(512, 512);
    ga.fillStyle = '#12151d'; ga.fillRect(0, 0, 512, 512);
    let rng = 31;
    const rndA = () => (rng = (rng * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < 90; i++) {
        const x = rndA() * 512, y = rndA() * 512;
        const w = 6 + rndA() * 30, h = 1 + rndA() * 3;
        ga.fillStyle = `rgba(255,${150 + rndA() * 70 | 0},60,${.03 + rndA() * .08})`;
        ga.fillRect(x, y, w, h);
    }
    // Brillo central: la luz de los banners cae sobre la calle
    const grd = ga.createRadialGradient(256, 200, 30, 256, 200, 300);
    grd.addColorStop(0, 'rgba(255,190,90,.14)');
    grd.addColorStop(1, 'rgba(255,190,90,0)');
    ga.fillStyle = grd; ga.fillRect(0, 0, 512, 512);
    const texAsf = new THREE.CanvasTexture(cvA);
    texAsf.colorSpace = THREE.SRGBColorSpace;
    const calle = new THREE.Mesh(
        new THREE.PlaneGeometry(6.4, 30),
        new THREE.MeshBasicMaterial({ map: texAsf }));
    calle.rotation.x = -Math.PI / 2;
    calle.position.set(0, .002, -7);
    grp.add(calle);
    // Aceras ELEVADAS pegadas a las fachadas: caja de concreto con el
    // borde del andén cayendo al asfalto — el escalón es lo que hace
    // leer «calle» y no pista plana. Encima llevan vetas de baldosas.
    const [cvAnd, gnd] = _cv(128, 512);
    gnd.fillStyle = '#2c3342'; gnd.fillRect(0, 0, 128, 512);
    gnd.strokeStyle = 'rgba(10,12,18,.55)'; gnd.lineWidth = 2;
    for (let y = 0; y < 512; y += 42) {          // juntas de baldosa
        gnd.beginPath(); gnd.moveTo(0, y); gnd.lineTo(128, y); gnd.stroke();
    }
    gnd.fillStyle = 'rgba(255,255,255,.03)';
    for (let i = 0; i < 60; i++)
        gnd.fillRect(Math.random() * 128, Math.random() * 512, 8, 8);
    const texAnden = new THREE.CanvasTexture(cvAnd);
    texAnden.colorSpace = THREE.SRGBColorSpace;
    for (const sx of [-1, 1]) {
        const anden = new THREE.Mesh(
            new THREE.BoxGeometry(1.0, .1, 30),
            new THREE.MeshBasicMaterial({ map: texAnden }));
        anden.position.set(sx * 3.7, .05, -7);
        grp.add(anden);
    }

    // Demarcación central: línea discontinua blanca gastada — la
    // calle es peatonal de noche pero la demarcación del día queda
    for (let z = 4.5; z > -19; z -= 1.35) {
        const trazo = new THREE.Mesh(
            new THREE.PlaneGeometry(.09, .55),
            new THREE.MeshBasicMaterial({ color: 0x8a8f9a,
                transparent: true, opacity: .5 }));
        trazo.rotation.x = -Math.PI / 2;
        trazo.position.set(0, .006, z);
        grp.add(trazo);
    }

    // Tapas de alcantarilla: círculo oscuro con anillo y ranuras,
    // hundidas visualmente en el asfalto
    const [cvAlc, gal] = _cv(128, 128);
    gal.fillStyle = '#0b0e14';
    gal.beginPath(); gal.arc(64, 64, 60, 0, 7); gal.fill();
    gal.strokeStyle = '#3a4152'; gal.lineWidth = 5;
    gal.beginPath(); gal.arc(64, 64, 54, 0, 7); gal.stroke();
    gal.lineWidth = 4;
    for (let i = 0; i < 8; i++) {                // ranuras radiales
        const a = i * Math.PI / 4;
        gal.beginPath();
        gal.moveTo(64 + Math.cos(a) * 14, 64 + Math.sin(a) * 14);
        gal.lineTo(64 + Math.cos(a) * 44, 64 + Math.sin(a) * 44);
        gal.stroke();
    }
    const texAlc = new THREE.CanvasTexture(cvAlc);
    texAlc.colorSpace = THREE.SRGBColorSpace;
    for (const [x, z] of [[.7, -3.2], [-.5, -9.8], [.9, -14.6]]) {
        const tapa = new THREE.Mesh(
            new THREE.CircleGeometry(.32, 20),
            new THREE.MeshBasicMaterial({ map: texAlc }));
        tapa.rotation.x = -Math.PI / 2;
        tapa.position.set(x, .007, z);
        grp.add(tapa);
    }
    // Rejillas de sumidero contra el borde del andén — donde la
    // lluvia escurre del asfalto a la alcantarilla
    for (const [sx, z] of [[-1, -5.4], [1, -11.8]]) {
        const rej = new THREE.Mesh(
            new THREE.PlaneGeometry(.5, .3),
            new THREE.MeshBasicMaterial({ color: 0x0a0c10 }));
        rej.rotation.x = -Math.PI / 2;
        rej.position.set(sx * 3.05, .006, z);
        grp.add(rej);
        for (let i = 0; i < 5; i++) {            // barras de la rejilla
            const barra = new THREE.Mesh(
                new THREE.PlaneGeometry(.44, .03),
                new THREE.MeshBasicMaterial({ color: 0x39404e }));
            barra.rotation.x = -Math.PI / 2;
            barra.position.set(sx * 3.05, .008, z - .1 + i * .05);
            grp.add(barra);
        }
    }

    // Tarros de basura: cilindro oscuro con aro y tapa — el
    // mobiliario mínimo de una calle viva. Sobre las aceras.
    for (const [sx, z] of [[1, -2.6], [-1, -7.3], [1, -12.4]]) {
        const tarro = new THREE.Group();
        const cuerpo = new THREE.Mesh(
            new THREE.CylinderGeometry(.17, .15, .52, 10),
            new THREE.MeshBasicMaterial({ color: 0x2e4a3a }));
        cuerpo.position.y = .26; tarro.add(cuerpo);
        const tapaT = new THREE.Mesh(
            new THREE.CylinderGeometry(.19, .19, .05, 10),
            new THREE.MeshBasicMaterial({ color: 0x1e2e24 }));
        tapaT.position.y = .54; tarro.add(tapaT);
        const aro = new THREE.Mesh(
            new THREE.TorusGeometry(.17, .014, 6, 14),
            new THREE.MeshBasicMaterial({ color: 0x8a929e }));
        aro.rotation.x = Math.PI / 2;
        aro.position.y = .44; tarro.add(aro);
        tarro.position.set(sx * 3.62, .1, z);
        grp.add(tarro);
    }

    /* Cañón de edificios republicanos ALTOS (4-6 pisos) y pegados a
       la calle — en la foto la pared de fachadas es continua y la
       calle se lee como un desfiladero, no como una avenida. */
    const PALETA_N = ['#6b5a48', '#7a6548', '#5c5348', '#8a7050', '#655a52'];
    const texsN = PALETA_N.map((c, i) => _texEdificioNoche(41 + i * 17, c));
    let k = 0;
    const fachadas = [];            // para las ventanas vivas
    for (const sx of [-1, 1]) {
        let z = 1.2;
        for (let i = 0; i < 9; i++) {
            const w = 1.9 + ((i * 23 + (sx + 1) * 7) % 9) / 10;   // frente 1.9–2.7
            const h = 3.4 + ((i * 37 + (sx + 1) * 13) % 15) / 10; // 3.4–4.8 altos
            z -= w / 2;
            const ed = new THREE.Mesh(
                new THREE.BoxGeometry(1.1, h, w),
                new THREE.MeshBasicMaterial({ map: texsN[k++ % texsN.length] }));
            ed.position.set(sx * 4.55, h / 2, z);
            grp.add(ed);
            fachadas.push({ sx, z, w, h });
            z -= w / 2 + .04;                  // fachada continua, sin huecos
        }
    }

    /* FX: ventanas VIVAS — la luz real de la calle no está horneada
       en la textura: son planos cálidos sobre las fachadas que se
       prenden y apagan con fade lento, cada una con su ritmo (una
       casa que se acuesta, otra que llega). Así las luces coinciden
       con algo: cada una ES una ventana, no ruido de fondo. */
    const ventanasVivas = [];
    let nv = 0;
    for (const f of fachadas) {
        if ((nv++ % 3) === 2) continue;        // no todas las fachadas
        const nvl = 1 + (nv % 2);              // 1-2 por fachada
        for (let j = 0; j < nvl; j++) {
            const sem = (nv * 7 + j * 13) % 10 / 10;
            const v = new THREE.Mesh(
                new THREE.PlaneGeometry(.2, .32),
                new THREE.MeshBasicMaterial({
                    color: 0xffc668, transparent: true, opacity: 0,
                    depthWrite: false }));
            const yv = .8 + sem * (f.h - 1.4);
            v.position.set(
                f.sx * 3.985,
                yv,
                f.z + (sem - .5) * (f.w - .6));
            v.rotation.y = f.sx * -Math.PI / 2;
            grp.add(v);
            ventanasVivas.push({
                v, cur: 0,
                per: 14 + sem * 26,            // ciclo de 14-40s
                off: sem * 31,
                duty: .45 + ((nv + j) % 3) * .15,   // unas más caseras
            });
        }
    }
    S.fx.push((t, dt) => ventanasVivas.forEach(w => {
        const fase = ((t + w.off) % w.per) / w.per;
        const obj = fase < w.duty ? .88 : 0;
        w.cur += (obj - w.cur) * Math.min(1, dt * 1.6);   // fade ~1s
        w.v.material.opacity = w.cur;
    }));

    /* Toldo de la Calle del Sabor real: NO son decenas de tiras
       cruzadas — son ~7 banderas LARGAS intercaladas rojo/amarillo
       que recorren la calle A LO LARGO, colgadas como dosel sobre
       el cielo de la calle, con luces LED en las costuras. Cada
       bandera es un lienzo horizontal con olas de tela horneadas
       en la geometría (amares cada ~2.4 und, caída suave). */
    const matRojo = new THREE.MeshBasicMaterial({
        color: 0xc22830, side: THREE.DoubleSide });
    const matAmbar = new THREE.MeshBasicMaterial({
        color: 0xe8a828, side: THREE.DoubleSide });
    const banners = new THREE.Group();
    // El ancho (.85) es menor que la separación (1.1): entre bandera
    // y bandera queda el hueco donde cuelgan las luces — en la foto
    // la tela no forma un techo continuo, se respira entre franjas.
    const N_BAND = 7, ANCHO_BAND = .85, Z_TOLDO = -8.5, LEN_TOLDO = 16.5;
    const _geoBandera = (() => {
        const g = new THREE.PlaneGeometry(ANCHO_BAND, LEN_TOLDO, 1, 32);
        g.rotateX(-Math.PI / 2);            // horizontal: x ancho, z largo
        const pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            const z = pos.getZ(i);
            // olas de tela: festones entre amarres
            pos.setY(i, -Math.abs(Math.sin((z / 2.4) * Math.PI)) * .2
                       // caída hacia los bordes: la tela cuelga de las costuras
                       - Math.pow(Math.abs(pos.getX(i)) / (ANCHO_BAND / 2), 2) * .1);
        }
        g.computeVertexNormals();
        return g;
    })();
    const telas = [];
    for (let i = 0; i < N_BAND; i++) {
        const x = -3.3 + i * 1.1;
        const b = new THREE.Mesh(_geoBandera,
            i % 2 === 0 ? matAmbar : matRojo);   // intercaladas, ámbar en bordes
        b.position.set(x, 4.35, Z_TOLDO);
        banners.add(b);
        telas.push(b);
    }
    // Luces LED en los huecos: una guirnalda longitudinal por costura
    // colgando POR DEBAJO de la tela — si quedan a la altura del
    // toldo la tela misma las tapa desde abajo.
    const tirasLed = [];
    for (let i = 0; i <= N_BAND; i++) {
        const x = -3.85 + i * 1.1;
        const tira = _guirnalda(x, 4.08, Z_TOLDO + LEN_TOLDO / 2 - .3,
                                x, 4.08, Z_TOLDO - LEN_TOLDO / 2 + .3,
                                .16, 56);
        grp.add(tira);
        tirasLed.push(tira);
    }
    grp.add(banners);

    /* FX: la brisa de los alisios — cada franja del toldo se mece
       con fase propia (nunca sincronizadas: la tela real no lo está) */
    S.fx.push(t => {
        telas.forEach((b, i) => {
            b.rotation.z = Math.sin(t * .55 + i * 1.7) * .03;
            b.rotation.x = Math.sin(t * .42 + i * 2.3) * .018;
            b.position.y = 4.35 + Math.sin(t * .6 + i * 1.1) * .02;
        });
    });
    /* FX: twinkle de los LED — brillo/tamaño oscilando desfasado por
       tira; los LED reales nunca brillan uniformes */
    S.fx.push(t => {
        tirasLed.forEach((p, i) => {
            p.material.size = .09 * (1 + Math.sin(t * 2.6 + i * 1.9) * .16);
            p.material.opacity = .82 + Math.sin(t * 3.1 + i * 2.7) * .18;
        });
    });

    /* Letrero de neón en el CRUCE donde desemboca la calle — más
       abajo que los cables para que entre en los encuadres medios:
       es el titular de la escena y antes quedaba fuera de foco. */
    const letrero = new THREE.Mesh(
        new THREE.PlaneGeometry(4.9, .92),
        new THREE.MeshBasicMaterial({ map: _texLetrero(), transparent: true,
            side: THREE.DoubleSide }));
    letrero.position.set(0, 3.75, -1.1);
    grp.add(letrero);
    const tubo = new THREE.Mesh(
        new THREE.CylinderGeometry(.02, .02, 8.6, 6),
        new THREE.MeshBasicMaterial({ color: 0x0c0e14 }));
    tubo.rotation.z = Math.PI / 2;
    tubo.position.set(0, 4.27, -1.1);
    grp.add(tubo);

    /* Luces cálidas de la calle: una cerca del cruce para el elenco
       y dos al fondo coherentes con el toldo de banners. */
    const zLuces = [-1.8, -6.0, -10.5];
    for (const zl of zLuces) {
        const pt = new THREE.PointLight(0xffb95e, 1.3, 8.5, 1.4);
        pt.position.set(0, 4.0, zl);
        grp.add(pt);
    }

    /* El fondo de la calle NO es un hueco negro: en la realidad
       hierve de luces — el glow cálido de los bombillos, los rótulos
       de los negocios y la gente. Gradiente ámbar en vez de bruma. */
    const [cvG, gg] = _cv(256, 256);
    const grdG = gg.createRadialGradient(128, 150, 8, 128, 150, 150);
    grdG.addColorStop(0, 'rgba(255,190,90,.9)');
    grdG.addColorStop(.35, 'rgba(230,140,60,.45)');
    grdG.addColorStop(1, 'rgba(20,16,30,0)');
    gg.fillStyle = grdG; gg.fillRect(0, 0, 256, 256);
    const texGlow = new THREE.CanvasTexture(cvG);
    texGlow.colorSpace = THREE.SRGBColorSpace;
    const glowFondo = new THREE.Mesh(
        new THREE.PlaneGeometry(11, 6),
        new THREE.MeshBasicMaterial({ map: texGlow, transparent: true,
            opacity: .45, depthWrite: false,
            blending: THREE.AdditiveBlending, fog: false }));
    glowFondo.position.set(0, 2.0, -19.2);
    grp.add(glowFondo);

    /* La calle NO termina en telón negro: al fondo sigue la urbe
       moderna — skyline de torres con cientos de ventanas encendidas
       pintado en un plano transparente (el cielo estrellado se ve por
       encima de las cimas). Es lo que se ve de verdad al mirar por
       cualquier calle del centro de noche: la ciudad no se acaba. */
    const [cvC, gc] = _cv(1024, 512);
    let rngC = 13;
    const rndC = () => (rngC = (rngC * 9301 + 49297) % 233280) / 233280;
    // Resplandor de la ciudad en el horizonte, antes que las torres
    const grC = gc.createLinearGradient(0, 512, 0, 240);
    grC.addColorStop(0, 'rgba(255,170,80,.5)');
    grC.addColorStop(.45, 'rgba(200,110,70,.22)');
    grC.addColorStop(1, 'rgba(120,80,60,0)');
    gc.fillStyle = grC; gc.fillRect(0, 220, 1024, 292);
    // Torres de vidrio y concreto: siluetas escalonadas con paralaje
    // — la fila de atrás más azulada y baja, la de adelante más nítida
    for (const [fila, alpha, altMax] of [[0, .55, 200], [1, .85, 270]]) {
        let x = fila ? -30 : -10;
        while (x < 1060) {
            const wT = 40 + rndC() * 60;
            const hT = 120 + rndC() * altMax;
            const yT = 512 - hT;
            gc.fillStyle = fila
                ? `rgba(16,20,32,${alpha})`
                : `rgba(24,30,48,${alpha})`;
            gc.fillRect(x, yT, wT, hT);
            // Ventanas encendidas: grilla densa de puntos cálidos,
            // algunos fríos — oficinas y apartamentos de noche
            const dens = fila ? .68 : .5;
            for (let wy = yT + 8; wy < 500; wy += 8) {
                for (let wx = x + 4; wx < x + wT - 5; wx += 6) {
                    if (rndC() > dens) continue;
                    const rC = rndC();
                    gc.fillStyle = rC > .85 ? 'rgba(170,215,255,.6)'
                                 : rC > .3 ? `rgba(255,${190 + rndC() * 60 | 0},120,${.4 + rndC() * .22})`
                                 : 'rgba(255,244,210,.55)';
                    gc.fillRect(wx, wy, 3.2, 4.2);
                }
            }
            // Baliza roja de antena en las más altas
            if (hT > 300 && rndC() > .4) {
                gc.fillStyle = 'rgba(255,60,50,.9)';
                gc.fillRect(x + wT / 2, yT - 6, 3, 3);
            }
            x += wT + 8 + rndC() * 30;
        }
    }
    const texCiudad = new THREE.CanvasTexture(cvC);
    texCiudad.colorSpace = THREE.SRGBColorSpace;
    const telonUrbe = new THREE.Mesh(
        new THREE.PlaneGeometry(24, 12),
        new THREE.MeshBasicMaterial({ map: texCiudad, transparent: true,
            depthWrite: false, fog: false }));
    telonUrbe.position.set(0, 4.2, -21.5);
    grp.add(telonUrbe);

    /* FX: la urbe de fondo parpadea — tres nubes de puntos cálidos
       sobre el skyline, cada una con su ritmo de respiración y
       desfasadas entre sí: las ventanas lejanas titilan como en
       cualquier ciudad real vista de noche (térmicas, tráfico de
       luz, pisos que se prenden y apagan). */
    for (let nube = 0; nube < 3; nube++) {
        const NP = 45;
        const posU = new Float32Array(NP * 3);
        let rs = 97 + nube * 31;
        const rndU = () => (rs = (rs * 9301 + 49297) % 233280) / 233280;
        for (let i = 0; i < NP; i++) {
            posU[i * 3] = (rndU() * 2 - 1) * 10.5;
            posU[i * 3 + 1] = .6 + rndU() * 7.5;
            posU[i * 3 + 2] = -21.2;
        }
        const geoU = new THREE.BufferGeometry();
        geoU.setAttribute('position', new THREE.BufferAttribute(posU, 3));
        const ptsU = new THREE.Points(geoU, new THREE.PointsMaterial({
            size: .075, map: _texBombillo(), transparent: true, opacity: .5,
            color: nube === 2 ? 0xa8d0ff : 0xffd9a0, depthWrite: false, fog: false,
            blending: THREE.AdditiveBlending, sizeAttenuation: true }));
        ptsU.frustumCulled = false;
        grp.add(ptsU);
        const fase = nube * 2.1, vel = .9 + nube * .5;
        S.fx.push(t => {
            ptsU.material.opacity = .1 + .18 * (1 + Math.sin(t * vel + fase)) / 2;
        });
    }

    // La bruma azul queda como veladura mínima: antes ocultaba el
    // vacío negro, ahora solo funde los bordes sin tapar las torres
    const bruma = new THREE.Mesh(
        new THREE.PlaneGeometry(12, 5),
        new THREE.MeshBasicMaterial({ color: 0x141226, transparent: true,
            opacity: .16, depthWrite: false }));
    bruma.position.set(0, 2.2, -19.5);
    grp.add(bruma);

    /* Rótulos de neón de los negocios: en la calle real las fachadas
       de la planta baja están vivas — avisos ámbar/rojos/cian en las
       paredes a altura de primer piso. */
    const NEON = [0xffb040, 0xff4a3c, 0x50e0d0, 0xffd080, 0xff7a50];
    const neones = [];
    for (let i = 0; i < 9; i++) {
        const sx = i % 2 ? -1 : 1;
        const z = -3.5 - ((i * 47) % 130) / 10;
        const y = 1.6 + ((i * 29) % 12) / 10;
        const w = .34 + ((i * 13) % 4) / 10;
        const neon = new THREE.Mesh(
            new THREE.PlaneGeometry(w, w * .45),
            new THREE.MeshBasicMaterial({
                color: NEON[i % NEON.length],
                transparent: true, opacity: .95 }));
        neon.position.set(sx * 3.99, y, z);
        neon.rotation.y = sx * -Math.PI / 2;      // mirando a la calle
        grp.add(neon);
        // halo suave del rótulo
        const halo = new THREE.Mesh(
            new THREE.PlaneGeometry(w * 1.9, w * .9),
            new THREE.MeshBasicMaterial({
                color: NEON[i % NEON.length], transparent: true,
                opacity: .16, depthWrite: false,
                blending: THREE.AdditiveBlending }));
        halo.position.copy(neon.position).x -= sx * .02;
        halo.rotation.copy(neon.rotation);
        grp.add(halo);
        neones.push({ signo: neon, halo });
    }

    /* FX: el neón defectuoso — un rótulo parpadea en ráfagas cortas
       cada varios segundos. Es EL detalle que hace real una calle
       nocturna: nada está nunca del todo bien en una calle viva. */
    let proxFlicker = 6 + Math.random() * 6, finFlicker = 0;
    S.fx.push(t => {
        const n = neones[4];
        if (!n) return;
        if (t > proxFlicker) {
            finFlicker = t + .45;
            proxFlicker = t + 6 + Math.random() * 9;
        }
        const enFalla = t < finFlicker && Math.sin(t * 43) > -.3;
        n.signo.visible = !enFalla;
        n.halo.visible = !enFalla;
    });

    /* FX: reflejos húmedos en el asfalto — manchas de brillo ámbar
       bajo las luces, pulsando muy suave. Sin shaders: planos
       aditivos con el sprite del bombillo tumbados en la calle. */
    const reflejos = [];
    for (const zl of [-1.8, -6.0, -10.5]) {
        const ref = new THREE.Mesh(
            new THREE.PlaneGeometry(2.8, 3.6),
            new THREE.MeshBasicMaterial({
                map: _texBombillo(), color: 0xff9d4a, transparent: true,
                opacity: .12, depthWrite: false,
                blending: THREE.AdditiveBlending }));
        ref.rotation.x = -Math.PI / 2;
        ref.position.set(0, .016, zl);
        grp.add(ref);
        reflejos.push(ref);
    }
    S.fx.push(t => reflejos.forEach((r, i) => {
        r.material.opacity = .1 + .05 * (1 + Math.sin(t * .7 + i * 2.1)) / 2;
    }));

    /* FX: luces de un carro cruzando al fondo de la calle — dos
       faros que barren el cruce lejano cada tanto, en dirección
       aleatoria. La ciudad sigue viva más allá del cañón. */
    const carro = new THREE.Group();
    for (const dx of [-.13, .13]) {
        const faro = new THREE.Mesh(
            new THREE.PlaneGeometry(.3, .3),
            new THREE.MeshBasicMaterial({
                map: _texBombillo(), color: 0xfff2cc, transparent: true,
                depthWrite: false, blending: THREE.AdditiveBlending }));
        faro.position.set(dx, .5, 0);
        carro.add(faro);
    }
    carro.visible = false;
    grp.add(carro);
    let carT0 = -1, carProx = 5 + Math.random() * 9, carDir = 1;
    S.fx.push(t => {
        if (carT0 < 0 && t > carProx) {
            carT0 = t;
            carDir = Math.random() < .5 ? 1 : -1;
        }
        if (carT0 >= 0) {
            const p = (t - carT0) / 4.5;
            if (p >= 1) {
                carT0 = -1;
                carProx = t + 13 + Math.random() * 20;
                carro.visible = false;
                return;
            }
            carro.visible = true;
            carro.position.set((-8 + p * 16) * carDir, 0, -18.5);
        }
    });

    // FX compartido: polvo cálido flotando bajo el toldo de la calle
    _fxPolvo(grp, 120, 0, 2.4, -6, 3.4, 2.2, 7, 0xffd9a0, .05);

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

    /* FX: shimmer del río — destellos que bajan con la corriente.
       Misma parametrización del cauce (x = -14 + i·1.33, z sinusoidal)
       pero continua: cada destello deriva en x y recicla al final. */
    const N_DEST = 40;
    const posRio = new Float32Array(N_DEST * 3);
    const semRio = [];
    for (let i = 0; i < N_DEST; i++)
        semRio.push([Math.random(), Math.random()]);
    const geoRio = new THREE.BufferGeometry();
    geoRio.setAttribute('position', new THREE.BufferAttribute(posRio, 3));
    const destellos = new THREE.Points(geoRio, new THREE.PointsMaterial({
        size: .07, map: _texBombillo(), transparent: true, opacity: .55,
        color: 0xbfe8ff, depthWrite: false,
        blending: THREE.AdditiveBlending, sizeAttenuation: true }));
    destellos.frustumCulled = false;
    grp.add(destellos);
    S.fx.push(t => {
        for (let i = 0; i < N_DEST; i++) {
            const [a, b] = semRio[i];
            const s = (a * 29.3 + t * (.5 + b * .4)) % 29.3;   // corriente
            const x = -14 + s;
            const idx = s / 1.33;                              // i continuo
            const z = -8.6 + Math.sin(idx * .55 + .8) * .9;
            posRio[i * 3] = x;
            posRio[i * 3 + 1] = .025;
            posRio[i * 3 + 2] = z + (b - .5) * .8;
        }
        geoRio.attributes.position.needsUpdate = true;
        destellos.material.opacity =
            .4 + Math.sin(t * 1.8) * .18;      // la luz baila en el agua
    });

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
    /* Tema limpio: fuente del sistema, rejilla apenas visible, colorway
       propio — el layout del tile siempre gana si trae sus valores. */
    const ly = plotly.layout || {};
    const ejes = {
        gridcolor: '#eef2f7', linecolor: '#d9e2ec',
        zerolinecolor: '#d9e2ec', tickfont: { color: '#64748b' },
        automargin: true };           // evita ticks cortados en bordes
    const layout = Object.assign({
        font: { family: FONT, color: '#334155', size: 13 },
        colorway: ['#3b82f6', '#22c55e', '#f59e0b', '#8b5cf6',
                   '#ef4444', '#06b6d4', '#ec4899', '#64748b'],
        paper_bgcolor: 'rgba(0,0,0,0)',
        plot_bgcolor: 'rgba(0,0,0,0)',
        margin: { t: 52, l: 56, r: 28, b: 48 },
    }, ly, { width: wPx, height: hPx });
    layout.xaxis = Object.assign({}, ejes, ly.xaxis || {});
    layout.yaxis = Object.assign({}, ejes, ly.yaxis || {});
    layout.margin = Object.assign(
        { t: 52, l: 56, r: 28, b: 48 }, ly.margin || {});
    if (typeof layout.title === 'string')
        layout.title = { text: layout.title };
    // Los tiles del laboratorio traen layout SIN title — sin esta
    // guarda, .font sobre undefined lanzaba TypeError y el tile caía
    // entero al placeholder «Sin contenido».
    layout.title = layout.title || {};
    layout.title.font = Object.assign(
        { family: FONT, size: 15, color: '#0f172a' },
        (layout.title.font || {}));
    const url = await window.Plotly.toImage(
        { data: plotly.data || [], layout },
        { format: 'png', width: wPx, height: hPx });
    const img = await new Promise((res, rej) => {
        const i = new Image(); i.onload = () => res(i); i.onerror = rej;
        i.src = url;
    });
    const [cv, g] = _cv(wPx, hPx);
    _tarjetaIni(g, wPx, hPx);
    g.drawImage(img, 0, 0, wPx, hPx);
    _tarjetaFin(g, wPx, hPx);
    return _cvTex(cv);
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
    _tarjetaIni(g, W, H);
    const k = tile.plotly.kpi;
    g.textAlign = 'center';
    // Etiqueta pequeña en mayúsculas con tracking amplio
    _track(g, 2);
    g.fillStyle = '#64748b'; g.font = `600 19px ${FONT}`;
    g.fillText(String(tile.titulo || '').slice(0, 44).toUpperCase(),
               W / 2, 44);
    // Cifra grande: casi negro, peso fuerte, tracking negativo.
    // Auto-shrink si no cabe (ej. "1.234.567.890").
    _track(g, -2);
    g.fillStyle = '#0f172a';
    const valor = Number(k.valor).toLocaleString('es-CO',
        { maximumFractionDigits: 2 });
    let px = 96;
    g.font = `700 ${px}px ${FONT}`;
    while (px > 38 && g.measureText(valor).width > W - 56) {
        px -= 4; g.font = `700 ${px}px ${FONT}`; }
    g.fillText(valor, W / 2, H / 2 + Math.max(28, px * .38));
    // Unidad desvaída debajo
    _track(g, 1);
    g.fillStyle = '#64748b'; g.font = `500 24px ${FONT}`;
    g.fillText(String(k.unidad || '').slice(0, 30), W / 2, H - 44);
    _track(g, 0);
    _tarjetaFin(g, W, H);
    return _cvTex(cv);
}

function _fmtCelda(v) {
    // Número → formato latino; texto → tal cual (las tablas del chat
    // traen de todo: años, porcentajes, etiquetas).
    if (typeof v === 'number' && isFinite(v))
        return v.toLocaleString('es-CO', { maximumFractionDigits: 2 });
    return String(v == null ? '' : v);
}

function _texTabla(tile, W, H) {
    const [cv, g] = _cv(W, H);
    _tarjetaIni(g, W, H);
    const t = tile.plotly.tabla;
    const headers = t.headers || [];
    const nCols = Math.max(1, Math.min(headers.length || 2, 4));
    g.fillStyle = '#0f172a'; g.font = `700 25px ${FONT}`;
    g.fillText(String(tile.titulo || '').slice(0, 50), 28, 44);
    // Columnas: la primera flexible a la izquierda, el resto numéricas
    // a la derecha repartiendo el ancho restante.
    const x0 = 28, xMax = W - 28;
    const colW = nCols > 1 ? Math.min(190, (xMax - x0) * .48 / (nCols - 1)) : 0;
    const colX = [];                       // x derecha de cada col numérica
    for (let c = 1; c < nCols; c++)
        colX.push(xMax - (nCols - 1 - c) * colW);
    const wPrimera = nCols > 1 ? (colX[0] - colW - 14) - x0 : xMax - x0;
    const _elip = (s, maxW) => {
        s = String(s);
        if (g.measureText(s).width <= maxW) return s;
        while (s.length && g.measureText(s + '…').width > maxW)
            s = s.slice(0, -1);
        return s + '…';
    };
    _track(g, 1.5);
    g.font = `600 15px ${FONT}`; g.fillStyle = '#64748b';
    g.fillText(_elip(String(headers[0] || '').toUpperCase(), wPrimera), x0, 80);
    g.textAlign = 'right';
    for (let c = 1; c < nCols; c++)
        g.fillText(_elip(String(headers[c] || '').toUpperCase(), colW - 8),
                   colX[c - 1], 80);
    g.textAlign = 'left'; _track(g, 0);
    g.strokeStyle = 'rgba(15,23,42,.1)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(x0, 94); g.lineTo(xMax, 94); g.stroke();
    const filas = (t.filas || []).slice(0, Math.floor((H - 112) / 32));
    filas.forEach((f, i) => {
        const y = 126 + i * 32;
        if (i % 2) {
            g.fillStyle = 'rgba(15,23,42,.025)';
            g.fillRect(16, y - 23, W - 32, 32);
        }
        g.fillStyle = '#334155'; g.font = `500 20px ${FONT}`;
        g.fillText(_elip(_fmtCelda(f[0]), wPrimera), x0, y);
        g.textAlign = 'right';
        g.fillStyle = '#0f172a'; g.font = `600 20px ${FONT}`;
        for (let c = 1; c < nCols; c++)
            g.fillText(_elip(_fmtCelda(f[c]), colW - 8), colX[c - 1], y);
        g.textAlign = 'left';
        g.strokeStyle = 'rgba(226,232,240,.7)'; g.lineWidth = 1;
        g.beginPath();
        g.moveTo(x0, y + 10); g.lineTo(xMax, y + 10); g.stroke();
    });
    _tarjetaFin(g, W, H);
    return _cvTex(cv);
}

function _texTexto(tile, W, H) {
    const [cv, g] = _cv(W, H);
    _tarjetaIni(g, W, H);
    g.fillStyle = '#0f172a'; g.font = `700 27px ${FONT}`;
    g.fillText(String(tile.titulo || 'Nota').slice(0, 50), 28, 48);
    g.font = `400 21px ${FONT}`; g.fillStyle = '#334155';
    const palabras = String(tile.texto || '').split(/\s+/);
    let linea = '', y = 92;
    palabras.forEach(p => {
        if (g.measureText(linea + p).width > W - 56) {
            g.fillText(linea, 28, y); y += 30; linea = '';
        }
        linea += p + ' ';
    });
    if (y < H - 20) g.fillText(linea.trim(), 28, y);
    _tarjetaFin(g, W, H);
    return _cvTex(cv);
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
    _tarjetaIni(g, W, H);
    g.drawImage(img, 0, 0, W, H);
    _tarjetaFin(g, W, H);
    return _cvTex(cv);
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
    _tarjetaIni(g, W, H);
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
    _tarjetaFin(g, W, H);
    return _cvTex(cv);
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
    _tarjetaIni(g, W, H);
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
    _tarjetaFin(g, W, H);
    return _cvTex(cv);
}

/* Gráfico del chat: la tool mostrar_visualizacion adjunta el id y el
   front pide el payload Plotly al API existente — se rasteriza como
   cualquier figura del laboratorio. */
async function _texGraficoChat(tile, W, H) {
    const base = (window.DD_VOZ && window.DD_VOZ.urlGrafico) || '';
    const url = base.replace('/0/', `/${tile.grafico_id}/`);
    const data = await fetch(url).then(r => r.json());
    const plotly = Array.isArray(data) ? data[0] : data;
    // api_get_grafico devuelve las trazas en `series` (no en `data`):
    // {series:[{type,x,y,name,marker}], layout, tipo_grafico}.
    const traces = plotly && (plotly.series || plotly.data);
    if (!traces || !traces.length) throw new Error('gráfico vacío');
    return await _texFigura({ data: traces, layout: plotly.layout || {} }, W, H);
}

/* Mapa coroplético rasterizado: valores + geojson del indicador →
   choropleth Plotly en un div fuera de pantalla → PNG → textura. */
async function _texMapaChat(tile, W, H) {
    await _loadPlotly();
    const cfg = window.DD_VOZ || {};
    const urlValores = (cfg.urlValoresGeo || '').replace('/0/', `/${tile.indicador_id}/`);
    const urlGeo = (cfg.urlGeojson || '').replace('/0/', `/${tile.indicador_id}/`);
    const [datosGeo, geojson] = await Promise.all([
        fetch(urlValores).then(r => r.json()),
        fetch(urlGeo).then(r => r.json()),
    ]);
    if (!geojson.features || !geojson.features.length)
        throw new Error('sin geometrías');
    geojson.features.forEach(f => {
        if (!f.id && f.properties && f.properties.codigo)
            f.id = f.properties.codigo;
    });
    const locations = [], z = [], text = [];
    geojson.features.forEach(feature => {
        const codigo = feature.properties.codigo;
        const capaId = feature.properties.capa_id;
        let item = (datosGeo.valores || []).find(v => v.codigo === codigo);
        if (!item && capaId)
            item = (datosGeo.valores || []).find(v => v.capa_id === capaId);
        const valor = item ? item.valor : null;
        if (valor !== null && valor !== undefined) {
            locations.push(codigo);
            z.push(valor);
            text.push(feature.properties.nombre || codigo);
        }
    });
    if (!locations.length) throw new Error('sin coincidencias');
    const div = document.createElement('div');
    div.style.cssText = `position:fixed;left:-9999px;width:${W}px;height:${H}px;`;
    document.body.appendChild(div);
    try {
        await window.Plotly.newPlot(div, [{
            type: 'choropleth', locationmode: 'geojson-id',
            geojson, locations, z, text,
            colorscale: window.SIIED_COLORSCALE || 'Viridis',
            showscale: true,
            colorbar: { thickness: 12, len: .7,
                        tickfont: { color: '#334155' } },
            marker: { line: { color: 'white', width: 2 } },
            hovertemplate: '<b>%{text}</b><br>%{z}<extra></extra>',
        }], {
            width: W, height: H,
            margin: { t: 10, b: 10, l: 10, r: 10 },
            geo: { fitbounds: 'locations', visible: false },
        }, { displaylogo: false, displayModeBar: false });
        const urlPng = await window.Plotly.toImage(div,
            { format: 'png', width: W, height: H });
        const img = await new Promise((res, rej) => {
            const i = new Image(); i.onload = () => res(i); i.onerror = rej;
            i.src = urlPng;
        });
        const [cv, g] = _cv(W, H);
        _tarjetaIni(g, W, H);
        g.drawImage(img, 0, 0, W, H);
        _tarjetaFin(g, W, H);
        return _cvTex(cv);
    } finally {
        try { window.Plotly.purge(div); } catch (e) {}
        div.remove();
    }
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
        if (tile.tipo === 'grafico_chat' && tile.grafico_id)
            return await _texGraficoChat(tile, W, H);
        if (tile.tipo === 'mapa_chat' && tile.indicador_id)
            return await _texMapaChat(tile, W, H);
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
    // Tira superior del panel con el título del tile — gradiente
    // oscuro, hairline de acento y tracking abierto en el texto.
    const W = 512, H = 84;
    const [cv, g] = _cv(W, H);
    const gr = g.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, '#1a2743'); gr.addColorStop(1, '#101a30');
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(59,130,246,.85)'; g.fillRect(0, H - 4, W, 4);
    g.fillStyle = '#dbe4f0'; g.textAlign = 'center';
    g.textBaseline = 'middle';
    _track(g, .4);
    let txt = String(texto || 'Visualización');
    let px = 30;
    g.font = `600 ${px}px ${FONT}`;
    while (px > 17 && g.measureText(txt).width > W - 32) {
        px -= 2; g.font = `600 ${px}px ${FONT}`; }
    // Si aún no cabe al tamaño mínimo, elipsis al final
    while (txt.length && g.measureText(txt + '…').width > W - 32)
        txt = txt.slice(0, -1);
    g.fillText(txt, W / 2, (H - 4) / 2 + 1);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    return tex;
}

function _panelMesh(tex, w, h, titulo) {
    const grp = new THREE.Group();
    // Sombra difusa radial en vez de plano negro desplazado — la
    // tarjeta flota sin marco duro detrás.
    const sombra = new THREE.Mesh(
        new THREE.PlaneGeometry(w + .9, h + .9),
        new THREE.MeshBasicMaterial({ map: _texSombra(),
            transparent: true, opacity: .85, depthWrite: false }));
    sombra.position.set(.04, -.07, -.02);
    // imagen (la textura ya trae esquinas redondeadas y hairline)
    const img = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ map: tex, transparent: true }));
    // tira de título sobre la tarjeta
    const th = .15;
    const barra = new THREE.Mesh(
        new THREE.PlaneGeometry(w + .07, th),
        new THREE.MeshBasicMaterial({ map: _texTitulo(titulo, w),
            transparent: true }));
    barra.position.set(0, h / 2 + .045 + th / 2, .001);
    grp.add(sombra, img, barra);
    grp.userData.mats = grp.children.map(c => c.material);
    grp.userData.opac = grp.userData.mats.map(m => m.opacity);
    return grp;
}

function _layout(n) {
    // Muro ordenado: dos filas centradas detrás del ave, lectura
    // izquierda→derecha y de arriba abajo — nada se empalma.
    if (n <= 1) return [{ x: 0, y: 1.95, z: -3.2, ry: 0, w: 3.4, h: 2.0 }];
    if (n >= 5) {
        const top = Math.ceil(n / 2), bottom = n - top;
        const filas = [{ m: top, y: 2.62 }, { m: bottom, y: 1.18 }];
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
            y: alta ? 2.55 : 1.5,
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
    if (t.tipo === 'grafico_chat' && t.grafico_id) return true;
    if (t.tipo === 'mapa_chat' && t.indicador_id) return true;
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
    // Un tile cuya rasterización cuelga (endpoint lento, red caída) no
    // puede secuestrar el escenario: vencido el presupuesto cae al
    // placeholder y el montaje sigue. Sin este techo el guardia
    // S.montando quedaba true para siempre y ningún tablero posterior
    // volvía a montar — el síntoma: "salió el audio pero el tablero
    // nunca apareció".
    const TECHO_TILE_MS = 15000;
    const conTecho = (prom, ms) => Promise.race([
        prom,
        new Promise((_, rej) => setTimeout(() => rej(new Error('tile timeout')), ms)),
    ]);
    try {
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
            const tex = await conTecho(_texTile(tile), TECHO_TILE_MS);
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
        } catch (e) {
            // vencido o sin textura: placeholder en vez de desaparecer
            try {
                const tex2 = _texTexto({
                    titulo: tile.titulo || 'Tile',
                    texto: 'El gráfico tardó demasiado — ábrelo desde la ficha del indicador.',
                }, 640, 400);
                const grp2 = _panelMesh(tex2, L.w, L.h, tile.titulo);
                grp2.position.set(L.x, L.y, L.z);
                grp2.rotation.y = L.ry;
                grp2.userData.base = { x: L.x, y: L.y, z: L.z, ry: L.ry };
                grp2.userData.flotando = false;
                grp2.userData.idx = i;
                grp2.userData.dim = 1;
                grp2.userData.url = tile.fuente_url || null;
                grp2.userData.w = L.w;
                grp2.userData.h = L.h;
                S.root.add(grp2);
                S.panels.push(grp2);
                _tweenPanel(grp2, L, .12 * i);
                ok++;
            } catch (e2) { /* ni el placeholder — este tile se salta */ }
        }
    }
    } finally {
        S.montando = false;   // el escenario jamás queda secuestrado
    }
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
    // efectos ambientales de la escena (polvo, banderas, neón, etc.)
    for (const f of S.fx) f(S.t, dt);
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
    if (NOCHE) {
        S.root.add(_cieloNoche());   // cielo estrellado + luna
        S.root.add(_calleSabor());   // cañón, banners, bombillos, neón
    } else {
        S.root.add(_telon());        // el piso/tarima ya lo crea el presentador
        S.root.add(_ciudad());       // jungla de cemento caleña
        S.root.add(_hitosCali());    // Cali: cordillera, río, hitos
    }
    // El arbolito es de la temporada y de los dos mundos: va en la
    // raíz común, no en el escenario de ningún modo.
    S.root.add(_arbolNavidad());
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
