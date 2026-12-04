/* Don Datico — Misiones · motor single-player
 * Render, input, controlador de jugador, colisiones AABB, rayo de escaneo,
 * partículas y audio sintetizado. Sin red: todo corre local.
 *
 * NO es un shooter: el DT-7 es un ESCÁNER. Mantener clic proyecta un rayo
 * de sincronía que NORMALIZA registros corruptos (no los "mata"). Los
 * registros no disparan: emiten un AURA DE RUIDO que degrada la SEÑAL del
 * jugador por proximidad. El escáner usa CARGA autorrecargable, no munición. */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Arma } from './arma.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';

export const WALK = 6.2, SPRINT = 9.8, CROUCH = 3.2, ADS = 3.9, JUMP_V = 8.3, GRAV = -22, EYE = 1.62, EYE_C = 1.08;
export const RADIUS = 0.45, ALTO = 1.8, ALTO_C = 1.25, STEP = 0.4;
const ACC_SUELO = 70, FRICCION = 11, ACC_AIRE = 14, COYOTE = .11, BUFFER_SALTO = .13;
export const ALCANCE_ESCANER = 30;      // metros del rayo de sincronía

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();

/* ---------- Geometría de rayos ---------- */
export function rayAABB(o, d, min, max) {
    let tmin = 0, tmax = Infinity;
    for (const k of ['x', 'y', 'z']) {
        const di = d[k];
        if (Math.abs(di) < 1e-9) {
            if (o[k] < min[k] || o[k] > max[k]) return null;
            continue;
        }
        let t1 = (min[k] - o[k]) / di, t2 = (max[k] - o[k]) / di;
        if (t1 > t2) [t1, t2] = [t2, t1];
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
        if (tmin > tmax) return null;
    }
    return tmin > 0 ? tmin : null;
}

/* Distancia² mínima rayo o+t·d (t≥0) ↔ segmento a-b → {t, d2} */
export function raySegment(o, d, a, b) {
    const ab = _v.subVectors(b, a), ao = _v2.subVectors(o, a);
    const dab = d.dot(ab), abab = ab.dot(ab), dao = d.dot(ao), abao = ab.dot(ao);
    const den = abab - dab * dab;
    let s, t;
    if (Math.abs(den) < 1e-9) { s = 0; t = Math.max(0, -dao); }
    else {
        s = THREE.MathUtils.clamp((abao - dao * dab) / den, 0, 1);
        t = s * dab - dao;
        if (t < 0) { t = 0; s = THREE.MathUtils.clamp(abab ? -abao / abab : 0, 0, 1); }
    }
    const pr = _v3.copy(o).addScaledVector(d, t);
    const ps = a.clone().addScaledVector(ab, s);
    return { t, d2: pr.distanceToSquared(ps) };
}

/* ---------- Emisor de eventos mínimo ---------- */
class Emitter {
    constructor() { this._h = {}; }
    on(ev, fn) { (this._h[ev] ??= []).push(fn); return this; }
    off(ev) { delete this._h[ev]; return this; }
    emit(ev, ...a) { (this._h[ev] || []).forEach(f => f(...a)); }
}

/* ---------- Audio sintetizado ---------- */
export class Audio {
    constructor() { this.ac = null; this.muted = false; this.amb = null; this.vol = .8; this.master = null; }
    ctx() {
        if (!this.ac) {
            const ac = this.ac = new (window.AudioContext || window.webkitAudioContext)();
            const comp = ac.createDynamicsCompressor();
            comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 5;
            comp.attack.value = .003; comp.release.value = .18;
            this.master = ac.createGain(); this.master.gain.value = this.vol;
            this.master.connect(comp).connect(ac.destination);
            // Eco corto: cola de los disparos
            this.eco = ac.createDelay(1); this.eco.delayTime.value = .11;
            const fb = ac.createGain(); fb.gain.value = .3;
            const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1700;
            this.ecoIn = ac.createGain(); this.ecoIn.gain.value = .35;
            this.ecoIn.connect(this.eco); this.eco.connect(lp).connect(fb).connect(this.eco); lp.connect(this.master);
            const n = ac.sampleRate, buf = ac.createBuffer(1, n, n), ch = buf.getChannelData(0);
            for (let i = 0; i < n; i++) ch[i] = Math.random() * 2 - 1;
            this.ruido = buf;
        }
        if (this.ac.state === 'suspended') this.ac.resume();
        return this.ac;
    }
    setVol(v) { this.vol = v; if (this.master) this.master.gain.value = v; }
    _out(node, pan = 0, eco = false) {
        let n = node;
        if (pan && this.ac.createStereoPanner) {
            const p = this.ac.createStereoPanner(); p.pan.value = THREE.MathUtils.clamp(pan, -1, 1);
            n.connect(p); n = p;
        }
        n.connect(this.master); if (eco) n.connect(this.ecoIn);
    }
    beep(f0, f1, dur, type = 'sawtooth', vol = .18, delay = 0, pan = 0, eco = false) {
        if (this.muted || vol <= 0) return;
        try {
            const ac = this.ctx(), t = ac.currentTime + delay;
            const o = ac.createOscillator(), g = ac.createGain();
            o.type = type;
            o.frequency.setValueAtTime(f0, t);
            o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
            g.gain.setValueAtTime(vol, t);
            g.gain.exponentialRampToValueAtTime(.001, t + dur);
            o.connect(g); this._out(g, pan, eco);
            o.start(t); o.stop(t + dur + .02);
        } catch (e) { /* sin audio */ }
    }
    noise(dur, vol = .12, delay = 0, hp = 800, pan = 0, eco = false, lp = 0) {
        if (this.muted || vol <= 0) return;
        try {
            const ac = this.ctx(), t = ac.currentTime + delay;
            const src = ac.createBufferSource(); src.buffer = this.ruido;
            const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
            const g = ac.createGain();
            g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.001, t + dur);
            let n = src.connect(f);
            if (lp) { const l = ac.createBiquadFilter(); l.type = 'lowpass'; l.frequency.value = lp; n = n.connect(l); }
            n.connect(g); this._out(g, pan, eco);
            src.start(t, Math.random() * .5); src.stop(t + dur + .02);
        } catch (e) {}
    }
    ambient(freqs = [55, 82.5, 110], vol = .03, viento = .02) {
        try {
            if (this.amb) {
                // Reafina por mapa sin recrear la capa.
                this.amb.gain.gain.value = vol;
                (this.amb.oscs || []).forEach((o, i) => { if (freqs[i]) o.frequency.value = freqs[i]; });
                if (this.amb.viento) this.amb.viento.gain.value = viento;
                return;
            }
            const ac = this.ctx(), g = ac.createGain();
            g.gain.value = vol; g.connect(this.master);
            const oscs = freqs.map(f => {
                const o = ac.createOscillator();
                o.type = 'sine'; o.frequency.value = f; o.connect(g); o.start();
                return o;
            });
            // Capa de viento urbano: ruido filtrado con vaivén lento.
            const w = ac.createGain(); w.gain.value = viento; w.connect(this.master);
            const src = ac.createBufferSource(); src.buffer = this.ruido; src.loop = true;
            const wf = ac.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 480; wf.Q.value = .6;
            src.connect(wf).connect(w);
            const lfo = ac.createOscillator(); lfo.frequency.value = .07;
            const lg = ac.createGain(); lg.gain.value = viento * .5;
            lfo.connect(lg).connect(w.gain); lfo.start(); src.start();
            this.amb = { gain: g, oscs, viento: w };
        } catch (e) {}
    }
    /* Zumbido continuo del rayo de sincronía: sube de tono con el
     * progreso del registro alcanzado. scanHum(false) lo apaga. */
    scanHum(on, prog = 0) {
        try {
            if (on) {
                if (!this.hum) {
                    const ac = this.ctx(), g = ac.createGain();
                    const o = ac.createOscillator(), o2 = ac.createOscillator();
                    o.type = 'sine'; o2.type = 'triangle';
                    g.gain.value = .045;
                    o.connect(g); o2.connect(g); g.connect(this.master);
                    o.start(); o2.start();
                    this.hum = { g, o, o2 };
                }
                const f = 180 + prog * 340;
                this.hum.o.frequency.value = f;
                this.hum.o2.frequency.value = f * 2.01;
                this.hum.g.gain.value = .04 + prog * .05;
            } else if (this.hum) {
                const h = this.hum; this.hum = null;
                h.g.gain.setTargetAtTime(.0001, this.ac.currentTime, .05);
                setTimeout(() => { try { h.o.stop(); h.o2.stop(); } catch (x) {} }, 300);
            }
        } catch (e) {}
    }
    get sfx() {
        const b = this.beep.bind(this), n = this.noise.bind(this);
        return {
            // Escáner: inicio del rayo de sincronía (suave, electrónico)
            scan:    () => { b(620, 980, .18, 'sine', .10); b(1240, 1560, .12, 'sine', .04, .02); },
            // Tic breve mientras se escanea (retroalimentación, no estridente)
            scanTick:() => b(1500 + Math.random() * 500, 1500, .03, 'sine', .035),
            // Registro normalizado: arpegio luminoso + barrido y golpe grave
            depurado:() => { [660, 880, 1320].forEach((f, i) => b(f, f, .14, 'sine', .13, i * .07));
                n(.3, .06, 0, 1200, 0, false, 2400); b(140, 60, .25, 'sine', .1); },
            // Clic de interfaz (menús, paneles de decisión)
            click:   () => b(1500, 900, .05, 'square', .05),
            // El rayo fija un registro: pip de captura
            lock:    () => { b(1500, 1900, .07, 'sine', .07); b(760, 760, .05, 'sine', .05, .05); },
            // Fallo de calidad anotado para la evaluación final
            hallazgo:() => { b(300, 210, .3, 'triangle', .12); b(210, 160, .3, 'triangle', .09, .12); },
            // Pulso del aura de ruido (estática grave, posicional)
            ruidoPulse:(pan = 0, vol = 1) => { n(.22, .10 * vol, 0, 300, pan, false, 900); b(90, 60, .22, 'sine', .06 * vol, 0, pan); },
            // Degradación de señal (crepitación suave, no "impacto de bala")
            hurt:    () => { n(.12, .12, 0, 1800, 0, false, 2500); b(320, 240, .1, 'sine', .05); },
            // Recalibrar el escáner (purga de carga)
            vent:    () => { n(.18, .12, 0, 1400, 0, false, 700); b(500, 240, .18, 'sine', .07, .02); },
            recalOk: () => { [740, 990].forEach((f, i) => b(f, f, .1, 'sine', .09, i * .08)); },
            dry:     () => b(900, 700, .05, 'sine', .05),
            beat:    () => { b(70, 48, .12, 'sine', .32); b(64, 44, .12, 'sine', .25, .18); },
            fall:    (pan = 0) => { n(.14, .12, 0, 150, pan, false, 900); b(90, 40, .16, 'triangle', .12, 0, pan); },
            spawn:   (pan = 0) => { b(200, 1200, .35, 'sine', .06, 0, pan); n(.3, .04, 0, 2000, pan); },
            death:   () => { b(400, 40, .6, 'sawtooth', .25); b(300, 30, .7, 'triangle', .2, .1); },
            respawn: () => { b(300, 900, .25, 'sine', .18); b(500, 1200, .2, 'sine', .12, .12); },
            step:    () => { n(.05, .05, 0, 220 + Math.random() * 260, 0, false, 1300 + Math.random() * 500); },
            jump:    () => { b(180, 420, .14, 'sine', .08); },
            land:    () => { b(150, 65, .1, 'triangle', .1); n(.05, .05, 0, 300); },
            pickup:  () => { [660, 880, 1320].forEach((f, i) => b(f, f, .1, 'sine', .14, i * .06)); },
            deliver: () => { [523, 659, 784, 1046].forEach((f, i) => b(f, f, .14, 'triangle', .14, i * .09)); },
            wrong:   () => { b(200, 120, .25, 'square', .12); },
            wave:    () => { [392, 392, 392, 311].forEach((f, i) => b(f, f, .22, 'square', .12, i * .22)); },
            win:     () => { [523, 659, 784, 1046, 1318].forEach((f, i) => b(f, f, .2, 'triangle', .16, i * .11)); },
            lose:    () => { [400, 350, 300, 200].forEach((f, i) => b(f, f * .9, .3, 'sawtooth', .14, i * .25)); },
            tick:    () => b(1000, 1000, .04, 'square', .06),
            alert:   () => { b(700, 900, .08, 'square', .08); b(700, 900, .08, 'square', .08, .12); },
        };
    }
}

/* ---------- Partículas (pool único de Points) ---------- */
class Particulas {
    constructor(scene, max = 600) {
        this.max = max; this.n = 0;
        this.p = new Float32Array(max * 3);
        this.c = new Float32Array(max * 3);
        this.vel = new Float32Array(max * 3);
        this.life = new Float32Array(max);
        this.life0 = new Float32Array(max);
        this.geo = new THREE.BufferGeometry();
        this.geo.setAttribute('position', new THREE.BufferAttribute(this.p, 3));
        this.geo.setAttribute('color', new THREE.BufferAttribute(this.c, 3));
        this.mat = new THREE.PointsMaterial({ size: .09, vertexColors: true, transparent: true,
            opacity: .95, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
        this.pts = new THREE.Points(this.geo, this.mat);
        this.pts.frustumCulled = false;
        scene.add(this.pts);
        this.geo.setDrawRange(0, 0);
        this.col = new THREE.Color();
    }
    emit(pos, color, n = 10, speed = 3, life = .4, up = 1, spread = 1) {
        this.col.set(color);
        for (let k = 0; k < n; k++) {
            if (this.n >= this.max) return;
            const i = this.n++;
            this.p[i * 3] = pos.x; this.p[i * 3 + 1] = pos.y; this.p[i * 3 + 2] = pos.z;
            this.vel[i * 3] = (Math.random() - .5) * speed * spread;
            this.vel[i * 3 + 1] = Math.random() * speed * up;
            this.vel[i * 3 + 2] = (Math.random() - .5) * speed * spread;
            this.c[i * 3] = this.col.r; this.c[i * 3 + 1] = this.col.g; this.c[i * 3 + 2] = this.col.b;
            this.life[i] = this.life0[i] = life * (.6 + Math.random() * .6);
        }
    }
    tick(dt) {
        for (let i = 0; i < this.n; i++) {
            this.life[i] -= dt;
            if (this.life[i] <= 0) {
                const j = --this.n;
                for (let k = 0; k < 3; k++) {
                    this.p[i * 3 + k] = this.p[j * 3 + k];
                    this.vel[i * 3 + k] = this.vel[j * 3 + k];
                    this.c[i * 3 + k] = this.c[j * 3 + k];
                }
                this.life[i] = this.life[j]; this.life0[i] = this.life0[j];
                i--; continue;
            }
            this.vel[i * 3 + 1] -= 9 * dt;
            this.p[i * 3] += this.vel[i * 3] * dt;
            this.p[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
            this.p[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
            if (this.p[i * 3 + 1] < .02) { this.p[i * 3 + 1] = .02; this.vel[i * 3 + 1] *= -.3; }
            const f = this.life[i] / this.life0[i];
            this.c[i * 3] *= .98; this.c[i * 3 + 1] *= .98; this.c[i * 3 + 2] *= .98;
            if (f < .3) { this.c[i * 3] *= .9; this.c[i * 3 + 1] *= .9; this.c[i * 3 + 2] *= .9; }
        }
        this.geo.attributes.position.needsUpdate = true;
        this.geo.attributes.color.needsUpdate = true;
        this.geo.setDrawRange(0, this.n);
    }
}

/* ---------- Haz de escaneo (rayo continuo de sincronía) ----------
 * Un cilindro aditivo suave del escáner al objetivo + un resplandor en el
 * punto de contacto. No es una bala: permanece mientras se escanea. */
class Haz {
    constructor(scene) {
        this.scene = scene;
        this.geo = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
        this.mat = new THREE.MeshBasicMaterial({ color: 0x7cd8ff, transparent: true,
            opacity: .5, depthWrite: false, blending: THREE.AdditiveBlending });
        this.mesh = new THREE.Mesh(this.geo, this.mat);
        this.mesh.frustumCulled = false; this.mesh.visible = false;
        scene.add(this.mesh);
        const cv = document.createElement('canvas'); cv.width = cv.height = 64;
        const g = cv.getContext('2d');
        const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.35, 'rgba(150,230,255,.8)');
        gr.addColorStop(1, 'rgba(80,180,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
        this.glow = new THREE.Sprite(new THREE.SpriteMaterial({
            map: new THREE.CanvasTexture(cv), color: 0x7cd8ff,
            transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        this.glow.visible = false; this.glow.scale.setScalar(.7);
        scene.add(this.glow);
        // Halo exterior: le da volumen al rayo (más ancho y más tenue).
        this.halo = new THREE.Mesh(this.geo, new THREE.MeshBasicMaterial({
            color: 0x7cd8ff, transparent: true, opacity: .16,
            depthWrite: false, blending: THREE.AdditiveBlending }));
        this.halo.frustumCulled = false; this.halo.visible = false;
        scene.add(this.halo);
        // Brillo en la boca del emisor del DT-7.
        this.muzzle = new THREE.Sprite(new THREE.SpriteMaterial({
            map: this.glow.material.map, color: 0x7cd8ff, transparent: true,
            depthWrite: false, blending: THREE.AdditiveBlending }));
        this.muzzle.visible = false; this.muzzle.scale.setScalar(.35);
        scene.add(this.muzzle);
        // Anillo de fijación sobre el registro: late y cierra con el progreso.
        const cr = document.createElement('canvas'); cr.width = cr.height = 64;
        const rg = cr.getContext('2d');
        rg.strokeStyle = 'rgba(255,255,255,.95)'; rg.lineWidth = 5;
        rg.beginPath(); rg.arc(32, 32, 24, 0, Math.PI * 2); rg.stroke();
        rg.strokeStyle = 'rgba(255,255,255,.35)'; rg.lineWidth = 2;
        rg.beginPath(); rg.arc(32, 32, 29, 0, Math.PI * 2); rg.stroke();
        this.ring = new THREE.Sprite(new THREE.SpriteMaterial({
            map: new THREE.CanvasTexture(cr), color: 0x7cd8ff, transparent: true,
            depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
        this.ring.visible = false;
        scene.add(this.ring);
        this.prog = 0;
        this.activo = false;
    }
    mostrar(a, b, color = 0x7cd8ff, inten = 1) {
        const dir = _v.subVectors(b, a), len = dir.length();
        if (len < .05) { this.ocultar(); return; }
        this.mesh.visible = this.glow.visible = this.halo.visible = this.muzzle.visible = true;
        this.mesh.material.color.set(color); this.glow.material.color.set(color);
        this.halo.material.color.set(color); this.muzzle.material.color.set(color);
        this.ring.material.color.set(color);
        this.mat.opacity = .5 * inten;
        this.mesh.scale.set(.012 * (.8 + inten * .4), len, .012 * (.8 + inten * .4));
        this.mesh.position.copy(a).addScaledVector(dir, .5);
        this.mesh.quaternion.setFromUnitVectors(_v2.set(0, 1, 0), dir.normalize());
        this.halo.scale.set(.05, len, .05);
        this.halo.position.copy(this.mesh.position);
        this.halo.quaternion.copy(this.mesh.quaternion);
        this.halo.material.opacity = .16 * inten;
        this.muzzle.position.copy(a);
        this.glow.position.copy(b); this.ring.position.copy(b);
        this.activo = true;
    }
    ocultar() {
        this.mesh.visible = this.glow.visible = this.halo.visible
            = this.muzzle.visible = this.ring.visible = false;
        this.activo = false; this.prog = 0;
    }
    tick(dt) {
        if (!this.activo) return;
        const now = performance.now();
        // Pulso sutil del resplandor: el haz "respira" mientras sincroniza
        this.glow.material.opacity = .75 + Math.sin(now * .012) * .2;
        // El anillo de fijación late y se cierra con el progreso.
        this.ring.visible = this.prog > 0;
        if (this.prog > 0) {
            this.ring.scale.setScalar(.55 + this.prog * .5 + Math.sin(now * .016) * .05);
            this.ring.material.opacity = .5 + this.prog * .4;
            this.halo.material.opacity = .16 + this.prog * .12 + Math.sin(now * .02) * .03;
        }
    }
}

/* ---------- Motor ---------- */
export class Engine extends Emitter {
    constructor(container) {
        super();
        this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        this.renderer.setSize(innerWidth, innerHeight);
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 1.1;
        this.renderer.xr.enabled = true;
        this.renderer.xr.setReferenceSpaceType('local-floor');
        container.appendChild(this.renderer.domElement);
        this.dom = this.renderer.domElement;
        // "Enter VR": auto-deshabilitado cuando no hay WebXR.
        if (navigator.xr && navigator.xr.isSessionSupported) {
      navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
        if (!ok) return;
        // dom-overlay: el HUD (DOM) se proyecta como capa dentro del
        // visor y la mano actúa de puntero (Quest Browser). Es feature
        // OPCIONAL: visores sin soporte entran igual, solo sin overlay.
        document.body.appendChild(VRButton.createButton(this.renderer, {
            optionalFeatures: ['dom-overlay'],
            domOverlay: { root: document.body },
        }));
      });
    }

        this.scene = new THREE.Scene();
        this.camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, .05, 400);
        this.camera.rotation.order = 'YXZ';
        // Rig VR: en sesión el HMD posee la pose local de la cámara;
        // la locomoción (pos + yaw del jugador) se escribe en el rig.
        this.camRig = new THREE.Group();
        this.camRig.add(this.camera);
        this.scene.add(this.camRig);
        this.clock = new THREE.Clock();
        this.audio = new Audio();
        this.sfx = this.audio.sfx;
        this.ajustes = { sens: 1, fov: 75, vol: .8, calidad: 'alta' };

        this.keys = {};
        this._phys = {};               // teclas reales del teclado
        this._virt = {};               // teclas virtuales (touch/gamepad)
        this.modoVirtual = null;       // 'touch' | 'gamepad' → lock virtual
        this._padPrev = [];            // botones previos del gamepad
        this.mouseDown = false; this.mouseDer = false;
        this.mouseDX = 0; this.mouseDY = 0;
        this.trauma = 0;
        // Escáner: carga autorrecargable + progreso de sincronía por registro
        this.carga = 1; this.recal = 0;
        this.scan = { bot: null, prog: 0 };
        this._tickScan = 0; this._ultFeed = -9;
        this.stats = { depurados: 0, tOn: 0, tTotal: 0, danioRecibido: 0 };
        this.boxes = [];
        this.bounds = { minX: -22, maxX: 22, minZ: -22, maxZ: 22 };
        this.ents = [];          // objetos con tick(dt)
        this.bots = [];
        this.activo = false;     // juego corriendo (no menú)
        this.pausa = false;
        this.t = 0;
        this.mapa = null;

        this.jugador = {
            pos: new THREE.Vector3(), vy: 0, yaw: 0, pitch: 0, grounded: true,
            hp: 100, hpMax: 100, vivo: true, ultDanio: -99, corriendo: false, moviendo: false,
            fovBase: 75, bob: 0, retro: 0, ultEscaneo: -99,
            vel: new THREE.Vector3(), agachado: false, alto: ALTO, ojo: EYE, coyote: 0, bufSalto: 0,
            ultSuelo: 0, aim: false,
        };
        this.particulas = new Particulas(this.scene);
        this.haz = new Haz(this.scene);
        this.vm = new Arma(this.renderer);
        this.vm.sfx = this.sfx;
        this._post();
        this._input();
        this._loopFn = null;
        this.cuerpos = [];       // ids de meshes del mapa para limpiar
    }

    /* ----- Postproceso (bloom) y calidad ----- */
    _post() {
        this.composer = new EffectComposer(this.renderer);
        this.composer.addPass(new RenderPass(this.scene, this.camera));
        this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), .55, .5, .82);
        this.composer.addPass(this.bloom);
        this.composer.addPass(new OutputPass());
    }
    aplicarAjustes(a) {
        Object.assign(this.ajustes, a);
        const q = +this.ajustes.calidad;               // .55 baja / .8 media / 1 alta
        this.renderer.setPixelRatio(Math.min(devicePixelRatio, q < .7 ? 1 : q < .95 ? 1.25 : 1.75));
        this.renderer.setSize(innerWidth, innerHeight);
        this.composer.setPixelRatio(this.renderer.getPixelRatio());
        this.composer.setSize(innerWidth, innerHeight);
        const sombras = this.ajustes.sombras !== false && q >= .7;
        if (this.renderer.shadowMap.enabled !== sombras) {
            this.renderer.shadowMap.enabled = sombras;
            this.scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.needsUpdate = true); });
        }
        this.jugador.fovBase = this.ajustes.fov;
        this.audio.setVol(this.ajustes.vol);
    }
    sacudir(n) { this.trauma = Math.min(1, this.trauma + n); }

    /* ----- Input ----- */
    _input() {
        addEventListener('keydown', e => {
            if (e.code === 'Tab' || (e.code === 'KeyF' && this.locked)) e.preventDefault();
            if (!e.repeat && this.activo && this.locked && this.jugador.vivo) {
                if (e.code === 'KeyR' && this.recalibrar()) this.emit('recarga');
                if (e.code === 'KeyF') this.vm.inspeccionar();
            }
            this._phys[e.code] = true;
            this._syncKey(e.code);
        });
        addEventListener('keyup', e => { this._phys[e.code] = false; this._syncKey(e.code); });
        addEventListener('contextmenu', e => { if (this.locked) e.preventDefault(); });
        addEventListener('mousedown', e => {
            if (document.pointerLockElement !== this.dom) return;
            if (e.button === 0) {
                this.mouseDown = true;
                if (this.activo && this.jugador.vivo) this.sfx.scan();
            }
            if (e.button === 2) this.mouseDer = true;
        });
        addEventListener('mouseup', e => { if (e.button === 0) this.mouseDown = false; if (e.button === 2) this.mouseDer = false; });
        addEventListener('mousemove', e => {
            if (document.pointerLockElement !== this.dom) return;
            const j = this.jugador;
            const s = .0021 * this.ajustes.sens * (this.vm.aim > .5 ? .62 : 1);
            j.yaw -= e.movementX * s;
            j.pitch = THREE.MathUtils.clamp(j.pitch - e.movementY * s, -1.45, 1.45);
            this.mouseDX += e.movementX; this.mouseDY += e.movementY;
        });
        document.addEventListener('pointerlockchange', () => {
            const lock = document.pointerLockElement === this.dom;
            this.emit('lock', lock);
            if (!lock) { this.mouseDown = false; this.mouseDer = false; this._soltarTeclas(); }
        });
        addEventListener('resize', () => {
            this.camera.aspect = innerWidth / innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(innerWidth, innerHeight);
            this.composer.setSize(innerWidth, innerHeight);
            this.vm.resize(innerWidth / innerHeight);
        });
        addEventListener('blur', () => { this._soltarTeclas(); this.mouseDown = false; this.mouseDer = false; });
        this._inputTouch();
        this._xrSession();
    }

    /* Sesión XR: modo 'xr' = lock virtual con prioridad sobre touch/
       gamepad plano; los inputSources se leen cada frame en _pollXR. */
    _xrSession() {
        this.renderer.xr.addEventListener('sessionstart', () => {
            this.modoVirtual = 'xr';
            if (this.activo) this.emit('lock', true);
            this.emit('xr', true);
        });
        this.renderer.xr.addEventListener('sessionend', () => {
            if (this.modoVirtual === 'xr') this.modoVirtual = null;
            this.emit('lock', false);
            this.emit('xr', false);
            this.camRig.position.set(0, 0, 0);
            this.camRig.rotation.set(0, 0, 0);
        });
    }

    /* Tecla efectiva = física || virtual. Emite solo en transición. */
    _syncKey(code) {
        const v = !!this._phys[code] || !!this._virt[code];
        if (this.keys[code] !== v) { this.keys[code] = v; this.emit('key', code, v); }
    }
    _soltarTeclas() {
        for (const k in this._phys) this._phys[k] = false;
        for (const k in this._virt) this._virt[k] = false;
        for (const k in this.keys) this.keys[k] = false;
    }
    /* Tecla virtual (touch/gamepad): replica las acciones del keydown
       físico (recarga, inspección) y sincroniza el estado combinado. */
    _teclaVirtual(code, abajo) {
        if (this._virt[code] === abajo) return;
        this._virt[code] = abajo;
        if (abajo && this.activo && this.locked && this.jugador.vivo) {
            if (code === 'KeyR' && this.recalibrar()) this.emit('recarga');
            if (code === 'KeyF') this.vm.inspeccionar();
        }
        this._syncKey(code);
    }

    lock() { try { this.dom.requestPointerLock?.()?.catch?.(() => {}); } catch (x) {} }
    unlock() { document.exitPointerLock?.(); }
    get locked() { return document.pointerLockElement === this.dom || !!this.modoVirtual; }

    /* ----- Input táctil: joystick izq (mover) + arrastre der (mirar)
       + botones de acción. Solo en móviles: un portátil con pantalla
       táctil (pointer:fine) NO debe mostrar los mandos. ----- */
    _inputTouch() {
        const esMovil = (navigator.maxTouchPoints > 0 || 'ontouchstart' in window)
            && matchMedia('(pointer: coarse)').matches;
        if (!esMovil) return;
        // Contenedor propio: los mandos solo existen con el juego activo.
        const ui = this.uiTouch = document.createElement('div');
        ui.id = 'atk-ui';
        ui.style.cssText = 'position:fixed;inset:0;z-index:6;pointer-events:none;display:none';
        document.body.appendChild(ui);
        const css = document.createElement('style');
        css.textContent = `
            .atk-zone { position:fixed; bottom:0; z-index:6; pointer-events:auto;
                touch-action:none; -webkit-user-select:none; user-select:none; }
            .atk-stick { position:absolute; width:6.4rem; height:6.4rem;
                border-radius:50%; border:2px solid rgba(255,255,255,.25);
                background:rgba(15,23,42,.25); display:none; }
            .atk-nob { position:absolute; width:2.6rem; height:2.6rem;
                border-radius:50%; background:rgba(255,255,255,.5);
                left:50%; top:50%; transform:translate(-50%,-50%); }
            .atk-btn { position:fixed; z-index:7; width:3.4rem; height:3.4rem;
                border-radius:50%; border:2px solid rgba(255,255,255,.3);
                background:rgba(15,23,42,.45); color:#e2e8f0; font:700 .62rem/1
                system-ui; pointer-events:auto; touch-action:none;
                -webkit-user-select:none; user-select:none; }
            .atk-btn.on { background:rgba(37,99,235,.65); border-color:#93c5fd; }`;
        document.head.appendChild(css);

        const zonaMove = document.createElement('div');
        zonaMove.className = 'atk-zone';
        zonaMove.style.cssText += ';left:0;width:45%;height:65%';
        const zonaLook = document.createElement('div');
        zonaLook.className = 'atk-zone';
        zonaLook.style.cssText += ';right:0;width:55%;height:65%';
        const stick = document.createElement('div');
        stick.className = 'atk-stick';
        const nob = document.createElement('div');
        nob.className = 'atk-nob';
        stick.appendChild(nob);
        ui.append(zonaMove, zonaLook, stick);

        const mkBtn = (label, bottom, right, code, tipo) => {
            const b = document.createElement('button');
            b.className = 'atk-btn';
            b.textContent = label;
            b.style.bottom = bottom; b.style.right = right;
            b.addEventListener('pointerdown', e => {
                e.preventDefault(); e.stopPropagation();
                b.setPointerCapture(e.pointerId);
                b.classList.add('on');
                this._activarTouch();
                if (tipo === 'fuego') { this.mouseDown = true; if (this.activo && this.jugador.vivo) this.sfx.scan(); }
                else if (tipo === 'aim') this.mouseDer = true;
                else this._teclaVirtual(code, true);
            });
            const up = e => {
                e.preventDefault();
                b.classList.remove('on');
                if (tipo === 'fuego') this.mouseDown = false;
                else if (tipo === 'aim') this.mouseDer = false;
                else this._teclaVirtual(code, false);
            };
            b.addEventListener('pointerup', up);
            b.addEventListener('pointercancel', up);
            ui.appendChild(b);
        };
        mkBtn('FUEGO', '5.5rem', '.8rem', null, 'fuego');
        mkBtn('AIM', '10rem', '.8rem', null, 'aim');
        mkBtn('SALTO', '5.5rem', '5rem', 'Space');
        mkBtn('RECARGA', '10rem', '5rem', 'KeyR');
        mkBtn('AGACHAR', '14.5rem', '5rem', 'KeyC');
        // Campaña en táctil: interactuar (E) y decisiones (1/2).
        mkBtn('E', '14.5rem', '.8rem', 'KeyE');
        mkBtn('1', '19rem', '.8rem', 'Digit1');
        mkBtn('2', '19rem', '5rem', 'Digit2');

        // Pausa: soltar el lock virtual equivale a Esc en escritorio.
        const bp = document.createElement('button');
        bp.className = 'atk-btn';
        bp.textContent = '❚❚';
        bp.style.top = '.8rem'; bp.style.right = '.8rem';
        bp.addEventListener('pointerdown', e => {
            e.preventDefault(); e.stopPropagation();
            this._soltarTeclas();
            this.mouseDown = false; this.mouseDer = false;
            this.modoVirtual = null;
            this.emit('lock', false);
        });
        ui.appendChild(bp);

        // Joystick izquierdo: origen dinámico donde cae el dedo
        let idMove = null, ox = 0, oy = 0;
        const DIR = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ShiftLeft'];
        zonaMove.addEventListener('pointerdown', e => {
            e.preventDefault();
            this._activarTouch();
            idMove = e.pointerId; ox = e.clientX; oy = e.clientY;
            zonaMove.setPointerCapture(idMove);
            stick.style.display = 'block';
            stick.style.left = (ox - 51) + 'px';
            stick.style.top = (oy - 51) + 'px';
        });
        zonaMove.addEventListener('pointermove', e => {
            if (e.pointerId !== idMove) return;
            const dx = e.clientX - ox, dy = e.clientY - oy;
            const mag = Math.min(1, Math.hypot(dx, dy) / 48);
            const nx = dx / 48, ny = dy / 48;
            nob.style.transform = `translate(calc(-50% + ${Math.max(-38, Math.min(38, dx))}px), calc(-50% + ${Math.max(-38, Math.min(38, dy))}px))`;
            this._teclaVirtual('KeyW', ny < -.28);
            this._teclaVirtual('KeyS', ny > .28);
            this._teclaVirtual('KeyA', nx < -.28);
            this._teclaVirtual('KeyD', nx > .28);
            this._teclaVirtual('ShiftLeft', mag > .92 && ny < -.4);  // sprint empujando al fondo
        });
        const sueltaMove = e => {
            if (e.pointerId !== idMove) return;
            idMove = null; stick.style.display = 'none';
            DIR.forEach(c => this._teclaVirtual(c, false));
        };
        zonaMove.addEventListener('pointerup', sueltaMove);
        zonaMove.addEventListener('pointercancel', sueltaMove);

        // Mirar: arrastre en la mitad derecha (multi-touch: puntero aparte)
        let idLook = null, lx = 0, ly = 0;
        zonaLook.addEventListener('pointerdown', e => {
            e.preventDefault();
            this._activarTouch();
            idLook = e.pointerId; lx = e.clientX; ly = e.clientY;
            zonaLook.setPointerCapture(idLook);
        });
        zonaLook.addEventListener('pointermove', e => {
            if (e.pointerId !== idLook) return;
            const j = this.jugador;
            const s = .0042 * this.ajustes.sens * (this.vm.aim > .5 ? .62 : 1);
            j.yaw -= (e.clientX - lx) * s;
            j.pitch = THREE.MathUtils.clamp(j.pitch - (e.clientY - ly) * s, -1.45, 1.45);
            lx = e.clientX; ly = e.clientY;
        });
        const sueltaLook = e => { if (e.pointerId === idLook) idLook = null; };
        zonaLook.addEventListener('pointerup', sueltaLook);
        zonaLook.addEventListener('pointercancel', sueltaLook);
    }

    _activarTouch() {
        if (this.modoVirtual === 'touch') return;
        this.modoVirtual = 'touch';
        if (this.activo) this.emit('lock', true);  // juega sin pointer lock
    }

    /* ----- Gamepad (mandos BT / gafas con mandos): sticks + botones.
       Poll cada frame dentro del loop principal. ----- */
    _pollGamepad(dt) {
        if (this.modoVirtual === 'xr') return;  // XR tiene prioridad
        const gp = navigator.getGamepads &&
            [...navigator.getGamepads()].find(g => g && g.connected);
        if (!gp) {
            if (this.modoVirtual === 'gamepad') {
                this.modoVirtual = null; this.emit('lock', false);
            }
            return;
        }
        const b = i => !!(gp.buttons[i] && gp.buttons[i].pressed);
        const dz = v => Math.abs(v) < .17 ? 0 : v;
        const mx = dz(gp.axes[0] || 0), my = dz(gp.axes[1] || 0);
        const hay = b(0) || b(6) || b(7) || mx || my;
        if (hay && this.modoVirtual !== 'touch' && this.activo) {
            if (this.modoVirtual !== 'gamepad') {
                this.modoVirtual = 'gamepad';
                this.emit('lock', true);  // el mando juega sin pointer lock
            }
        }
        if (this.modoVirtual !== 'gamepad') return;
        const j = this.jugador;
        // Stick derecho → mirar
        const s = 2.4 * this.ajustes.sens * (this.vm.aim > .5 ? .62 : 1);
        j.yaw -= dz(gp.axes[2] || 0) * s * dt;
        j.pitch = THREE.MathUtils.clamp(
            j.pitch + dz(gp.axes[3] || 0) * s * dt, -1.45, 1.45);
        // Stick izquierdo → mover
        this._teclaVirtual('KeyW', my < -.3);
        this._teclaVirtual('KeyS', my > .3);
        this._teclaVirtual('KeyA', mx < -.3);
        this._teclaVirtual('KeyD', mx > .3);
        this._teclaVirtual('ShiftLeft', b(10) || (my < -.85 && Math.hypot(mx, my) > .9));
        // Botones estándar del mapping
        this._teclaVirtual('Space', b(0));           // A: saltar
        this._teclaVirtual('KeyC', b(1));            // B: agacharse
        this._teclaVirtual('KeyR', b(2));            // X: recargar
        this._teclaVirtual('KeyF', b(3));            // Y: inspeccionar
        const aim = b(6), fuego = b(7);              // LT / RT
        if (aim !== this.mouseDer) this.mouseDer = aim;
        if (fuego !== this.mouseDown) {
            this.mouseDown = fuego;
            if (fuego && this.activo && j.vivo) this.sfx.scan();
        }
    }

    /* Pulso háptico si el mando lo soporta — silencioso si no. */
    _hapticPulso(src, intensidad, ms) {
        const actuador = src?.gamepad?.hapticActuators?.[0];
        if (!actuador?.pulse) return;
        try { actuador.pulse(intensidad, ms); } catch (x) { /* sin hápticos */ }
    }

    /* Mandos XR (Quest/Pico): stick izq mueve, stick der snap-turn,
       gatillo escáner, squeeze aim, A/B salto/agacharse, X recarga. */
    _pollXR(dt) {
        const session = this.renderer.xr.getSession?.();
        if (!session || !this.renderer.xr.isPresenting) {
            this._xrStrafe = 0; this._xrForward = 0;
            return;
        }
        const dz = v => Math.abs(v) < .17 ? 0 : v;
        // deadzone + reescalado: respuesta 0→1 continua tras el umbral —
        // la deflexión del stick se traduce en velocidad proporcional
        const dzr = v => {
            const a = Math.abs(v);
            if (a < .17) return 0;
            return Math.sign(v) * Math.min(1, (a - .17) / (1 - .17));
        };
        for (const src of session.inputSources) {
            const gp = src.gamepad;
            if (!gp) continue;
            const ax = i => gp.axes[i] || 0;
            const bx = i => !!(gp.buttons[i] && gp.buttons[i].pressed);
            // Thumbstick estándar XR en axes[2],[3] (fallback [0],[1])
            const sx = dz(ax(2) || ax(0)), sy = dz(ax(3) || ax(1));
            if (src.handedness === 'left') {
                // Locomoción analógica real: el mando XR no se degrada a
                // teclas todo-o-nada (ese era el movimiento a saltos) —
                // la física escala la velocidad con la deflexión del stick
                this._xrStrafe = dzr(sx);
                this._xrForward = dzr(-sy);
                this._teclaVirtual('ShiftLeft', bx(3));
                this._teclaVirtual('KeyR', bx(4));        // X: recargar
                this._teclaVirtual('Digit1', bx(5));      // Y: decisión 1 de campaña
                this._teclaVirtual('Digit2', bx(1));      // grip izq: decisión 2
            } else if (src.handedness === 'right') {
                this._srcDer = src;   // referencia para pulsos fuera de este loop
                // Snap turn 30° con borde (confort, sin giro continuo)
                if (Math.abs(sx) > .6 && this._snapListo !== false) {
                    this.jugador.yaw -= Math.sign(sx) * (Math.PI / 6);
                    this._snapListo = false;
                } else if (Math.abs(sx) < .45) this._snapListo = true;
                const fuego = bx(0), aim = bx(1);
                if (fuego !== this.mouseDown) {
                    this.mouseDown = fuego;
                    if (fuego && this.activo && this.jugador.vivo) {
                        this.sfx.scan();
                        // confirmación física del disparo: golpe seco y corto
                        this._hapticPulso(src, 0.7, 90);
                    }
                }
                // rumor continuo del haz mientras el escáner está activo
                if (fuego && this.activo && this.jugador.vivo) {
                    this._hapticT = (this._hapticT ?? 0) - dt;
                    if (this._hapticT <= 0) {
                        this._hapticPulso(src, 0.22, 55);
                        this._hapticT = 0.16;
                    }
                }
                if (aim !== this.mouseDer) this.mouseDer = aim;
                this._teclaVirtual('Space', bx(4));       // A: saltar
                this._teclaVirtual('KeyC', bx(5));        // B: agacharse
                this._teclaVirtual('KeyE', bx(3));        // click stick der: interactuar
            }
        }
    }

    /* ----- Mapa: colisiones y limpieza ----- */
    limpiar() {
        for (const o of this.cuerpos) {
            this.scene.remove(o);
            o.traverse?.(c => {
                if (c.geometry && !c.userData.keepGeo) c.geometry.dispose();
                if (c.material && !c.userData.keepMat) {
                    (Array.isArray(c.material) ? c.material : [c.material]).forEach(m => {
                        if (m.map) m.map.dispose(); m.dispose(); });
                }
            });
        }
        // Bots: se añadieron con scene.add (el GLB comparte geometría
        // entre clones — NO disponer); retirarlos de la escena.
        for (const b of this.bots) this.scene.remove(b.group);
        this.cuerpos = []; this.boxes = []; this.ents = []; this.bots = [];
        // Listeners de misión (pickup/antena/depurado) se re-registran en cada
        // intento — hay que limpiarlos o se acumulan y duplican conteos.
        // main.js re-registra su handler de 'depurado' en iniciarMision().
        this.off('pickup'); this.off('antena'); this.off('depurado'); this.off('escaneo_valido');
        this.scene.fog = null;
        this.mapa = null;
        this.haz.ocultar();
        this.scan = { bot: null, prog: 0 };
        this.carga = 1; this.recal = 0;
    }
    add(obj) { this.scene.add(obj); this.cuerpos.push(obj); return obj; }
    /* Caja sólida: mesh opcional + AABB de colisión */
    solido(cx, cy, cz, sx, sy, sz, mat = null, opts = {}) {
        const min = new THREE.Vector3(cx - sx / 2, cy - sy / 2, cz - sz / 2);
        const max = new THREE.Vector3(cx + sx / 2, cy + sy / 2, cz + sz / 2);
        const box = { min, max, tag: opts.tag || null };
        this.boxes.push(box);
        if (mat) {
            const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
            m.position.set(cx, cy, cz);
            m.castShadow = opts.shadow !== false; m.receiveShadow = true;
            if (mat.userData?.shared) m.userData.keepMat = true;
            this.add(m); box.mesh = m;
            if (opts.edges) {
                const e = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry),
                    new THREE.LineBasicMaterial({ color: opts.edges, transparent: true, opacity: .35 }));
                e.position.copy(m.position); this.add(e);
            }
        }
        return box;
    }
    colisionCaja(min, max) { const b = { min, max }; this.boxes.push(b); return b; }

    /* Punto (x,z) dentro de algún collider (+margen), en rango vertical */
    enSolido(x, z, pad = .3, y0 = 0, y1 = 1.8) {
        for (const b of this.boxes) {
            if (x > b.min.x - pad && x < b.max.x + pad &&
                z > b.min.z - pad && z < b.max.z + pad &&
                b.max.y > y0 && b.min.y < y1) return true;
        }
        return false;
    }

    /* ----- Física ----- */
    colisionar(p, radius = RADIUS, alto = ALTO) {
        // Dos pasadas: empujar fuera de una caja puede meter en otra.
        for (let pass = 0; pass < 2; pass++)
        for (const b of this.boxes) {
            if (p.x + radius > b.min.x && p.x - radius < b.max.x &&
                p.z + radius > b.min.z && p.z - radius < b.max.z &&
                p.y < b.max.y - .01 && p.y + alto > b.min.y) {
                const dx1 = (b.max.x + radius) - p.x, dx2 = p.x - (b.min.x - radius);
                const dz1 = (b.max.z + radius) - p.z, dz2 = p.z - (b.min.z - radius);
                const m = Math.min(dx1, dx2, dz1, dz2);
                if (m === dx1) p.x = b.max.x + radius;
                else if (m === dx2) p.x = b.min.x - radius;
                else if (m === dz1) p.z = b.max.z + radius;
                else p.z = b.min.z - radius;
            }
        }
        const B = this.bounds;
        p.x = THREE.MathUtils.clamp(p.x, B.minX + .6, B.maxX - .6);
        p.z = THREE.MathUtils.clamp(p.z, B.minZ + .6, B.maxZ - .6);
    }
    alturaSuelo(x, z, pies, radius = RADIUS * .7, step = STEP) {
        let g = 0;
        for (const b of this.boxes) {
            if (x + radius > b.min.x && x - radius < b.max.x &&
                z + radius > b.min.z && z - radius < b.max.z &&
                b.max.y <= pies + step) g = Math.max(g, b.max.y);
        }
        return g;
    }
    rayMuros(o, d, tMax = Infinity) {
        let t = tMax, hit = null;
        for (const b of this.boxes) {
            const tb = rayAABB(o, d, b.min, b.max);
            if (tb !== null && tb < t) { t = tb; hit = b; }
        }
        return { t, box: hit };
    }
    los(a, b) {
        const d = _v.subVectors(b, a), dist = d.length();
        if (dist < 1e-6) return true;
        d.divideScalar(dist);
        return this.rayMuros(a, d, dist).t >= dist;
    }
    /* Rayo contra cápsula vertical (pies p, radio r, alto h) */
    rayCapsula(o, d, pies, r = .5, h = ALTO) {
        const a = pies.clone().setY(pies.y + .25), b = pies.clone().setY(pies.y + h);
        const { t, d2 } = raySegment(o, d, a, b);
        return (d2 < r * r && t > 0) ? t : null;
    }

    /* ----- Jugador ----- */
    spawn(pos, yaw = 0) {
        const j = this.jugador;
        j.pos.set(pos[0], pos[1], pos[2]); j.vy = 0; j.yaw = yaw; j.pitch = 0; j.vel.set(0, 0, 0);
        j.hp = j.hpMax; j.vivo = true; j.grounded = true; j.ultDanio = -99;
        j.agachado = false; j.alto = ALTO; j.ojo = EYE; j.ultEscaneo = -99;
        this.trauma = 0;
        this.carga = 1; this.recal = 0;
        this.scan = { bot: null, prog: 0 };
        this.camera.fov = j.fovBase; this.vm.sacar();
    }
    daniar(n, desde = null) {
        const j = this.jugador;
        if (!j.vivo) return;
        j.hp = Math.max(0, j.hp - n);
        j.ultDanio = this.t;
        this.stats.danioRecibido += n;
        this.sacudir(.2 + n * .012);
        this.emit('danio', n, desde, j.hp);
        if (j.hp <= 0) { j.vivo = false; this.emit('muerte'); }
    }
    /* Degradación continua por AURA DE RUIDO: sin sacudida ni golpe de
     * cámara — la señal se va apagando. La regen de `daniar` se pausa
     * igual (ultDanio). El aviso al HUD se estrangula a ~2/s. */
    contaminar(n, desde = null) {
        const j = this.jugador;
        if (!j.vivo) return;
        j.hp = Math.max(0, j.hp - n);
        j.ultDanio = this.t;
        this.stats.danioRecibido += n;
        this.emit('hp', j.hp);
        if (this.t - this._ultFeed > .5) {
            this._ultFeed = this.t;
            this.emit('danio', n, desde, j.hp);
        }
        if (j.hp <= 0) { j.vivo = false; this.emit('muerte'); }
    }
    _techo(j) {
        for (const b of this.boxes) {
            if (j.pos.x + RADIUS > b.min.x && j.pos.x - RADIUS < b.max.x &&
                j.pos.z + RADIUS > b.min.z && j.pos.z - RADIUS < b.max.z &&
                b.min.y > j.pos.y + .1 && b.min.y < j.pos.y + ALTO) return true;
        }
        return false;
    }
    _jugador(dt) {
        const j = this.jugador, k = this.keys, vm = this.vm, lerp = THREE.MathUtils.lerp;
        // Agacharse (C / Ctrl izq.); no se levanta bajo un techo
        if (j.vivo && (k.KeyC || k.ControlLeft)) j.agachado = true;
        else if (j.agachado && !this._techo(j)) j.agachado = false;
        j.alto = j.agachado ? ALTO_C : ALTO;
        j.ojo = lerp(j.ojo, j.agachado ? EYE_C : EYE, Math.min(1, dt * 12));
        j.aim = j.vivo && this.mouseDer && !vm.recargando;

        const f = _v.set(-Math.sin(j.yaw), 0, -Math.cos(j.yaw));
        const r = _v2.set(-f.z, 0, f.x);
        const mv = _v3.set(0, 0, 0);
        if (j.vivo) {
            if (k.KeyW) mv.add(f); if (k.KeyS) mv.sub(f);
            if (k.KeyD) mv.add(r); if (k.KeyA) mv.sub(r);
            // entrada analógica XR: magnitud proporcional a la deflexión
            if (this._xrForward || this._xrStrafe) {
                mv.addScaledVector(f, this._xrForward || 0);
                mv.addScaledVector(r, this._xrStrafe || 0);
            }
        }
        const magInput = Math.min(mv.length(), 1);
        const hayInput = magInput > 0;
        if (hayInput) mv.normalize();
        const corriendo = j.vivo && (k.ShiftLeft || k.ShiftRight) && (k.KeyW || (this._xrForward || 0) > .5) && !k.KeyS && !j.agachado &&
            !j.aim && !this.mouseDown && this.t - j.ultEscaneo > .25;
        const vmax = j.agachado ? CROUCH : j.aim ? ADS : corriendo ? SPRINT : WALK;
        // Aceleración + fricción en suelo; control aéreo reducido
        const vh = j.vel;
        if (j.grounded) {
            const sp = vh.length();
            if (sp > 0) vh.multiplyScalar(Math.max(0, sp - sp * FRICCION * dt) / sp);
        }
        if (hayInput) {
            const add = Math.min((j.grounded ? ACC_SUELO : ACC_AIRE) * dt, vmax * magInput - vh.dot(mv));
            if (add > 0) vh.addScaledVector(mv, add);
        }
        const latVel = vh.x * r.x + vh.z * r.z;
        j.pos.x += vh.x * dt; j.pos.z += vh.z * dt;
        const velH = Math.hypot(vh.x, vh.z);
        j.moviendo = velH > .6 && j.grounded;
        j.corriendo = corriendo && velH > WALK * .9;

        // Salto con coyote time y buffer de entrada
        if (k.Space && !j._sp && j.vivo) j.bufSalto = BUFFER_SALTO;
        j._sp = !!k.Space;
        j.bufSalto -= dt;
        j.coyote = j.grounded ? COYOTE : j.coyote - dt;
        if (j.bufSalto > 0 && j.coyote > 0 && j.vy <= .1) {
            j.vy = JUMP_V * (j.agachado ? .85 : 1); j.grounded = false; j.coyote = 0; j.bufSalto = 0;
            this.sfx.jump(); vm.impulsoAterrizaje(-.25);
        }
        const enAire = !j.grounded;
        j.vy += GRAV * dt;
        j.pos.y += j.vy * dt;
        const gy = this.alturaSuelo(j.pos.x, j.pos.z, j.pos.y);
        if (j.pos.y <= gy) {
            if (enAire && j.vy < -4) {
                const fz = Math.min(1, -j.vy / 18);
                this.sfx.land(); j.bobImpacto = fz * .16; vm.impulsoAterrizaje(fz); this.sacudir(fz * .12);
            }
            j.pos.y = gy; j.vy = 0; j.grounded = true;
        } else if (j.pos.y > gy + .02) j.grounded = false;
        const px = j.pos.x, pz = j.pos.z;
        this.colisionar(j.pos, RADIUS, j.alto);
        // Deslizar sobre muros: anular la componente que empuja contra ellos
        if (Math.abs(j.pos.x - px) > 1e-4 && Math.sign(j.pos.x - px) !== Math.sign(vh.x)) vh.x = 0;
        if (Math.abs(j.pos.z - pz) > 1e-4 && Math.sign(j.pos.z - pz) !== Math.sign(vh.z)) vh.z = 0;
        if (j.pos.y < -5) { this.emit('caida'); }

        // Pasos
        j.stepT = (j.stepT ?? 0) - dt;
        if (j.moviendo && j.stepT <= 0) {
            this.sfx.step(); j.stepT = j.corriendo ? .27 : j.agachado ? .55 : .4;
            this.particulas.emit(_v.copy(j.pos).setY(j.pos.y + .05), 0x8fb8d8, 2, .8, .3, .4, 1);
        }
        // Regeneración tras 4 s sin daño + latido con vida baja
        if (j.vivo && j.hp < j.hpMax && this.t - j.ultDanio > 4) {
            j.hp = Math.min(j.hpMax, j.hp + 22 * dt);
            this.emit('hp', j.hp);
        }
        j._beat = (j._beat ?? 0) - dt;
        if (j.vivo && j.hp < 30 && j._beat <= 0) { this.sfx.beat(); j._beat = .85; }

        // Cámara: bob, sacudida (solo aterrizajes/caídas) y FOV. Sin
        // retroceso de disparo ni patada: el escáner no patea.
        const bobVel = j.moviendo ? (j.corriendo ? 13 : j.agachado ? 6.5 : 9.5) * Math.min(1, velH / WALK + .3) : 0;
        j.bob += dt * bobVel;
        const amp = j.moviendo ? (j.corriendo ? .05 : j.agachado ? .018 : .03) * (j.aim ? .35 : 1) : 0;
        j.bobAmp = lerp(j.bobAmp ?? 0, amp, Math.min(1, dt * 8));
        j.bobImpacto = Math.max(0, (j.bobImpacto ?? 0) - dt * 1.2);
        const by = Math.abs(Math.sin(j.bob)) * j.bobAmp - j.bobImpacto;
        const bx = Math.sin(j.bob * .5) * j.bobAmp * .6;
        this.trauma = Math.max(0, this.trauma - dt * 1.6);
        const sh = this.trauma * this.trauma, tt = this.t * 26;
        if (this.renderer.xr.isPresenting) {
            // VR: el rig lleva la pos de pies + yaw de locomoción; el
            // HMD es dueño de la pose local (altura real, pitch, roll).
            this.camRig.position.set(j.pos.x, j.pos.y, j.pos.z);
            this.camRig.rotation.set(0, j.yaw, 0);
        } else {
            this.camera.position.set(j.pos.x + bx * Math.cos(j.yaw), j.pos.y + j.ojo + by, j.pos.z - bx * Math.sin(j.yaw));
            this.camera.rotation.y = j.yaw + sh * .035 * Math.sin(tt * 1.1 + 4);
            this.camera.rotation.x = j.pitch + sh * .035 * Math.sin(tt * 1.3 + 1);
            this.camera.rotation.z = lerp(this.camera.rotation.z, -latVel / WALK * .014, Math.min(1, dt * 6))
                + sh * .04 * Math.sin(tt * .9 + 2);
            const fovObj = j.fovBase + (j.corriendo ? 7 : 0) - vm.aim * 19;
            this.camera.fov = lerp(this.camera.fov, fovObj, Math.min(1, dt * 10));
            this.camera.updateProjectionMatrix();
            this.camera.updateMatrixWorld();
        }

        vm.tick(dt, { aim: j.aim, sprint: j.corriendo, amp: j.bobAmp * 1.2, ph: j.bob,
            swayX: this.mouseDX, swayY: this.mouseDY, aire: !j.grounded, agachado: j.agachado, vivo: j.vivo });
        this.mouseDX *= .5; this.mouseDY *= .5;
    }

    _bocaMundo() {
        const a = this.vm.aim;
        return new THREE.Vector3(THREE.MathUtils.lerp(.17, 0, a), THREE.MathUtils.lerp(-.14, -.07, a), -.85)
            .applyMatrix4(this.camera.matrixWorld);
    }

    /* ----- Escáner DT-7 -----
     * Mantener clic: proyecta el rayo de sincronía. El primer registro
     * alcanzado con línea de vista acumula progreso; al completarlo se
     * NORMALIZA (evento 'depurado'). Escanear un registro válido emite
     * 'escaneo_valido' (error de normalización, no "baja"). */
    escanear(dt) {
        const j = this.jugador, vm = this.vm;
        this.stats.tTotal += dt;
        if (this.recal > 0 || !vm.puedeEscanear()) { this._decaimientoScan(dt); return; }
        this.carga = Math.max(0, this.carga - dt * .22);   // ~4.5 s de rayo continuo
        if (this.carga <= 0) { this.sfx.dry(); this._decaimientoScan(dt); return; }
        j.ultEscaneo = this.t;
        const o = this.camera.getWorldPosition(new THREE.Vector3());
        const d = this.camera.getWorldDirection(new THREE.Vector3());
        const { t: tw } = this.rayMuros(o, d);
        let obj = null, tObj = Math.min(tw, ALCANCE_ESCANER);
        for (const b of this.bots) {
            if (!b.vivo) continue;
            const imp = b.apuntado(o, d);
            if (imp && imp.t < tObj) { tObj = imp.t; obj = b; }
        }
        if (!obj) {
            // Rayo libre: el haz se ve al barrer, tenue y sin fijación.
            const fin = o.clone().addScaledVector(d, tObj);
            this.haz.mostrar(this._bocaMundo(), fin, 0x4d92b8, .45);
            this.audio.scanHum(true, 0);
            this.vm.escaneoFX(false, 0);
            this.scan.prog = Math.max(0, this.scan.prog - dt * 1.6);
            if (this.scan.bot) {
                this.scan.bot.scan = Math.max(0, (this.scan.bot.scan || 0) - dt * this.scan.bot.scanTime * 1.6);
                if (this.scan.bot.scan <= 0) this.scan.bot = null;
            }
            return;
        }
        this.stats.tOn += dt;
        if (this.scan.bot !== obj) this.sfx.lock();   // pip al fijar el registro
        this.scan.bot = obj;
        obj.scan = Math.min(obj.scanTime, (obj.scan || 0) + dt * (j.aim ? 1.5 : 1));
        this.scan.prog = obj.scan / obj.scanTime;
        // Haz + partículas de sincronía en el punto de contacto
        const fin = obj.posPecho(new THREE.Vector3());
        this.haz.mostrar(this._bocaMundo(), fin, obj.cfg.inofensivo ? 0x46d98b : 0x7cd8ff);
        this.haz.prog = this.scan.prog;
        this.audio.scanHum(true, this.scan.prog);
        vm.escaneoFX(true, this.scan.prog);
        this._tickScan -= dt;
        if (this._tickScan <= 0) {
            this._tickScan = .12;
            this.sfx.scanTick();
            this.particulas.emit(fin, obj.cfg.inofensivo ? 0x46d98b : 0x7cd8ff, 3, 1.4, .3, .8);
        }
        if (obj.scan >= obj.scanTime) {
            if (obj.cfg.inofensivo) obj.escaneadoValido();
            else obj.normalizar();
            // Estallido de normalización: estela de partículas y sacudida breve.
            this.particulas.emit(fin, obj.cfg.inofensivo ? 0x46d98b : 0xbfefff, 30, 5, .7, 1.8, 1.6);
            this.sacudir(.07);
            // estallido háptico: la normalización se siente en la mano
            this._hapticPulso(this._srcDer, 1.0, 170);
            this.scan.bot = null; this.scan.prog = 0;
            this.haz.ocultar(); vm.escaneoFX(false, 0);
            this.audio.scanHum(false);
        }
    }
    _decaimientoScan(dt) {
        this.haz.ocultar();
        this.audio.scanHum(false);
        this.vm.escaneoFX(false, 0);
        this.scan.prog = Math.max(0, this.scan.prog - dt * 1.6);
        if (this.scan.bot) {
            this.scan.bot.scan = Math.max(0, (this.scan.bot.scan || 0) - dt * this.scan.bot.scanTime * 1.6);
            if (this.scan.bot.scan <= 0) this.scan.bot = null;
        }
    }
    _soltarEscaner(dt) {
        this.carga = Math.min(1, this.carga + dt * .34);   // autorrecarga ~3 s
        this._decaimientoScan(dt);
    }
    recalibrar() {
        if (this.recal > 0 || !this.vm.recalibrar()) return false;
        this.recal = 1.1;
        this.haz.ocultar();
        return true;
    }

    /* ----- Loop ----- */
    iniciar(fn) {
        this._loopFn = fn;
        if (this._raf) return;
        const loop = () => {
            this._raf = true;   // marca de loop vivo (setAnimationLoop)
            const dt = Math.min(this.clock.getDelta(), .05);
            if (dt > 0) this.fps = this.fps ? this.fps * .92 + (1 / dt) * .08 : 1 / dt;
            if (this.activo && !this.pausa) {
                this.t += dt;
                this._pollGamepad(dt);
                this._pollXR(dt);
                this._jugador(dt);
                if (this.recal > 0) {
                    this.recal -= dt;
                    if (this.recal <= 0) { this.carga = 1; this.sfx.recalOk(); }
                }
                if (this.mouseDown) this.escanear(dt); else this._soltarEscaner(dt);
                this.vm.carga = this.carga;
                for (const e of this.ents) e.tick?.(dt, this.t);
                for (const b of this.bots) b.tick(dt, this.t);
                this.mapa?.tick?.(dt, this.t);
                this._loopFn?.(dt, this.t);
            }
            this.particulas.tick(dt);
            this.haz.tick(dt);
            this.render();
        };
        // setAnimationLoop (no rAF): requerido por WebXR para que el
        // reloj siga al del visor durante la sesión.
        this._raf = true;
        this.renderer.setAnimationLoop(loop);
    }
    render() {
        const r = this.renderer;
        // Mandos táctiles: solo con la partida en pantalla.
        if (this.uiTouch) this.uiTouch.style.display = this.activo ? '' : 'none';
        // En VR el composer (bloom) es mono: render directo estéreo.
        // El arma overlay del viewmodel se omite — quedaría en la cara.
        if (r.xr.isPresenting || +this.ajustes.calidad < .7)
            r.render(this.scene, this.camera);
        else this.composer.render();
        if (this.activo && !r.xr.isPresenting) {
            r.autoClear = false; r.clearDepth();
            r.render(this.vm.scene, this.vm.cam);
            r.autoClear = true;
        }
    }
}

/* Utilidades de materiales compartidos (no se disponen al limpiar) */
export function matShared(mat) { mat.userData.shared = true; return mat; }
export const lambert = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });
export const standard = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, ...extra });
export const basic = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, ...extra });

/* Texto en sprite (etiquetas 3D) */
export function sprite(texto, color = '#eaf2f8', tam = 30, fondo = null) {
    const cv = document.createElement('canvas');
    const g0 = cv.getContext('2d'); g0.font = `bold ${tam}px Segoe UI, system-ui, sans-serif`;
    const w = Math.max(64, Math.ceil(g0.measureText(texto).width) + 28);
    cv.width = w; cv.height = tam + 26;
    const g = cv.getContext('2d');
    if (fondo) { g.fillStyle = fondo; g.beginPath(); g.roundRect(0, 0, w, cv.height, 10); g.fill(); }
    g.font = `bold ${tam}px Segoe UI, system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.8)';
    g.strokeText(texto, w / 2, cv.height / 2);
    g.fillStyle = color; g.fillText(texto, w / 2, cv.height / 2);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv),
        transparent: true, depthWrite: false }));
    sp.scale.set(w / cv.height * .6, .6, 1);
    return sp;
}
