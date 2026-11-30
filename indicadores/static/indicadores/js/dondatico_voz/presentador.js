/* Don Datico Presentador — escena 3D del anfitrión.
 * Carga dondaticolite.glb con three.js vendorizado, arma un mini-rig por
 * huesos (sin hueso de mandíbula ni morph targets: la "voz" se simula con
 * micro-rotaciones de Head/Spine02 guiadas por la amplitud real del audio
 * del TTS) y expone una máquina de estados:
 *   idle | escuchando | pensando | hablando
 * API global: window.DDPresentador = { init, setState, setAmplitudeSource }.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';

const BONES = ['Hip', 'Spine02', 'Head',
               'L_Upperarm', 'R_Upperarm', 'L_Forearm', 'R_Forearm',
               'L_Hand', 'R_Hand'];

const P = {
    renderer: null, scene: null, camera: null, clock: null,
    model: null, bones: {}, base: {}, head: null, spine: null, hip: null,
    mouth: null, frente: new THREE.Vector3(0, 0, 1),
    fold: {},                      // rotación de reposo: alas recogidas
    foldEff: {},                   // fold efectivo (pliegue × estiramiento)
    estirar: null, tEstirar: 8 + Math.random() * 12,
    estado: 'idle', ampSrc: null, ampSuave: 0,
    w: { escuchar: 0, pensar: 0, hablar: 0 },   // pesos de estado (transiciones suaves)
    nod: 0, _ampPrev: 0, _nodCd: 0,             // cabeceo de énfasis al hablar
    miradaYaw: 0, miradaObj: 0, tMirada: 0,
    mouseX: 0, mouseY: 0, listo: false,
    perch: null, visual: null, fly: null, home: null,
    idea: null, ideaGlow: 0, ideaOn: false,
};

/* Suavizado exponencial INDEPENDIENTE de los FPS: antes era un lerp con
   factor fijo por frame, así que la misma escena se veía más brusca a
   30 fps que a 144. `damp` integra el dt real del reloj. */
const damp = THREE.MathUtils.damp;

function _init(container, glbUrl) {
    if (P.renderer) return Promise.resolve();
    const w = container.clientWidth, h = container.clientHeight;

    P.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    P.renderer.setSize(w, h);
    P.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    P.renderer.shadowMap.enabled = true;
    P.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    P.renderer.outputColorSpace = THREE.SRGBColorSpace;
    P.renderer.xr.enabled = true;
    container.appendChild(P.renderer.domElement);

    P.scene = new THREE.Scene();
    P.scene.fog = new THREE.Fog(0xdfd2c4, 7, 22);   // bruma cálida del atardecer

    P.camera = new THREE.PerspectiveCamera(38, w / h, .1, 40);
    P.camera.position.set(0, 1.3, 3.45);
    P.camera.lookAt(0, 1.0, 0);

    // Rig VR: en sesión inmersiva el HMD posee la pose local de la
    // cámara; el director (posObj/lookObj) se transfiere al rig.
    P.camRig = new THREE.Group();
    P.camRig.add(P.camera);
    P.scene.add(P.camRig);
    // Botón "Enter VR" dentro del escenario (solo habilitado si el
    // navegador soporta WebXR — visores).
    const vrBtn = VRButton.createButton(P.renderer);
    vrBtn.style.position = 'absolute';
    vrBtn.style.top = '.9rem';
    vrBtn.style.left = '50%';
    vrBtn.style.transform = 'translateX(-50%)';
    vrBtn.style.zIndex = '8';
    if (navigator.xr && navigator.xr.isSessionSupported) {
      navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
        if (ok) container.appendChild(vrBtn);
      });
    }

    // Luces: key cálida + fill fría + contraluz suave
    const key = new THREE.DirectionalLight(0xfff4e0, 1.15);
    key.position.set(2.2, 3.4, 2.6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    P.scene.add(key);
    const fill = new THREE.DirectionalLight(0xbfd8f0, .5);
    fill.position.set(-2.4, 1.6, 1.4);
    P.scene.add(fill);
    P.scene.add(new THREE.HemisphereLight(0xeaf1f8, 0x9db4c8, .75));
    const rim = new THREE.DirectionalLight(0x7fb3e0, .4);
    rim.position.set(0, 2.2, -2.8);
    P.scene.add(rim);

    // Tarima
    const piso = new THREE.Mesh(
        new THREE.CylinderGeometry(1.35, 1.5, .06, 48),
        new THREE.MeshStandardMaterial({ color: 0xdfe9f2, roughness: .85 }));
    piso.position.y = -.03;
    piso.receiveShadow = true;
    P.scene.add(piso);
    const aro = new THREE.Mesh(
        new THREE.TorusGeometry(1.05, .012, 8, 64),
        new THREE.MeshBasicMaterial({ color: 0x1a5b9e, transparent: true, opacity: .35 }));
    aro.rotation.x = -Math.PI / 2;
    aro.position.y = .015;
    P.scene.add(aro);

    // Escenario 3D (telón + paneles) — panel3d.js, si está cargado
    if (window.DDStage)
        window.DDStage.init(P.scene, P.camera, P.renderer.domElement);

    // Director de cámara
    P.look = new THREE.Vector3(0, 1.05, 0);
    P.posObj = new THREE.Vector3(0, 1.3, 3.45);
    P.lookObj = new THREE.Vector3(0, 1.05, 0);
    P.shot = null; P.shots = []; P.tShot = 0; P.prevEstado = 'idle';

    // Parallax suave con el mouse
    container.addEventListener('pointermove', e => {
        const r = container.getBoundingClientRect();
        P.mouseX = ((e.clientX - r.left) / r.width - .5) * 2;
        P.mouseY = ((e.clientY - r.top) / r.height - .5) * 2;
    });

    window.addEventListener('resize', () => {
        const w2 = container.clientWidth, h2 = container.clientHeight;
        if (!w2 || !h2) return;
        P.camera.aspect = w2 / h2;
        P.camera.updateProjectionMatrix();
        P.renderer.setSize(w2, h2);
    });

    P.clock = new THREE.Clock();

    return new Promise((res, rej) => {
        new GLTFLoader().load(glbUrl, gltf => {
            P.model = SkeletonUtils.clone(gltf.scene);
            // Normalizar a ~1.65 unidades de alto centrado en el origen
            const box = new THREE.Box3().setFromObject(P.model);
            const alto = box.max.y - box.min.y || 1;
            const esc = 1.65 / alto;
            P.model.scale.setScalar(esc);
            P.model.position.y = -box.min.y * esc;
            // El GLB mira +X en crudo; girarlo para que quede de frente
            // a la cámara (en el arena usan +90° pero su cámara está al
            // otro lado).
            P.model.rotation.y = -Math.PI / 2;
            P.model.traverse(c => {
                if (c.isMesh || c.isSkinnedMesh) {
                    c.castShadow = true;
                    c.frustumCulled = false;
                }
            });
            // Jerarquía de vuelo: perch (posición + yaw) → visual
            // (roll/pitch/bob) → modelo. La pose base del GLB no se
            // toca: el vuelo se compone por capas.
            P.visual = new THREE.Group();
            P.visual.add(P.model);
            P.perch = new THREE.Group();
            P.perch.add(P.visual);
            P.scene.add(P.perch);
            P.home = new THREE.Vector3(0, 0, .45);
            P.perch.position.copy(P.home);
            P.fly = {
                estado: 'posado',           // posado | volando | hover
                desde: new THREE.Vector3(), hasta: new THREE.Vector3(),
                t: 0, dur: 1, arc: .4, dist: 0, pitchObj: 0,
                yaw: 0, yawObj: 0, roll: 0, pitch: 0, pitchCuerpo: 0,
                ext: 0, fase: Math.random() * 7, flapVel: 0,
                cola: [], tHover: 0, tHop: 13 + Math.random() * 9,
                extQ: {}, ejeAl: {}, ejeBar: {},
            };
            _rig();
            _calcularPliegue();
            _calcularVuelo();
            _boca();
            _idea();
            P.listo = true;
            // setAnimationLoop (no rAF): requerido por WebXR.
            P.renderer.setAnimationLoop(_tick);
            res();
        }, undefined, rej);
    });
}

function _rig() {
    P.model.updateMatrixWorld(true);
    BONES.forEach(n => {
        const b = P.model.getObjectByName(n);
        if (b) { P.bones[n] = b; P.base[n] = b.quaternion.clone(); }
    });
    P.head = P.bones.Head; P.spine = P.bones.Spine02; P.hip = P.bones.Hip;
    // Dirección frontal del modelo (igual que el rig del arena)
    if (P.hip && P.head) {
        const pHip = P.hip.getWorldPosition(new THREE.Vector3());
        const pHead = P.head.getWorldPosition(new THREE.Vector3());
        const f = pHead.sub(pHip).setY(0).normalize();
        if (f.lengthSq() > .1) P.frente.copy(f);
    }
}

/* Convierte una rotación en espacio mundo a un delta en el marco
   local del hueso: local_new = parentInv * delta * parent * local_old. */
function _aLocal(bone, deltaMundo) {
    const parent = bone.parent.getWorldQuaternion(new THREE.Quaternion());
    return parent.clone().invert().multiply(deltaMundo).multiply(parent);
}

/* Pliegue de alas en DOS pasos, como un ave real:
   1) El Upperarm baja casi vertical → el codo queda junto al cuerpo.
   2) Con ese pliegue ya aplicado, el Forearm se mide otra vez y la
      mano se pliega hacia ATRÁS pegada al costado (primarias a la cola).
   Medir el segundo delta sobre la pose ya plegada es lo que evita el
   efecto "barra rígida" de una sola rotación global. */
function _calcularPliegue() {
    const lados = [
        ['L', P.bones.L_Upperarm, P.bones.L_Forearm, P.bones.L_Hand],
        ['R', P.bones.R_Upperarm, P.bones.R_Forearm, P.bones.R_Hand],
    ];
    lados.forEach(([lado, ua, fa, hand]) => {
        if (!ua || !fa) return;
        const s = lado === 'L' ? 1 : -1;
        // Paso 1: húmero hacia abajo y apenas atrás
        const dirU = fa.getWorldPosition(new THREE.Vector3())
            .sub(ua.getWorldPosition(new THREE.Vector3())).normalize();
        const objU = new THREE.Vector3(.10 * s, -.82, -.32).normalize();
        const dU = new THREE.Quaternion().setFromUnitVectors(dirU, objU);
        P.fold[ua.name] = _aLocal(ua, dU);
        // Aplico el pliegue para medir el antebrazo en la pose real
        ua.quaternion.copy(P.base[ua.name]).multiply(P.fold[ua.name]);
        ua.updateMatrixWorld(true);
        // Paso 2: la mano se pliega hacia atrás junto al costado
        if (hand) {
            const dirF = hand.getWorldPosition(new THREE.Vector3())
                .sub(fa.getWorldPosition(new THREE.Vector3())).normalize();
            const objF = new THREE.Vector3(.08 * s, -.80, -.35).normalize();
            const dF = new THREE.Quaternion().setFromUnitVectors(dirF, objF);
            P.fold[fa.name] = _aLocal(fa, dF);
        }
        // Restauro el bind hasta que el tick aplique la pose
        ua.quaternion.copy(P.base[ua.name]);
        ua.updateMatrixWorld(true);
    });
}

/* Pose de alas extendidas y ejes de batida (mismo principio del libro
   3D): húmero y antebrazo se alinean a la envergadura lateral con
   diedro y barrido atrás; la batida rota en el marco del padre con
   ejeAl = D×up (ángulo>0: punta arriba) y ejeBar = ±up (barrido). */
function _calcularVuelo() {
    const up = new THREE.Vector3(0, 1, 0);
    const frente = P.frente.clone().normalize();
    const vLado = new THREE.Vector3().crossVectors(frente, up).normalize();
    const pSp = (P.spine || P.hip).getWorldPosition(new THREE.Vector3());
    const qPadre = new THREE.Quaternion();
    ['L', 'R'].forEach(lado => {
        const ua = P.bones[lado + '_Upperarm'];
        const fa = P.bones[lado + '_Forearm'];
        const ha = P.bones[lado + '_Hand'];
        if (!ua || !fa) return;
        const signo = Math.sign(
            ua.getWorldPosition(new THREE.Vector3())
              .sub(pSp).dot(vLado)) || 1;
        const D = vLado.clone().multiplyScalar(signo)
            .addScaledVector(up, .2)
            .addScaledVector(frente, -.12).normalize();
        const dirU = fa.getWorldPosition(new THREE.Vector3())
            .sub(ua.getWorldPosition(new THREE.Vector3())).normalize();
        P.fly.extQ[ua.name] = _aLocal(ua,
            new THREE.Quaternion().setFromUnitVectors(dirU, D));
        // Con el húmero ya extendido se mide el antebrazo en esa pose
        ua.quaternion.copy(P.base[ua.name]).multiply(P.fly.extQ[ua.name]);
        ua.updateMatrixWorld(true);
        if (ha) {
            const dirF = ha.getWorldPosition(new THREE.Vector3())
                .sub(fa.getWorldPosition(new THREE.Vector3())).normalize();
            P.fly.extQ[fa.name] = _aLocal(fa,
                new THREE.Quaternion().setFromUnitVectors(dirF, D));
        }
        ua.quaternion.copy(P.base[ua.name]);
        ua.updateMatrixWorld(true);
        const ejeAl = new THREE.Vector3().crossVectors(D, up).normalize();
        const ejeBar = up.clone().multiplyScalar(signo);
        [ua, fa, ha].forEach(b => {
            if (!b) return;
            b.parent.getWorldQuaternion(qPadre).invert();
            P.fly.ejeAl[b.name] = ejeAl.clone()
                .applyQuaternion(qPadre).normalize();
            P.fly.ejeBar[b.name] = ejeBar.clone()
                .applyQuaternion(qPadre).normalize();
        });
    });
}

/* Despega/deriva hacia ``v``: arco de altura según distancia; si el
   destino está a ras de suelo el ave aterriza (posado). */
function _volarA(v) {
    const w = P.fly;
    if (!w || !v) return;
    w.desde.copy(P.perch.position);
    w.hasta.copy(v);
    w.dist = Math.max(w.desde.distanceTo(v), .01);
    w.dur = Math.min(Math.max(w.dist * .95, .8), 4.2);
    w.arc = Math.min(.22 + w.dist * .28, 1.1);
    w.t = 0;
    w.pitchObj = 0;
    w.estado = 'volando';
}

/* Boca falsa: el GLB no tiene hueso de mandíbula, así que un elipse
   oscuro hijo del hueso Head se abre/cierra con la amplitud. */
function _boca() {
    if (!P.head) return;
    try {
        const mat = new THREE.MeshBasicMaterial({ color: 0x1a1410 });
        const geo = new THREE.CircleGeometry(1, 20);
        P.mouth = new THREE.Mesh(geo, mat);
        P.mouth.scale.set(.035, .012, 1);
        // Posición local aproximada: debajo y al frente del hueso Head
        const pHead = P.head.getWorldPosition(new THREE.Vector3());
        const hBox = new THREE.Box3().setFromObject(P.head);
        const alto = Math.max(.02, hBox.max.y - hBox.min.y);
        const pos = pHead.clone()
            .add(P.frente.clone().multiplyScalar(.075))
            .add(new THREE.Vector3(0, -alto * .28, 0));
        P.mouth.position.copy(P.head.worldToLocal(pos));
        P.mouth.lookAt(pos.clone().add(P.frente));
        // lookAt en mundo: orientar el elipse hacia el frente
        const q = new THREE.Quaternion().setFromUnitVectors(
            new THREE.Vector3(0, 0, 1), P.frente.clone().normalize());
        P.mouth.quaternion.copy(q);
        P.head.add(P.mouth);
    } catch (e) {
        P.mouth = null;
    }
}

/* "Idea" sobre el sombrero: el sombrero es parte de la malla única
   del GLB — no hay mesh separado — así que el brillo es una bombilla
   cálida + PointLight hijos del hueso Head, posicionados sobre él.
   Alumbra mientras 'pensando' o cuando voz.js llama setIdea(true)
   durante el teatro de espera. */
function _idea() {
    if (!P.head) return;
    try {
        P.idea = new THREE.Group();
        const bomb = new THREE.Mesh(
            new THREE.SphereGeometry(.055, 16, 12),
            new THREE.MeshBasicMaterial({
                color: 0xffd66e, transparent: true, opacity: 0 }));
        const luz = new THREE.PointLight(0xffc95e, 0, 2.6, 1.8);
        P.idea.add(bomb, luz);
        P.idea.userData.bomb = bomb;
        P.idea.userData.luz = luz;
        const pHead = P.head.getWorldPosition(new THREE.Vector3());
        const hBox = new THREE.Box3().setFromObject(P.head);
        const alto = Math.max(.16,
            (hBox.max.y - hBox.min.y) * .95 || .16);
        const pos = pHead.clone()
            .add(new THREE.Vector3(0, alto, 0))
            .add(P.frente.clone().multiplyScalar(.03));
        P.idea.position.copy(P.head.worldToLocal(pos));
        P.idea.visible = false;
        P.head.add(P.idea);
    } catch (e) { P.idea = null; }
}

function _rot(bone, base, ax, ay, az) {
    if (!bone || !base) return;
    const q = new THREE.Quaternion()
        .setFromEuler(new THREE.Euler(ax, ay, az));
    bone.quaternion.copy(base).multiply(q);
}

/* Como _rot pero aplica además el pliegue de reposo guardado en
   P.fold[bone.name] (alas recogidas) antes del gesto. */
function _pose(bone, base, ax, ay, az) {
    if (!bone || !base) return;
    bone.quaternion.copy(base);
    const fold = P.foldEff[bone.name] || P.fold[bone.name];
    if (fold) bone.quaternion.multiply(fold);
    if (ax || ay || az)
        bone.quaternion.multiply(new THREE.Quaternion()
            .setFromEuler(new THREE.Euler(ax, ay, az)));
}

// ---------- director de cámara ----------
const _v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const _suave = t => t * t * (3 - 2 * t);
// Punto de flotación frontal: donde el ave queda para sus planos
const _DD_HOVER = _v3(0, 1.0, .7);
// Offsets de cámara EN EL MARCO DEL AVE (relativos a su perch). El
// look apunta al centro del cuerpo (~.85 sobre el perch); si el ave
// vuela, la cámara lo sigue — nunca encuadra el piso vacío.
const _SHOTS_DD = [
    { off: _v3(0, .9, 4.2),        lookOff: _v3(0, .85, 0) }, // frontal
    { off: _v3(-2.5, .7, 3.6),     lookOff: _v3(0, .85, 0) }, // lateral izq
    { off: _v3(2.5, 1.1, 3.7),     lookOff: _v3(0, .9, 0) },  // lateral der
    { off: _v3(.6, 1.25, 3.0),     lookOff: _v3(0, .95, 0) }, // medio
    { off: _v3(-.9, 1.9, 4.1),     lookOff: _v3(0, .75, 0) }, // picado
    { off: _v3(-3.1, 1.2, 4.4), offB: _v3(-1.2, .8, 3.8),
      lookOff: _v3(0, .85, 0) },                              // travelling
];

function _shotPanel(p) {
    // Cámara sobre la normal del panel, nivelada con su centro; la
    // distancia considera anchura y altura (marco + tira de título).
    // El ave vuela al costado-frontal del panel, como presentándolo.
    const d = Math.max(p.w * 1.05, p.h * 2.0 + .35, 2.0);
    const nx = Math.sin(p.ry || 0), nz = Math.cos(p.ry || 0);
    // El ave se planta bien al costado — fuera del ancho del gráfico —
    // y un poco más baja: presenta sin tapar.
    const dd = _v3(p.pos.x + nx * d * .5 + nz * p.w * .62,
                   Math.max(p.pos.y - .35, 1.0),
                   p.pos.z + nz * d * .5 - nx * p.w * .62);
    return { posA: _v3(p.pos.x + nx * d, p.pos.y + .02,
                       p.pos.z + nz * d),
             look: _v3(p.pos.x, p.pos.y, p.pos.z), dur: 4.4, dd,
             foco: p.idx };
}

function _shotDD() {
    const s = _SHOTS_DD[Math.floor(Math.random() * _SHOTS_DD.length)];
    // sigueDD: posObj/look se resuelven cada frame desde el perch —
    // la cámara enmarca al ave donde esté (volando o posada).
    return { off: s.off, offB: s.offB, lookOff: s.lookOff,
             sigueDD: true, dur: 3.4 + Math.random() * .8,
             dd: _DD_HOVER.clone() };
}

function _colaShots() {
    const q = [];
    const ps = (window.DDStage && window.DDStage.paneles)
        ? window.DDStage.paneles() : [];
    if (ps.length) {
        // panorámico amplio barriendo la jungla y el arco de paneles
        q.push({ posA: _v3(-4.0, 3.2, 7.0), posB: _v3(4.0, 3.0, 7.0),
                 look: _v3(0, 2.4, -2.5), dur: 4.5,
                 dd: _DD_HOVER.clone() });
        q.push(_shotDD());              // plano del ave de apertura
        // TODOS los paneles: con pocos, alterna 1:1 con Datico; con
        // muchos, un plano del ave cada 2 gráficos para que llegue a
        // todos aunque la narración sea breve
        const cada = ps.length <= 3 ? 1 : 2;
        ps.forEach((p, i) => {
            q.push(_shotPanel(p));
            if ((i + 1) % cada === 0) q.push(_shotDD());
        });
    } else {
        q.push(_shotDD(), _shotDD(), _shotDD());
    }
    return q;
}

function _tick() {
    // getDelta una sola vez (getElapsedTime también lo consume →
    // llamarlo antes dejaba dt≈0 y el director de cámara no avanzaba)
    const dt = Math.min(P.clock.getDelta(), .05) || .016;
    const t = (P.t = (P.t || 0) + dt);
    if (window.DDStage) window.DDStage.tick(dt);

    // ---------- pesos de estado (las poses se funden, no saltan) ----------
    const st = P.estado;
    P.w.escuchar = damp(P.w.escuchar, st === 'escuchando' ? 1 : 0, 5, dt);
    P.w.pensar = damp(P.w.pensar, st === 'pensando' ? 1 : 0, 4, dt);
    P.w.hablar = damp(P.w.hablar, st === 'hablando' ? 1 : 0, 6, dt);

    // Envolvente de amplitud del TTS: ataque rápido (la boca sigue el
    // inicio del fonema) y relajación lenta (no se cierra de golpe).
    const amp = P.ampSrc ? (P.ampSrc() || 0) : 0;
    P.ampSuave = damp(P.ampSuave, amp, amp > P.ampSuave ? 22 : 7, dt);

    // Cabeceo de énfasis: se dispara cuando la voz "ataca" por encima de
    // un umbral, no en un bucle senoidal — así gesticula al acentuar,
    // como una persona, en vez de picotear todo el tiempo.
    P._nodCd = Math.max(0, P._nodCd - dt);
    if (st === 'hablando' && amp > .45 && P._ampPrev <= .45 && P._nodCd <= 0) {
        P.nod = 1;
        P._nodCd = .9 + Math.random() * .8;
    }
    P._ampPrev = amp;
    P.nod = damp(P.nod, 0, 6, dt);

    // Mirada: sacadas ocasionales suaves; al hablar se concentra al frente
    // (al público), al escuchar sigue al puntero del usuario.
    P.tMirada -= dt;
    if (P.tMirada <= 0) {
        P.miradaObj = (Math.random() - .5) * .4;
        P.tMirada = 2.2 + Math.random() * 3.2;
    }
    P.miradaYaw = damp(P.miradaYaw, P.miradaObj, 2.2, dt);

    // ---------- vuelo: posado ↔ hover ↔ destino ----------
    const w = P.fly;
    const hablandoSt = P.estado === 'hablando';
    if (w.estado === 'volando') {
        w.t += dt;
        const u = Math.min(w.t / w.dur, 1), e = _suave(u);
        const p = w.desde.clone().lerp(w.hasta, e);
        p.y += Math.sin(Math.PI * e) * w.arc;      // arco de altura
        const dx = w.hasta.x - w.desde.x, dz = w.hasta.z - w.desde.z;
        if (Math.abs(dx) + Math.abs(dz) > .05)
            w.yawObj = Math.atan2(dx, dz);          // rumbo de vuelo
        w.pitchObj = THREE.MathUtils.clamp(
            -(Math.cos(Math.PI * e) * Math.PI * w.arc
              + (w.hasta.y - w.desde.y) * .5) * .6, -.5, .5);
        P.perch.position.copy(p);
        if (u >= 1) {
            w.estado = w.hasta.y > .05 ? 'hover' : 'posado';
            w.tHover = w.estado === 'hover' ? 2.4 : 0;
            // Al llegar mira al público (o al frente si aterrizó)
            w.yawObj = w.estado === 'posado' ? 0 : Math.atan2(
                P.camera.position.x - w.hasta.x,
                P.camera.position.z - w.hasta.z);
            if (w.cola.length) _volarA(w.cola.shift());
        }
    } else if (w.estado === 'hover') {
        P.perch.position.y = w.hasta.y + Math.sin(t * 2.1) * .07;
        P.perch.position.x = w.hasta.x + Math.sin(t * .8) * .03;
        if (!hablandoSt) {
            w.tHover -= dt;
            if (w.tHover <= 0)
                _volarA(w.cola.length ? w.cola.shift() : P.home.clone());
        }
    } else {  // posado
        w.yawObj = 0;
        if (!hablandoSt) {
            w.tHop -= dt;
            if (w.tHop <= 0) {      // saltito ambiental: flota y vuelve
                w.tHop = 15 + Math.random() * 12;
                w.cola = [P.home.clone()];
                _volarA(_v3(P.home.x, .85, P.home.z + .15));
            }
        }
    }
    // Suavizados de vuelo (aplican en todo estado)
    const aire = w.estado !== 'posado';
    w.ext = damp(w.ext, aire ? 1 : 0, aire ? 3.5 : 6, dt);
    w.flapVel = damp(w.flapVel,
        w.estado === 'volando' ? 13 : aire ? 8.5 : 0, 3, dt);
    w.fase += dt * w.flapVel;
    let dyaw = w.yawObj - w.yaw;
    dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
    w.yaw += dyaw * Math.min(1, 3.5 * dt);
    w.roll = damp(w.roll, w.estado === 'volando'
        ? THREE.MathUtils.clamp(-dyaw * 3, -.55, .55) : 0, 4.5, dt);
    w.pitch = damp(w.pitch,
        w.estado === 'volando' ? (w.pitchObj || 0) : 0, 3.5, dt);
    w.pitchCuerpo = damp(w.pitchCuerpo,
        w.ext * (w.estado === 'volando' ? .55 : .12), 3, dt);
    P.perch.rotation.y = w.yaw;
    P.visual.rotation.z = w.roll;
    P.visual.rotation.x = w.pitch * .6;
    P.visual.position.y = Math.sin(w.fase) * .045 * w.ext;  // bob batida
    // Cuerpo boca abajo en crucero, casi erguido en hover/posado
    _rot(P.hip, P.base.Hip, w.pitchCuerpo, 0, w.roll * .3);

    // ---------- cabeza y tronco: pose = base + Σ(peso_estado × gesto) ----------
    const wE = P.w.escuchar, wP = P.w.pensar, wH = P.w.hablar;
    const resp = Math.sin(t * 1.4) * .010;              // respiración tranquila
    const voz = P.ampSuave * wH;                        // la voz solo pesa al hablar

    const spinePitch = resp
        + wE * .12                                      // escuchar: se acerca al usuario
        + voz * .02;
    const spineYaw = Math.sin(t * .4) * .015
        + wP * Math.sin(t * .7) * .03
        + voz * Math.sin(t * .9) * .04;
    const spineRoll = Math.sin(t * .55) * .008;         // balanceo sutil de vida
    const headPitch = wE * -.05                         // escuchar: leve inclinación
        + wP * -.06                                     // pensar: mira un poco arriba
        + voz * (.04 + Math.sin(t * 2.1) * .04)         // hablar: cabeceo lento
        + P.nod * .10 * wH;                             // énfasis al acentuar
    const headYaw = P.miradaYaw * (1 - wH * .75)        // hablar: mira al público
        + wE * P.mouseX * .3                            // escuchar: sigue al usuario
        + wP * Math.sin(t * .6) * .12                   // pensar: divaga la mirada
        + voz * Math.sin(t * 1.3) * .05;
    const headRoll = wP * (.06 + Math.sin(t * .45) * .03)
        + wE * .02;

    // Boca: sigue la envolvente de voz con apertura/cierre amortiguados
    if (P.mouth) {
        P.mouth.scale.y = damp(P.mouth.scale.y, .010 + voz * .05, 18, dt);
        P.mouth.scale.x = damp(P.mouth.scale.x, .032 + voz * .012, 12, dt);
    }

    _rot(P.spine, P.base.Spine02, spinePitch, spineYaw, spineRoll);
    _rot(P.head, P.base.Head, headPitch, headYaw, headRoll);

    // Estiramiento ocasional: cada 20-45 s el ave abre un ala (o las
    // dos) un par de segundos y las vuelve a acoplar. No ocurre hablando.
    let amtL = 0, amtR = 0;
    if (P.estirar) {
        const pr = (t - P.estirar.t0) / P.estirar.dur;
        if (pr >= 1) P.estirar = null;
        else {
            const a = Math.sin(Math.PI * pr);          // sube y baja suave
            if (P.estirar.lado !== 'R') amtL = a;
            if (P.estirar.lado !== 'L') amtR = a;
        }
    } else if (P.estado !== 'hablando') {
        P.tEstirar -= dt;
        if (P.tEstirar <= 0) {
            P.estirar = {
                lado: Math.random() < .6
                    ? (Math.random() < .5 ? 'L' : 'R') : 'AMBOS',
                t0: t, dur: 1.6 + Math.random() * 1.4 };
            P.tEstirar = 22 + Math.random() * 24;
        }
    }
    P.foldEff = {};
    ['L_Upperarm', 'R_Upperarm', 'L_Forearm', 'R_Forearm'].forEach(n => {
        const f = P.fold[n];
        if (!f) return;
        const amt = n[0] === 'L' ? amtL : amtR;
        P.foldEff[n] = amt > 0
            ? new THREE.Quaternion().slerp(f, 1 - amt) : f;
    });

    // Alas: posado (pliegue + micro-gestos) ↔ vuelo (extensión +
    // batida). El blend ``ext`` interpola entre ambas poses; la batida
    // se premultiplica con ejes medidos en el marco del padre.
    const ext = w.ext, perchAmt = 1 - ext, ph = w.fase;
    const crucero = w.estado === 'volando';
    const AMP_AL = { Upperarm: crucero ? .8 : .95,
                     Forearm: crucero ? .2 : .14,
                     Hand: crucero ? .16 : .1 };
    const FASE_AL = { Forearm: -.6, Hand: -1.15 };
    const BAR_AL = { Upperarm: .28 };
    const g = voz;   // gesticulación de alas ligada a la voz (fundida por estado)
    const abrir = g * .10 * perchAmt;
    const micro = (.03 + g * .18) * perchAmt;
    const gesto = {
        L_Upperarm: [abrir * Math.sin(t * 1.6 + .9), 0, abrir * .6],
        R_Upperarm: [abrir * Math.sin(t * 1.6), 0, -abrir * .6],
        L_Forearm: [micro * Math.sin(t * 1.3), 0, -micro * .4],
        R_Forearm: [micro * Math.sin(t * 1.5 + .5), 0, micro * .4],
    };
    ['L_Upperarm', 'R_Upperarm', 'L_Forearm', 'R_Forearm',
     'L_Hand', 'R_Hand'].forEach(n => {
        const b = P.bones[n]; if (!b) return;
        const fq = P.foldEff[n] || P.fold[n];
        const eq = w.extQ[n];
        const post = P.base[n].clone();
        if (fq && eq) post.multiply(fq.clone().slerp(eq, ext));
        else if (fq) post.multiply(fq);
        else if (eq) post.multiply(eq);
        const ges = gesto[n];
        if (ges && (ges[0] || ges[2]))
            post.multiply(new THREE.Quaternion().setFromEuler(
                new THREE.Euler(ges[0], ges[1], ges[2])));
        const eAl = w.ejeAl[n], eBar = w.ejeBar[n];
        const seg = n.split('_')[1];
        if (eAl && ext > .02) {
            const qAl = new THREE.Quaternion().setFromAxisAngle(eAl,
                (AMP_AL[seg] || 0) * ext *
                Math.cos(ph + (FASE_AL[seg] || 0)));
            if (eBar && BAR_AL[seg]) {
                const qBar = new THREE.Quaternion().setFromAxisAngle(eBar,
                    BAR_AL[seg] * ext * Math.sin(ph));
                b.quaternion.copy(qAl).multiply(qBar).multiply(post);
            } else {
                b.quaternion.copy(qAl).multiply(post);
            }
        } else {
            b.quaternion.copy(post);
        }
    });

    // Sombrero-idea: brillo pulsante (2 armónicos) mientras piensa o
    // hace el teatro de espera.
    P.ideaGlow = damp(P.ideaGlow,
        (P.estado === 'pensando' || P.ideaOn) ? 1 : 0, 5, dt);
    if (P.idea) {
        const gl = P.ideaGlow;
        P.idea.visible = gl > .03;
        P.idea.userData.luz.intensity =
            gl * (1.3 + Math.sin(t * 9) * .6 + Math.sin(t * 23) * .2);
        P.idea.userData.bomb.material.opacity = .3 + gl * .7;
        P.idea.userData.bomb.scale.setScalar(
            .6 + gl * .5 + Math.sin(t * 7) * .1 * gl);
        P.idea.userData.bomb.position.y = Math.sin(t * 2.4) * .02;
    }

    // ---------- cámara ----------
    const hablando = P.estado === 'hablando';
    if (hablando && P.prevEstado !== 'hablando')
        P.shots = _colaShots();                    // guion nuevo al hablar
    P.prevEstado = P.estado;

    if (hablando) {
        if (!P.shot || P.tShot >= P.shot.dur) {
            if (!P.shots.length) P.shots = _colaShots();  // recicla
            P.shot = P.shots.shift();
            P.tShot = 0;
            if (P.shot.dd) _volarA(P.shot.dd);  // el ave va al plano
            // Foco: atenúa los demás paneles (o restaura con null)
            if (window.DDStage && window.DDStage.enfocar)
                window.DDStage.enfocar(
                    P.shot.foco != null ? P.shot.foco : null);
        }
        P.tShot += dt;
        if (P.shot.sigueDD) {
            // Plano del ave: cámara y look en su marco — la sigue
            // en vuelo, no apunta a donde estaba posada.
            const base = P.perch.position;
            P.posObj.copy(base).add(P.shot.off);
            if (P.shot.offB)
                P.posObj.lerp(base.clone().add(P.shot.offB),
                    _suave(Math.min(P.tShot / P.shot.dur, 1)));
            P.lookObj.copy(base).add(P.shot.lookOff);
        } else {
            P.posObj.copy(P.shot.posA);
            if (P.shot.posB) P.posObj.lerp(P.shot.posB,
                _suave(Math.min(P.tShot / P.shot.dur, 1)));
            P.lookObj.copy(P.shot.look);
        }
    } else {
        P.shot = null;
        P.posObj.set(P.mouseX * .25, 1.3 - P.mouseY * .12, 3.45);
        P.lookObj.set(0, 1.05, 0);
        if (w.estado === 'hover') _volarA(P.home.clone());  // regresa
        if (window.DDStage && window.DDStage.enfocar)
            window.DDStage.enfocar(null);              // suelta el foco
    }
    // Portrait (móvil vertical): el frustum horizontal se encoge y el
    // personaje queda recortado. Se retrocede la cámara escalando el
    // vector pos→foco según el aspect, conservando la composición del
    // plano (retratos, close-ups y vuelos pasan todos por posObj).
    if (P.camera.aspect < 1) {
        const k = Math.min(1 / P.camera.aspect, 1.85);
        P.posObj.set(
            P.lookObj.x + (P.posObj.x - P.lookObj.x) * k,
            P.lookObj.y + (P.posObj.y - P.lookObj.y) * k,
            P.lookObj.z + (P.posObj.z - P.lookObj.z) * k);
    }

    P.camera.position.x = damp(P.camera.position.x, P.posObj.x, 4, dt);
    P.camera.position.y = damp(P.camera.position.y, P.posObj.y, 4, dt);
    P.camera.position.z = damp(P.camera.position.z, P.posObj.z, 4, dt);
    P.look.x = damp(P.look.x, P.lookObj.x, 5, dt);
    P.look.y = damp(P.look.y, P.lookObj.y, 5, dt);
    P.look.z = damp(P.look.z, P.lookObj.z, 5, dt);
    P.camera.lookAt(P.look);

    // En VR el HMD sobreescribe la pose local de la cámara; el encuadre
    // del director (ya damped en camera) pasa al rig y la cabeza se
    // compone encima.
    if (P.renderer.xr.isPresenting) {
        P.camRig.position.copy(P.camera.position);
        P.camRig.quaternion.copy(P.camera.quaternion);
        P.camera.position.set(0, 0, 0);
        P.camera.quaternion.identity();
    }

    P.renderer.render(P.scene, P.camera);
}

window.DDPresentador = {
    init: _init,
    listo: () => P.listo,
    setState: s => { P.estado = s; },
    setAmplitudeSource: fn => { P.ampSrc = fn; },
    setIdea: v => { P.ideaOn = !!v; },
};
