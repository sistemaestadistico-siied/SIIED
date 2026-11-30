/* Escáner DT-7 — dispositivo de mano en primera persona (viewmodel).
 * NO es un arma: es un lector de campo con pantalla de sincronía y celda
 * de carga. Escena y cámara propias: se dibuja encima del mundo tras
 * limpiar el depth buffer, así nunca atraviesa paredes.
 * Animaciones por resortes: desenfundar, escaneo (sin retroceso),
 * recalibrado (purga de la celda), inspección, sprint y enfoque. */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const LOGO_SIIED = (window.DD_STATIC || '/static/') + 'indicadores/images/unnamed.png';
const lerp = THREE.MathUtils.lerp, clamp = THREE.MathUtils.clamp;
const easeOutBack = x => 1 + 2.4 * Math.pow(x - 1, 3) + 1.4 * Math.pow(x - 1, 2);
const smooth = x => x * x * (3 - 2 * x);
const fase = (t, a, b) => clamp((t - a) / (b - a), 0, 1);

/* Resorte amortiguado 3D (semi-implícito, 2 subpasos) */
class Resorte {
    constructor(k = 170, d = 16) { this.k = k; this.d = d; this.x = new THREE.Vector3(); this.v = new THREE.Vector3(); }
    tick(dt, obj) {
        const h = dt / 2;
        for (let i = 0; i < 2; i++) {
            this.v.x += ((obj.x - this.x.x) * this.k - this.v.x * this.d) * h;
            this.v.y += ((obj.y - this.x.y) * this.k - this.v.y * this.d) * h;
            this.v.z += ((obj.z - this.x.z) * this.k - this.v.z * this.d) * h;
            this.x.addScaledVector(this.v, h);
        }
    }
    impulso(x, y, z) { this.v.x += x; this.v.y += y; this.v.z += z; }
}

function caja(w, h, l, mat, x, y, f) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat); m.position.set(x, y, -f); return m;
}
/* Segmento cilíndrico entre a y b (brazos) */
function segmento(a, b, r0, r1, mat) {
    const d = new THREE.Vector3().subVectors(b, a), l = d.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, l, 12), mat);
    m.position.copy(a).addScaledVector(d, .5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
}

export class Arma {
    constructor(renderer) {
        this.scene = new THREE.Scene();
        this.cam = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, .01, 10);
        this.scene.add(this.cam);
        const pm = new THREE.PMREMGenerator(renderer);
        this.scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture;
        pm.dispose();
        this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x1a2430, .9); this.scene.add(this.hemi);
        this.key = new THREE.DirectionalLight(0xffffff, 1.6); this.key.position.set(1, 2, 1); this.scene.add(this.key);
        const rim = new THREE.DirectionalLight(0x7cd8ff, .8); rim.position.set(-2, .5, -1); this.scene.add(rim);

        this.carga = 1;                    // la escribe el motor cada frame
        this.estado = 'draw'; this.tEst = 0;
        this.aim = 0; this.sprint = 0;
        this._scanOn = false; this._scanProg = 0;
        this.pos = new Resorte(190, 17); this.rot = new Resorte(160, 14);
        this.sfx = null;
        this._modelo();
        this._pantalla();
    }

    _modelo() {
        const M = (c, r, m, ex = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...ex });
        const metal = M(0x1d2c3c, .32, .85), poli = M(0x1a1f26, .78, .05), acento = M(0x2B7D59, .45, .4);
        const emis = M(0x7cd8ff, .4, 0, { emissive: 0x7cd8ff, emissiveIntensity: 1.4 });
        this.matEmis = emis;
        const guante = M(0x20262e, .85, 0), nudillo = M(0x2B7D59, .6, .1);
        const manga = M(0x13314a, .9, 0), puno = M(0x0f2234, .9, 0);

        const R = this.raiz = new THREE.Group();   // posición (resortes)
        const W = this.arma = new THREE.Group();   // modelo del escáner
        R.add(W); this.cam.add(R);

        // Cuerpo del lector: un bloque robusto con bisel visual por capas
        W.add(caja(.10, .055, .30, metal, 0, 0, .15));
        W.add(caja(.104, .012, .24, poli, 0, -.032, .14));            // base
        W.add(caja(.085, .008, .30, acento, 0, .028, .15));           // tapa SIIED
        // Visor de la pantalla (la pantalla se crea en _pantalla)
        W.add(caja(.095, .006, .085, poli, 0, .030, .06));
        // Ventilas laterales de carga
        for (let i = 0; i < 4; i++) W.add(caja(.004, .012, .02, emis, -.051, .005, .10 + i * .04));
        // Anillo emisor al frente: de aquí sale el rayo de sincronía
        const aroEm = new THREE.Mesh(new THREE.TorusGeometry(.030, .006, 10, 28), emis);
        aroEm.position.z = -.312; W.add(aroEm);
        this.aroEmisor = aroEm;
        const nucleo = new THREE.Mesh(new THREE.CircleGeometry(.024, 24),
            new THREE.MeshBasicMaterial({ color: 0x7cd8ff, transparent: true, opacity: .85 }));
        nucleo.position.z = -.314; W.add(nucleo);
        this.nucleoEmisor = nucleo;
        const capEm = new THREE.Mesh(new THREE.CylinderGeometry(.034, .034, .018, 24), metal);
        capEm.rotation.x = Math.PI / 2; capEm.position.z = -.303; W.add(capEm);
        this.boca = new THREE.Object3D(); this.boca.position.z = -.33; W.add(this.boca);
        // Empuñadura y celda de carga extraíble
        const grip = caja(.045, .075, .05, poli, 0, -.062, .06); grip.rotation.x = .22; W.add(grip);
        this.celda = caja(.02, .045, .06, acento, -.056, -.01, .10); W.add(this.celda);
        this.celdaBaseX = this.celda.position.x;
        // Logo SIIED y placa DT-7 en el costado visible
        const tl = new THREE.TextureLoader();
        tl.load(LOGO_SIIED, t => {
            t.colorSpace = THREE.SRGBColorSpace;
            const p = new THREE.Mesh(new THREE.PlaneGeometry(.045, .052), new THREE.MeshStandardMaterial({
                map: t, transparent: true, roughness: .5, metalness: .2,
                emissive: 0xffffff, emissiveMap: t, emissiveIntensity: .25 }));
            p.position.set(-.052, .006, -.20); p.rotation.y = -Math.PI / 2; W.add(p);
        });
        const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
        const g = cv.getContext('2d'); g.fillStyle = '#7cd8ff'; g.font = 'bold 34px Orbitron, sans-serif';
        g.textBaseline = 'middle'; g.fillText('DT-7 · SCAN', 8, 34);
        const tt = new THREE.CanvasTexture(cv); tt.colorSpace = THREE.SRGBColorSpace;
        const placa = new THREE.Mesh(new THREE.PlaneGeometry(.10, .025),
            new THREE.MeshBasicMaterial({ map: tt, transparent: true }));
        placa.position.set(-.053, -.012, -.26); placa.rotation.y = -Math.PI / 2; W.add(placa);

        // Mano derecha: sujeta la empuñadura
        const V = (x, y, f) => new THREE.Vector3(x, y, -f);
        this.manoD = new THREE.Group();
        const palmaD = new THREE.Mesh(new THREE.CapsuleGeometry(.028, .05, 4, 10), guante);
        palmaD.position.copy(V(.012, -.07, -.05)); palmaD.rotation.x = .4; this.manoD.add(palmaD);
        for (let i = 0; i < 3; i++) this.manoD.add(caja(.045, .012, .014, nudillo, .012, -.052 - i * .018, -.04));
        this.manoD.add(segmento(V(.02, -.09, -.04), V(.12, -.30, -.28), .026, .036, guante));
        this.manoD.add(segmento(V(.11, -.28, -.26), V(.21, -.42, -.52), .045, .052, manga));
        this.manoD.add(segmento(V(.095, -.25, -.22), V(.115, -.29, -.27), .041, .041, puno));
        W.add(this.manoD);
        // Mano izquierda: soporta el frontal del lector
        this.manoI = new THREE.Group();
        const palmaI = new THREE.Mesh(new THREE.CapsuleGeometry(.026, .05, 4, 10), guante);
        palmaI.rotation.z = Math.PI / 2; palmaI.position.copy(V(-.055, -.035, -.22)); this.manoI.add(palmaI);
        for (let i = 0; i < 3; i++) this.manoI.add(caja(.012, .026, .012, guante, -.045, -.02, -.20 - i * .018));
        this.manoI.add(segmento(V(-.06, -.05, -.20), V(-.14, -.26, -.10), .03, .038, guante));
        this.manoI.add(segmento(V(-.13, -.24, -.12), V(-.26, -.42, -.14), .046, .054, manga));
        const reloj = caja(.05, .022, .03, emis, -.115, -.24, .12); reloj.rotation.x = .9; this.manoI.add(reloj);
        W.add(this.manoI);

        this.hip = new THREE.Vector3(.165, -.165, -.38);
        // Punto de mira al enfocar: el lector se centra en pantalla
        this.ojoMira = new THREE.Vector3(0, .02, 0);
    }

    /* Pantalla del lector: anillo de sincronía + barra de carga.
     * Se redibuja como máximo cada ~80 ms. */
    _pantalla() {
        const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
        this.gP = cv.getContext('2d');
        this.texP = new THREE.CanvasTexture(cv); this.texP.colorSpace = THREE.SRGBColorSpace;
        const m = new THREE.Mesh(new THREE.PlaneGeometry(.082, .05),
            new THREE.MeshBasicMaterial({ map: this.texP, transparent: true }));
        m.position.set(0, .034, -.06);
        m.rotation.x = -Math.PI / 2 + .38;          // hacia arriba, inclinada al usuario
        this.arma.add(m);
        this._tP = 0;
        this._dibujarPantalla();
    }
    _dibujarPantalla() {
        const g = this.gP, W = 256, H = 160;
        g.fillStyle = '#06141f'; g.fillRect(0, 0, W, H);
        g.strokeStyle = '#12384a'; g.lineWidth = 3; g.strokeRect(4, 4, W - 8, H - 8);
        g.fillStyle = '#7cd8ff'; g.font = 'bold 22px monospace'; g.textAlign = 'left';
        g.fillText('DT-7 · SIIED', 14, 32);
        const p = Math.max(0, Math.min(1, this._scanProg || 0));
        const cx = 66, cy = 96, r = 38;
        g.lineWidth = 8; g.strokeStyle = '#123240';
        g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = p > .85 ? '#46d98b' : '#7cd8ff';
        g.beginPath(); g.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + p * Math.PI * 2); g.stroke();
        g.fillStyle = '#eaf6ff'; g.font = 'bold 24px monospace'; g.textAlign = 'center';
        g.fillText(Math.round(p * 100) + '%', cx, cy + 8);
        const c = Math.max(0, Math.min(1, this.carga ?? 1));
        g.textAlign = 'left'; g.font = 'bold 16px monospace'; g.fillStyle = '#9fc6dd';
        g.fillText('CARGA', 132, 70);
        g.fillStyle = '#123240'; g.fillRect(132, 80, 106, 14);
        g.fillStyle = c > .25 ? '#46d98b' : '#e8a83c'; g.fillRect(132, 80, 106 * c, 14);
        g.fillStyle = '#9fc6dd'; g.font = '14px monospace';
        g.fillText(this.estado === 'vent' ? 'RECALIBRANDO' : 'ESCÁNER DT-7', 132, 122);
        this.texP.needsUpdate = true;
    }

    get recargando() { return this.estado === 'vent'; }
    puedeEscanear() { return (this.estado === 'idle' || this.estado === 'inspect') && this.sprint < .35; }
    sacar() { this._est('draw'); this._scanOn = false; this._scanProg = 0; }
    _est(s) { this.estado = s; this.tEst = 0; }
    /* Purga de la celda (antes "recargar"): sin balas, solo mantenimiento. */
    recalibrar() {
        if (this.estado === 'vent' || this.estado === 'draw') return false;
        this._est('vent'); this.sfx?.vent(); this._rq = 0; return true;
    }
    inspeccionar() { if (this.estado === 'idle') this._est('inspect'); }
    /* Retroalimentación del escaneo: brillo del emisor y de la pantalla. */
    escaneoFX(activo, prog = 0) { this._scanOn = activo; this._scanProg = prog; }
    impulsoAterrizaje(f) { this.pos.impulso(0, -f * 1.2, 0); this.rot.impulso(-f * 4, 0, 0); }

    /* s: {aim, sprint, amp, ph, swayX, swayY, aire, agachado, vivo} */
    tick(dt, s) {
        this.tEst += dt;
        this.aim = lerp(this.aim, s.aim && this.estado !== 'vent' ? 1 : 0, Math.min(1, dt * 12));
        this.sprint = lerp(this.sprint, s.sprint ? 1 : 0, Math.min(1, dt * 8));
        const a = this.aim, sp = this.sprint * (1 - a);
        const ads = new THREE.Vector3(-this.ojoMira.x, -this.ojoMira.y, -.26);
        const P = new THREE.Vector3().lerpVectors(this.hip, ads, smooth(a));
        const Rr = new THREE.Vector3();
        P.x += sp * -.02; P.y += sp * -.05; Rr.x += sp * -.28; Rr.y += sp * .75; Rr.z += sp * .32;
        if (s.agachado) { P.y -= .012 * (1 - a); Rr.z += .06 * (1 - a); }
        const amp = s.amp * (1 - a * .85);
        P.x += Math.sin(s.ph * .5) * amp * .5; P.y -= Math.abs(Math.sin(s.ph)) * amp * .35;
        Rr.z += Math.sin(s.ph * .5) * amp * .9; Rr.x += Math.abs(Math.sin(s.ph)) * amp * .5;
        const resp = Math.sin(performance.now() * .0016) * .0025 * (1 - a * .8);
        P.y += resp; Rr.x += resp * 2;
        if (s.aire) { P.y += .012; Rr.x -= .04; }
        Rr.y += clamp(-s.swayX * .0012, -.12, .12) * (1 - a * .6);
        Rr.x += clamp(-s.swayY * .0012, -.12, .12) * (1 - a * .6);
        P.x += clamp(-s.swayX * .00025, -.02, .02);
        // Escaneo: leve avance del lector (sin retroceso de arma)
        if (this._scanOn) { P.z -= .008; Rr.x += .02; }

        let t = this.tEst, celdaX = this.celdaBaseX;
        if (this.estado === 'draw') {
            const e = easeOutBack(fase(t, 0, .55));
            P.y -= (1 - e) * .32; Rr.x -= (1 - e) * 1.1; Rr.z += (1 - e) * .4;
            if (t > .55) this._est('idle');
        } else if (this.estado === 'vent') {
            // Purga: el lector baja, la celda sale y vuelve a asentarse
            const tin = smooth(fase(t, 0, .25)) * (1 - smooth(fase(t, .85, 1.1)));
            Rr.z += tin * .5; Rr.x += tin * .2; P.y -= tin * .04;
            celdaX = this.celdaBaseX - smooth(fase(t, .15, .4)) * .05 + smooth(fase(t, .6, .9)) * .05;
            if (t > 1.1) this._est('idle');
        } else if (this.estado === 'inspect') {
            const k = smooth(fase(t, 0, .5)) * (1 - smooth(fase(t, 2.1, 2.6)));
            Rr.y -= k * .9; Rr.z += k * .45; Rr.x += k * .15 + Math.sin(t * 2) * k * .05; P.x -= k * .05; P.y += k * .02;
            if (t > 2.6) this._est('idle');
        }
        if (!s.vivo) { P.y -= .35; Rr.x -= .9; }

        this.pos.tick(dt, P); this.rot.tick(dt, Rr);
        this.raiz.position.copy(this.pos.x);
        this.raiz.rotation.set(this.rot.x.x, this.rot.x.y, this.rot.x.z);
        this.celda.position.x = celdaX;
        // Emisor: brillo al escanear; verde al completar la sincronía
        const obj = this._scanOn ? 3.2 : 1.2;
        this.matEmis.emissiveIntensity = lerp(this.matEmis.emissiveIntensity, obj, Math.min(1, dt * 8));
        const col = this._scanProg > .85 ? 0x46d98b : 0x7cd8ff;
        this.matEmis.color.setHex(col); this.matEmis.emissive.setHex(col);
        this.nucleoEmisor.material.color.setHex(col);
        this.nucleoEmisor.material.opacity = this._scanOn ? .95 : .6;
        this.cam.fov = lerp(56, 46, a); this.cam.updateProjectionMatrix();
        this._tP -= dt;
        if (this._tP <= 0) { this._tP = .08; this._dibujarPantalla(); }
    }
    tintar(color, intensidad = .9) { this.hemi.color.set(color); this.hemi.intensity = intensidad; }
    resize(asp) { this.cam.aspect = asp; this.cam.updateProjectionMatrix(); }
}
