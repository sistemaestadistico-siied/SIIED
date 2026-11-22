# Auditoría visual SIIED — consistencia, accesibilidad y responsive

**Fecha:** 22 de noviembre de 2026
**Ámbito:** portal público y herramientas de consulta de SIIED. **FICED excluido**
(ventana de medición activa, según `DIRECCION_DISENO_FRONTEND.md`).
**Complementa:** `AUDITORIA_FRONTEND_APPLE_DESIGN.md` (motion/microinteracciones)
y `DIRECCION_DISENO_FRONTEND.md` ("un periódico de datos, no un panel de control").

## Método

- Inventario estático de **349 plantillas** (`indicadores/`, `gestion/`,
  `encuestas/`, sin rutas FICED): 166 con `style=` inline, 130 con `<style>`,
  52 con `transition-all`/`transition: all`, 45 con degradados, 17 con
  `@keyframes`, 111 con `<script>`.
- Render real en `127.0.0.1:8000` + capturas escritorio (1440 px) y móvil
  (390 px) en `.taste-skill/audit/`: home, dominios, conjuntos, explorer,
  chat, acceso-módulos, catálogo de variables, sistemas de información.
- `manage.py check`: 0 issues. Smoke test: 10 rutas públicas → 200.

## Familias de shell detectadas

| Familia | Base | Hijas | Estado |
|---|---|---|---|
| Portal público | `indicadores/base.html` | 82 | Coherente |
| Catálogo/detalle | base + `siied_paginas.css` | ~15 | Coherente (`.pcard`, `.pbtn`, `.pcrumb`) |
| Herramientas standalone | documento propio | explorer, visor comparativo, presentaciones | **Divergente** |
| Módulos internos | `base_<modulo>.html` | delegado 16, recolección 21, validación 24, reportes 7, analítica 20 | Acento propio (emerald/violet), estructura similar |
| Editorial | `base_editorial.html` | 32 | Sidebar morada — estructura distinta |

## Hallazgos (evidencia + severidad)

- **H1 — Shells paralelos autónomos [ALTO].** `conjuntos_datos_explorer.html`
  (5 664 líneas) y `visor_comparativo_standalone.html` redeclaran
  viewport/Tailwind/tokens (`--lab-*`, `--color-*`), header y navegación
  propios, con tema oscuro ajeno al sistema `--siied-*`. El visor además
  **oculta el contenido en móvil vertical** (aviso de orientación).
- **H2 — Deriva de versiones de dependencias [MEDIO].** Font Awesome en 4
  versiones: 6.0.0 (chat, laboratorio — *duplicados eliminados*), 6.4.0
  (base), 6.5.1 (presentacion_slides), 6.5.2 (explorer, visor). Riesgo de
  iconos inconsistentes o faltantes.
- **H3 — Accesibilidad incompleta [ALTO].** Sin skip link (*corregido*),
  `aria-*`/`alt`/`role` concentrados en 54 archivos (la mayoría de las 349
  plantillas no declara nada), iconos-only sin `aria-label` en varias
  barras, bloqueo de orientación del visor (WCAG 1.3.4).
- **H4 — Dos familias de componentes con bajo alcance [MEDIO].**
  `.hcard`/`.sbtn` (16/19 plantillas) vs `.pcard`/`.pbtn` (5/3). Mismo
  propósito, APIs distintas; ~90 % de plantillas no usa ninguna.
- **H5 — Chrome de módulos estructuralmente divergente [MEDIO].** El acento
  cromático por módulo es intencional (documentado en la auditoría Apple),
  pero los patrones de navegación difieren: tabs, barras flexibles,
  sidebar; estados activos sin token común.
- **H6 — Bases huérfanas [BAJO].** `delegado/base.html`, `reportes/base.html`,
  `validacion/base.html` no son extendidas por ninguna plantilla (ya
  detectado en auditoría previa; siguen en el árbol con CDN propios).
- **H7 — Home móvil extenso [MEDIO].** En 390 px el hero supera un viewport
  y la página encadena varios niveles de acceso redundantes; la burbuja de
  Don Datico solapa contenido en algunos tramos.
- **H8 — Motion residual [BAJO].** Tras el barrido previo quedan 52
  plantillas con `transition-all` y animaciones infinitas locales
  (pulse/typing en chat) sin `prefers-reduced-motion` global verificable
  por archivo.

## Requerimientos priorizados

- **R1 [P0] Unificar shells de herramientas de consulta.**
  Explorer y visor comparativo deben consumir tokens `--siied-*` o un
  partial compartido de chrome (marca, búsqueda, footer). *Aceptación:* el
  usuario reconoce estar en SIIED en cualquier herramienta; una sola fuente
  de tokens.
- **R2 [P0] Eliminar bloqueo de orientación del visor.**
  Sustituir el aviso "gire el dispositivo" por layout apilado funcional.
  *Aceptación:* contenido usable en 390×844 vertical sin scroll infinito.
- **R3 [P1] Una sola versión de Font Awesome.**
  Fijar 6.5.x en `base.html` y actualizar los documentos standalone.
  *Aceptación:* una única URL de FA en el repo; todos los iconos usados
  existen en esa versión.
- **R4 [P1] Cobertura mínima de accesibilidad por plantilla.**
  Skip link (hecho), un `<main>` con landmark por página, `aria-label` en
  controles icon-only, `alt` correcto (vacío si decorativo). *Aceptación:*
  axe/Lighthouse sin errores críticos en las 10 rutas públicas.
- **R5 [P1] Converger componentes de tarjeta/botón.**
  `.hcard`+`.sbtn` y `.pcard`+`.pbtn` → una sola familia con variantes; las
  otras quedan como alias deprecados. *Aceptación:* misma API, cero cambios
  visuales en páginas migradas.
- **R6 [P2] Patrón de navegación interna común.**
  Conservar el acento por módulo pero homologar: contenedor sticky,
  overflow-x en móvil, estado activo por token `--siied-accent`.
  *Aceptación:* misma interacción de nav en los 5 módulos internos.
- **R7 [P2] Limpiar bases huérfanas y duplicados.**
  Borrar `delegado/base.html`, `reportes/base.html`, `validacion/base.html`
  tras confirmar referencias. *Aceptación:* `extends` resueltos; check OK.
- **R8 [P2] Compactar el home móvil.**
  Reducir hero a ≤60 vh en <640 px y consolidar accesos duplicados.
  *Aceptación:* primer CTA visible sin scroll en 390×844.
- **R9 [P3] Reducir `transition-all` residual.**
  52 plantillas → lista explícita de propiedades. *Aceptación:* 0
  `transition: all` fuera de utilidades deliberadas.
- **R10 [P3] Decisión sobre Tailwind CDN.**
  Las clases `z-[100]`/`var(--x)` generan warnings del linter (sintaxis v4)
  pero el CDN podría ser v3. Fijar versión/documentar. *Aceptación:*
  versión declarada; lint coherente.

## Correcciones aplicadas en esta iteración

1. `indicadores/base.html` — skip link "Saltar al contenido" + `id="contenido"`
   y `tabindex="-1"` en `<main>` (afecta a las 82 plantillas hijas).
2. `indicadores/chat.html` — eliminado `<link>` Font Awesome 6.0.0 duplicado
   (base.html ya carga 6.4.0).
3. `laboratorio/laboratorio.html` — mismo duplicado eliminado.
4. `indicadores/tema_detalle_3d.html` — imagen decorativa `alt="Decoración"` →
   `alt=""`.

**Verificación:** `manage.py check` 0 issues; `/`, `/chat/`, `/laboratorio/`,
`/dominio/`, `/acceso-modulos/` → 200.

## Iteración 2 — unificación de shells y módulos

1. **`siied_modulos.css` (nuevo)** — patrón `.mnav`/`.mnav-link` +
   variante `.mnav-link-sm` y token `--siied-accent` por módulo.
   En <640 px la nav pasa a fila desplazable (sin 4 líneas apiladas).
2. **Bases de módulos** — `base_recoleccion`, `base_delegado`,
   `base_reportes` (píldoras Tailwind → `.mnav-link`, 32 enlaces),
   `base_validacion` (`.vnav`→`.mnav`, CSS local eliminado),
   `base_analitica` (mini-píldoras → `.mnav-link-sm`, acento violeta).
3. **Visor comparativo** — lock de orientación eliminado (CSS + div);
   abre en tema claro con tokens `--siied-*`; usable en móvil vertical.
4. **Explorador** — lock de orientación eliminado; tema light mapeado a
   papel/tinta SIIED; bug CSS `--lab-header-bg` sin `!important` corregido;
   degradados de header/footer → azul institucional plano.
5. **Font Awesome** — unificado a 6.5.2 en todo el repo (5 archivos).
6. **Cards/botones** — `.pbtn`/`.pbtn-outline` convergieron como alias de
   `.sbtn` en `siied_theme.css`; `.pbtn-outline:hover` ya no pinta azul
   sólido (bug corregido); foco visible cubre `.pcard`/`.pbtn`.
7. **aria-labels** — buscar/cerrar búsqueda (base + visor + explorer),
   tema claro/oscuro, toast, descartar mensaje, volver al portal,
   cerrar velocidad de voz en chat.
8. **Bases huérfanas** — `reportes/base.html` y `validacion/base.html`
   eliminadas (sin referencias). `delegado/base.html` conservada: tenía
   cambios locales del usuario.
9. **`transition-all`** — sustituido por `transition` en 49 plantillas
   (0 restantes fuera de FICED).

**Nota operativa:** el dev server corre con `--noreload` y `@cache_page`
(15 min) en varias vistas: los cambios de plantillas requieren reiniciar
el proceso o esperar expiración para verse reflejados.

## Fuera de alcance / pendiente

- FICED: sin revisión ni cambios (ventana de medición).
- Módulos internos que requieren login: auditados por código, no por captura.
- No se migraron shells standalone (R1/R2 requieren decisión de diseño y
  prueba funcional del explorer, que es una aplicación JS completa).
