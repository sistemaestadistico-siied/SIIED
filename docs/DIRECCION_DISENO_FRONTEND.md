# Dirección de diseño — frontend SIIED

Fecha: 2026-11-22 · Alcance: todo el sitio **excepto FICED** (ventana de medición activa, no se toca).

## Qué es el producto

SIIED no es una app SaaS ni una página de marketing: es la **publicación oficial de datos del
Distrito de Santiago de Cali**. Su producto son las cifras mismas — indicadores, mapas, fichas
técnicas — y su credibilidad depende de que el lector confíe en lo que ve. Los comparables no son
Linear ni Vercel: son el ONS británico, data.europa.eu, el portal de datos de la CDMX.

## El público

- **Académico/técnico**: investigadores, estudiantes, funcionarios de planeación. Vienen a buscar
  una cifra concreta o un dataset; el buscador semántico y el catálogo son su puerta.
- **Ciudadanía caleña**: llegan por una pregunta ("¿cuánta gente vive en mi comuna?"). Necesitan
  lenguaje llano, tipografía generosa, cero jerga anglosajona.
- Particularidad cultural: Cali no es una ciudad de vidrio y acero. Es el valle, la caña, el MIO,
  el guayacán, los loros del oeste. La marca ya lo sabe — el logo tiene río, guayacán y datos;
  existen fotos reales de la ciudad (`slider*.jpg`), el loro, el gato-circuito, Don Datico.
  **El diseño usa ese material real, nunca imágenes de stock ni mocks.**

## El problema que corrige el rediseño

El sitio actual es la suma de herramientas que resolvieron necesidades (wizard de carga, chat IA,
libro 3D, Superset, Tawk, swiper, leaflet, univer). Cada una trajo su look: header de ~200px con
tres barras apiladas, dos sistemas de botones (`sbtn`, `pbtn`, clases Tailwind ad hoc), orbes,
blobs difuminados, tarjetas que flotan, un chat que rebota eternamente. No hay una sola idea de
página: todo grita, nada conduce.

## La dirección

**"Un periódico de datos, no un panel de control."**

1. **Los datos primero.** La cifra es el héroe: "Cali en números" sube a la primera pantalla, con
   números tabulares grandes y su fuente y vigencia a la vista. Las herramientas bajan a un grid
   sobrio — son medios, no el mensaje.
2. **Fotografía real de la ciudad donde toca.** Hero con la avenida y el MIO, no blobs. Si se
   muestra una imagen de algo, es porque ese algo se ve así de verdad.
3. **Identidad tropical, contenida.** Paleta construida sobre los colores institucionales que ya
   existen: azul institucional (#3366CC / sky) como tinta de acción, verde valle como acento
   (guayacán/caña), fondos claros cálidos. Sin violeta, sin blobs, sin gradientes de mentira.
   Los motivos reales de la marca (loro, gato-circuito, río-guayacán del logo) marcan las secciones.
4. **Un solo sistema.** Una familia de botones, una de tarjetas, una escala tipográfica con una
   serif editorial para titulares (publicación) e Inter para UI y números. Las clases
   `.hcard`/`.sbtn`/`.p*` se conservan como API para no romper las ~30 páginas internas que las
   usan — lo que cambia es lo que producen.
5. **Calma.** Nada se mueve salvo: entrada del hero (una vez), hover con `ease-out` fuerte,
   press `scale(0.97)`. Se elimina el rebote infinito del chat, los `transition: all`, los
   keyframes decorativos. `prefers-reduced-motion` y `focus-visible` en todo.
6. **Una idea por pantalla.** Cada sección una idea, h2 que dice qué hay ahí, bordes iguales a
   izquierda y derecha, 44px de tap target.

## Voz

Español llano e institucional: "Los datos oficiales de Cali en un solo lugar". Verbos en botones
("Explorar indicadores", "Descargar datos"). Cero anglicismos de producto ("powered by",
"insights", "features"). Nombre de persona en el asistente: Don Datico, con respeto — es el guía,
no un gadget.

## Lo que NO se toca

- Todo lo FICED (wizard, dashboards de gestión/validación FICED, conciliación): producción activa.
- Funcionalidad: Tawk, búsqueda semántica, swiper de noticias, Plotly/Leaflet/Univer — se
  reubican o se visten, no se eliminan.
- URLs, bloques de template, contextos de vista: el rediseño es de markup/CSS, no de contrato.

## Plan de ejecución

1. `siied_theme.css` v2 — tokens + sistema (mantiene API de clases, nuevo look).
2. `base.html` — header de una fila, nav con una sola familia, footer real, chat estático.
3. `home.html` — rediseño completo: hero foto-led, Cali en números arriba, herramientas sobrias.
4. Páginas internas del portal por lotes (dominios → detalles → catálogos → resto).
5. Encuestas/satisfacción, luego herramientas internas (delegado, validación, gestión sin FICED,
   analítica), admin al final.
