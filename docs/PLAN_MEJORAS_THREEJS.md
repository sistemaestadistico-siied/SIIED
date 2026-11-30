# Plan de mejoras — vertientes Three.js (nov 2026)

Trabajo en curso sobre las 6 vertientes 3D. **Sin commits ni servidor** (los hace el usuario).
Skills de apoyo: `.claude/skills/threejs-animation` (suavizado dt-independiente,
procedural rig) y `.claude/skills/choreograph`.

## Tareas

### 1. Arena: three.js desde local (no CDN) ✅ HECHO
- `datico_arena/arena.html` usa CDN jsdelivr (three@0.164.1) → cambiar importmap
  al vendor local `indicadores/js/vendor/three/` (r164, misma versión).
- Faltan 2 addons locales que el motor necesita: `postprocessing/UnrealBloomPass.js`
  y `shaders/LuminosityHighPassShader.js` → vendorizarlos desde la release r164
  (Pass.js y CopyShader.js ya existen).
- Extra detectado: `arma.js` también importaba `environments/RoomEnvironment.js`
  → vendorizado igual.

### 2. Arena: dejar de ser un shooter (rediseño "escáner") ✅ HECHO (sin probar en vivo)
Motivo: Cali y la memoria del 2021 — nada de mecánica de disparos a humanoides.
El DT-7 pasa de blaster a **escáner de datos**:
- **Escanear (mantener clic)**: rayo de sincronía continuo; anillo de progreso
  por registro; al completarse el registro **se normaliza** (verde, se disuelve
  hacia arriba en partículas — no "muere"). Sin cabeza/cuerpo, sin daño, sin kills.
- **Sin munición de arma**: el escáner tiene **carga** que drena al escanear y se
  recarga sola al soltar; `R` = recalibrar (purga). Sin recarga de cargador.
- **Los registros ya no disparan**: emiten **aura de ruido** que degrada la
  **CALIDAD DE SEÑAL** del jugador por proximidad; alejarse la recupera.
  Señal en 0 = "SEÑAL PERDIDA" (misión fallida, como antes).
- Bots: conservan patrulla/alerta/persecución, **sin blaster en la mano**;
  los válidos (verdes) siguen huyendo. Jefe HALLAZGO CRÍTICO = escaneo largo + aura amplia.
- HUD/estadísticas: `SEÑAL` (antes INTEGRIDAD), `CARGA` (antes pulsos),
  `DEPURADOS` (igual), sin "pulsos precisos"/headshots; retícula con anillo de sincronía.
- Misiones: mismos objetivos/dificultad; `mProcesamiento` penaliza **escanear
  registros válidos** (3 errores = degradada).
- Archivos: engine.js, arma.js, bot.js, datico.js, missions.js, main.js, hud.js,
  arena.html, arena.css.

### 3. Don Datico presentador: movimientos naturales ✅ HECHO
- `presentador.js`: suavizado `ease()` con k fija por frame → **damp dependiente de dt**
  (frame-rate independiente).
- Pesos por estado (idle/escuchando/pensando/hablando) con transiciones amortiguadas
  (antes los cambios de pose eran instantáneos).
- Habla: sustituir el picoteo `sin(t*11)` por **gestos lentos guiados por envolvente
  de amplitud** (ataque rápido / relajación lenta) + énfasis ocasionales.
- Mirada: sacadas suaves; al hablar mira a cámara; al escuchar sigue el puntero.
- Conservar intacto el sistema de vuelo/alas (ya es bueno) y el director de cámara.

### 4. Libro 3D (`subtema_detalle_3d.html`): auditoría de escenarios ✅ HECHO
- Resultado: **UN solo escenario** (Barrio de Cali) con 2 modos de luz (día/noche)
  y 2 modos de datos (barras + "Clasifica la Pila" jugable).
- **Bien poblado**: 17 hitos caleños, barrio de casas, 2 ríos, montañas, nubes,
  árboles y Don Datico volando. No requiere población extra.
- Deuda real: monolito (~4.250 líneas) + edificios y rig de vuelo duplicados
  con la maquila y el presentador.
- Detalle y propuesta: `docs/REFACTOR_LIBRO3D_MAQUILA.md`.

### 5. Presentación (`presentacion.html`): propuesta de refactor ✅ HECHO (documento)
- El mapa más desarrollado; archivo de ~7.000 líneas monolítico. Entregar
  propuesta de modularización (sin reescribirlo entero ahora).
- Propuesta en `docs/REFACTOR_LIBRO3D_MAQUILA.md`: módulos ES en `js/maquila/`
  con contexto compartido `W`, + módulos compartidos `js/datico/edificios.js`
  y `js/datico/vuelo.js` para las tres vertientes.

## Verificación
- Sintaxis validada con `node --input-type=module --check` en TODOS los JS tocados
  (arena completo, presentador, 3 addons vendorizados). Sin errores.
- No se corrió el servidor ni el navegador (a conveniencia del usuario):
  **el Arena requiere una pasada de QA visual** (escaneo, aura, HUD, misiones).

## Notas
- No commitear nada; el usuario revisa y commitea.
- No levantar el servidor Django; validación por sintaxis (`node --check`) y lectura.
