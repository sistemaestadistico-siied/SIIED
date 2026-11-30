# Auditoría — Libro 3D y propuesta de refactor de la Maquila

Fecha: nov 2026 · Análisis estático del código (sin servidor).

---

## 1. Libro 3D (`indicadores/templates/indicadores/subtema_detalle_3d.html`)

### ¿Cuántos escenarios tiene? → **UNO** (con variantes)

No son 2, 3 ni 4 escenarios: es **un único escenario** — el *Barrio de Santiago de
Cali* — con **dos modos de iluminación** y **dos modos de representar los datos**:

| Variante | Detalle |
|---|---|
| **Día** (gráficos de barras) | Cielo `0x87CEEB`, sol naranja, luz cálida |
| **Noche** (gráficos `line`/`area`, `modoNocturno`) | Cielo `0x1a2332`, luna, faroles encendidos, ventanas iluminadas |
| **Barras normales** | Cada dato = casa/torre con altura proporcional al valor |
| **"Clasifica la Pila"** (`esApilado`) | Torres por categoría con pisos-hueco que **Don Datico rellena llevando el chontaduro del color correcto** (mini-juego, hermano de la misión `mPila` del DLC) |

### ¿Está despoblado? → **No; está bastante poblado**

Elementos del escenario:

- **17 hitos decorativos** ubicados a ±45–58 uds del centro (para no interferir con los datos):
  2 iglesias, 3 antenas, 2 centros comerciales, 2 fuentes, 2 estaciones de bomberos,
  2 parques, estadio, **Monumento al Gato de Tejada**, estación de policía y base aérea.
- **Barrio procedural de casas** con faroles (en modo noche).
- **2 ríos** con cauces curvos, orillas y rocas.
- **Montañas** cónicas al norte, **nubes** (solo de día), **árboles urbanos**.
- **Don Datico volando** sobre el barrio con perfiles de vuelo (estacionario/aleteo)
  y rig por huesos sobre el GLB.

Conclusión: el escenario está bien poblado y es coherente con la identidad caleña.
**No requiere trabajo de población.**

### Problemas reales (mantenibilidad)

1. **Monolito**: ~4.250 líneas en un solo `<script type="module">` dentro del template,
   con decenas de funciones anidadas en una función gigante.
2. **Código duplicado**:
   - Los edificios procedurales (iglesia, estadio, parque, mall, bomberos, antena,
     fuente) están **también en `presentacion.html`** con variantes casi idénticas.
   - El **sistema de vuelo del GLB** (rig por huesos + perfiles de vuelo) existe en
     **tres copias**: libro 3D, `dondatico_voz/presentador.js` y la maquila.
3. Comentarios de decisiones pasadas mezclados con código muerto ("removido por
   solicitud del usuario"), que conviene podar en la limpieza v5.

---

## 2. Propuesta de refactor — `presentacion.html` (7.095 líneas)

Es el mapa más desarrollado (fábrica completa, muro de memoria, actos de cámara),
pero está en un único template. Propuesta **incremental y sin romper nada**:

### Fase 1 — extraer a módulos ES (estructura)

Crear `indicadores/static/indicadores/js/maquila/` y convertir cada sección en un
módulo con una factoría que reciba un **contexto compartido `W`** (world):

```
maquila/
  main.js            // orquestador: crea W, llama a las factorías, arranca el loop
  escena.js          // renderer, cámara, luces, LUT, niebla, stats
  ciudad.js          // cordillera, casitas, faroles, avenidas, puentes, árboles
  edificios.js       // iglesia/estadio/parque/mall/bomberos/antena/fuente  ← COMPARTIDO con libro 3D
  cintas.js          // cintas transportadoras + paquetes de datos
  maquinas.js        // crearMaquina/crearMecanismo/engranajes/pantallas/carteles
  estaciones.js      // TALLER, TORRE DEL ADMIN, salas de juntas, muelles, garita
  almacenes.js       // estantería de indicadores + almacenes de destino
  operarios.js       // carga del GLB + Don Daticos operarios (crearPlanta)
  memoria.js         // muro de memoria (1986→2025)
  actos.js           // ACTOS_TODOS (timeline narrativo)
  director.js        // director de cámara + loop de render
```

- `W = { scene, camera, renderer, composer, STATS, MAQ, almacenes, familias, ... }`
  se pasa por parámetro; es la misma información que hoy vive en el closure global.
- El template queda en ~100 líneas: importmap (ya local), HUD DOM, `stats-data` JSON
  y `<script type="module" src="{% static 'indicadores/js/maquila/main.js' %}">`.

### Fase 2 — compartir código entre las tres vertientes

- `js/datico/edificios.js`: una sola implementación de los hitos caleños usada por
  **maquila y libro 3D** (hoy duplicada con variantes).
- `js/datico/vuelo.js`: el rig de vuelo del GLB (hoy en libro 3D, presentador y
  maquila). La versión del presentador ya quedó con suavizado `damp` (tarea 3);
  sirve de base.

### Fase 3 — deuda cosmética

- Podar comentarios de decisiones pasadas y código muerto.
- Unificar paleta/materiales compartidos (`lambert/basic/standard` como en el arena).

**Orden sugerido**: Fase 2 (vuelo compartido) es la de mejor retorno/riesgo;
Fase 1 puede hacerse sección a sección sin reescritura total.

---

## 3. Estado del rediseño del Arena (implementado en esta iteración)

- **CDN → local**: importmap a `js/vendor/three/` (r164) + 3 addons vendorizados
  (`UnrealBloomPass`, `LuminosityHighPassShader`, `RoomEnvironment`).
- **De shooter a escáner**: sin armas, sin disparos, sin headshots, sin bajas.
  El DT-7 normaliza registros con un rayo continuo; el peligro es el aura de ruido
  por proximidad; la carga se autorrecarga; `R` = recalibrar (purga de celda).
- **Presentador**: suavizado dependiente de `dt` (`THREE.MathUtils.damp`),
  pesos de estado, habla por envolvente de amplitud + énfasis (adiós picoteo).
