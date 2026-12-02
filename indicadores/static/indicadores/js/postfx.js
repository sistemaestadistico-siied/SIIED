/* postfx.js — acabado cinematográfico reusable para las escenas 3D de la
 * plataforma. Cadena: RenderPass → UnrealBloom (opcional, solo emisivos)
 * → OutputPass (tone mapping ACES + sRGB) → grading final (LUT strip +
 * viñeta + grano fílmico, en espacio display).
 *
 * Cada producto tiene su propia LUT generada en /static/indicadores/img/
 * — el grading es identidad del producto, no decoración universal.
 *
 * Uso:
 *   import { crearPipeline } from './postfx.js';
 *   const fx = crearPipeline(renderer, scene, camera, {
 *       lutUrl: '/static/indicadores/img/lut_presentador.png',
 *       bloom: { strength: .35, radius: .5, threshold: .85 },
 *       exposicion: 1.15, vineta: .28, grano: .032, lutMix: 1.0,
 *   });
 *   // en el loop, en vez de renderer.render:
 *   fx.render(dt);                       // respeta XR internamente
 *   // en resize:
 *   fx.setSize(w, h);
 *
 * Notas:
 * - renderer.toneMapping queda en ACESFilmic: OutputPass lo aplica al
 *   final de la cadena HDR (en render targets three.js NO tonemapea —
 *   solo al framebuffer null — así que no hay doble conversión).
 * - En XR (isPresenting) el composer rompe el render estéreo: render()
 *   degrada a renderer.render directo mientras dure la sesión.
 * - Móvil: el bloom se desactiva en pantallas pequeñas — el costo de
 *   fill-rate no justifica el efecto en 360px.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/* Shader de grading display-referred: LUT strip 32³ + viñeta + grano.
 * El strip tiene layout 1024×32 — 32 tiles de 32×32, tile b en x=b*32,
 * dentro del tile x=r, y=g (misma convención con que se generan los PNG). */
const GradingShader = {
    uniforms: {
        tDiffuse:  { value: null },
        tLut:      { value: null },
        lutMix:    { value: 1.0 },
        vineta:    { value: 0.28 },
        grano:     { value: 0.032 },
        tiempo:    { value: 0.0 },
    },
    vertexShader: /* glsl */`
        varying vec2 vUv;
        void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
    fragmentShader: /* glsl */`
        uniform sampler2D tDiffuse;
        uniform sampler2D tLut;
        uniform float lutMix;
        uniform float vineta;
        uniform float grano;
        uniform float tiempo;
        varying vec2 vUv;

        // LUT strip 32³ con interpolación trilineal: r/g las da el
        // filtrado bilineal del hardware, b se mezcla entre slices.
        vec3 sampleLut(vec3 c) {
            const float size = 32.0;
            const float width = size * size;   // 1024
            c = clamp(c, 0.0, 1.0);
            float slice = c.b * (size - 1.0);
            float s0 = floor(slice);
            float s1 = min(s0 + 1.0, size - 1.0);
            float y = (c.g * (size - 1.0) + 0.5) / size;
            float xr = c.r * (size - 1.0) + 0.5;
            vec3 v0 = texture2D(tLut, vec2((s0 * size + xr) / width, y)).rgb;
            vec3 v1 = texture2D(tLut, vec2((s1 * size + xr) / width, y)).rgb;
            return mix(v0, v1, slice - s0);
        }

        // hash sin senos — grano barato y estable
        float hash(vec2 p) {
            p = fract(p * vec2(123.34, 456.21));
            p += dot(p, p + 45.32);
            return fract(p.x * p.y);
        }

        void main() {
            vec4 col = texture2D(tDiffuse, vUv);

            // 1) grading por LUT con mezcla ajustable
            vec3 graded = sampleLut(col.rgb);
            col.rgb = mix(col.rgb, graded, lutMix);

            // 2) viñeta suave — centra la mirada sin anunciar bordes
            float d = distance(vUv, vec2(0.5));
            col.rgb *= 1.0 - vineta * smoothstep(0.32, 0.78, d);

            // 3) grano fílmico fino, animado — rompe la perfección
            // plástica del render; apenas perceptible en movimiento
            float g = hash(vUv * vec2(1920.0, 1080.0) + fract(tiempo) * 7.0) - 0.5;
            col.rgb += g * grano * (0.4 + 0.6 * (1.0 - clamp(dot(col.rgb, vec3(0.333)), 0.0, 1.0)));

            gl_FragColor = col;
        }`,
};

function _esMovilChico() {
    // Heurística de degradación: bloom fuera en pantallas pequeñas —
    // el fill-rate del composer ya cuesta y el efecto no se aprecia.
    return Math.min(window.innerWidth, window.innerHeight) < 500
        && (navigator.maxTouchPoints || 0) > 0;
}

export function crearPipeline(renderer, scene, camera, opciones = {}) {
    const {
        lutUrl = null,
        bloom = null,           // { strength, radius, threshold } o null
        exposicion = 1.0,
        vineta = 0.28,
        grano = 0.032,
        lutMix = 1.0,
    } = opciones;

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposicion;

    const size = renderer.getSize(new THREE.Vector2());
    const composer = new EffectComposer(renderer);
    composer.setPixelRatio(renderer.getPixelRatio());

    composer.addPass(new RenderPass(scene, camera));

    let bloomPass = null;
    if (bloom && !_esMovilChico()) {
        bloomPass = new UnrealBloomPass(
            new THREE.Vector2(size.x, size.y),
            bloom.strength ?? 0.35,
            bloom.radius ?? 0.5,
            bloom.threshold ?? 0.85);
        composer.addPass(bloomPass);
    }

    // OutputPass: tone mapping ACES + conversión sRGB — el grading que
    // sigue trabaja display-referred, como están diseñadas las LUTs.
    composer.addPass(new OutputPass());

    const grading = new ShaderPass(GradingShader);
    grading.uniforms.vineta.value = vineta;
    grading.uniforms.grano.value = grano;
    grading.uniforms.lutMix.value = lutMix;
    composer.addPass(grading);

    // La LUT se carga cruda: NoColorSpace — sus valores YA son el
    // grading display-referred, no deben reinterpretarse como textura.
    let listo = Promise.resolve();
    if (lutUrl) {
        listo = new Promise(res => {
            new THREE.TextureLoader().load(lutUrl, tex => {
                tex.colorSpace = THREE.NoColorSpace;
                tex.minFilter = THREE.LinearFilter;
                tex.magFilter = THREE.LinearFilter;
                tex.generateMipmaps = false;
                tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
                // flipY=false es crítico: TextureLoader voltea la imagen
                // por defecto y la LUT quedaría invertida en el eje
                // verde — el canal g es la fila del strip (clásico
                // síntoma de locura verde/magenta en toda la escena).
                tex.flipY = false;
                grading.uniforms.tLut.value = tex;
                res();
            }, undefined, () => {
                console.warn('[postfx] LUT no cargó — grading desactivado:', lutUrl);
                grading.uniforms.lutMix.value = 0;   // degrada limpio
                res();
            });
        });
    } else {
        grading.uniforms.lutMix.value = 0;
    }

    return {
        composer,
        bloomPass,
        grading,
        listo,
        // dt en segundos — anima el grano. En XR degrada a render directo:
        // el composer no respeta el framebuffer estéreo del headset.
        render(dt = 0.016) {
            grading.uniforms.tiempo.value += dt;
            if (renderer.xr && renderer.xr.isPresenting) {
                renderer.render(scene, camera);
            } else {
                composer.render();
            }
        },
        setSize(w, h) {
            composer.setSize(w, h);
        },
        // intensidad global del grading — para comparar o apagar en debug
        setLutMix(v) { grading.uniforms.lutMix.value = v; },
    };
}
