# Proyecto Valle

Juego de gestión y estrategia para una sola persona, inspirado en el bucle de Tropico y ambientado en una región ficticia del Valle del Cauca. Incluye el vertical inicial y la fase de profundización económica: producción, trabajadores, logística terrestre y comercio con Buenaventura.

## Ejecutar

Requisitos: Node.js 22 o compatible.

```bash
npm install
npm run dev
```

Abrir `http://localhost:5173`.

```bash
npm test       # pruebas del núcleo y escenarios económicos
npm run build  # comprobación TypeScript y compilación de producción
npm run preview
```

## Qué está implementado

- Mapa 3D fijo y low-poly: valle entre dos cordilleras, río navegable, Cali entre el río y la cordillera Occidental, y salidas a Buenaventura (oeste), Bogotá/Medellín (norte) y Popayán/Pasto/Quito (sur).
- Cámara de estrategia, selección, colocación por huella y arrastre de carreteras.
- Validación de pendiente, agua, ocupación, bosques, acceso vial y edificios únicos.
- Obras que requieren obreros desplazándose desde una oficina de construcción.
- 32 ciudadanos simulados como registros: vivienda, empleo, horarios, desplazamientos y alimentación, sin avatares.
- Agricultura, fertilidad, fertilizante, extracción maderera y fábricas con ciclos e inventarios.
- Café de ladera y beneficio: café en cereza → café procesado.
- Ganadería y quesería: maíz → leche → queso madurado.
- Materiales de obra transportados a las parcelas antes de permitir su construcción.
- Carreteras de doble carril con línea central y puentes sobre el río.
- Camiones con rutas, capacidad, reservas de origen/destino y movimiento visual continuo por fotograma.
- Consolidación de cargas de exportación y almacenes intermedios.
- Exportaciones diarias a Buenaventura e importaciones de fertilizante.
- Nómina, mantenimiento y presupuestos por edificio.
- Contratos configurables por mercancía, volumen y plazo, con prima calculada.
- Capas de terreno, fertilidad, relieve y rutas activas.
- Registro tabular de población, eventos, alertas y pausa/velocidades.
- Almanaque con estadísticas de población, edificios, economía y flota.
- Guardado local versionado y restauración determinista.

## Primer escenario

1. Acepte el contrato para exportar 40 sacos de azúcar en 30 días.
2. Construya tres cultivos de caña. Extienda la carretera hacia el este cuando sea necesario.
3. Construya un ingenio azucarero junto a la red vial.
4. Construya maíz antes de que el mercado agote sus 24 unidades iniciales.
5. Observe las alertas de cada edificio y la capa **Rutas** para localizar cuellos de botella.

La terminal del Pacífico ya existe al comenzar. Los camiones no realizan viajes largos con cargas pequeñas salvo que un almacén deba vaciar un remanente o una salida esté cerca de llenarse.

## Controles

| Acción | Control |
|---|---|
| Seleccionar | Clic izquierdo |
| Construir | Elegir un edificio y hacer clic |
| Carreteras | Elegir Carretera y arrastrar |
| Cancelar herramienta/selección | Escape |
| Mover cámara | WASD o arrastrar con clic derecho |
| Movimiento cardinal preciso | Flechas del teclado |
| Rotar | Q/E o arrastrar con botón central |
| Zoom | Rueda del ratón |
| Pausa/reanudar | Espacio |

## Arquitectura

```text
src/
├── data/       # Mercancías, recetas, edificios y parámetros del contrato
├── game/       # Bucle de aplicación, herramientas y coordinación
├── render/     # Three.js, cámara, picking, terreno e instancias
├── sim/
│   ├── systems/# Ciudadanos, obras, producción, logística, comercio y economía
│   └── ...     # Estado, mapa, rutas, tipos e invariantes
└── ui/         # HUD y paneles Preact

tests/          # Pruebas headless, incluida una partida económica completa
```

La simulación no importa Three.js ni DOM. Cada tick representa una hora de juego y el renderizado interpola el resultado. El estado se guarda como JSON versionado; no se serializan mallas ni objetos gráficos.

## Fuera de este vertical

Avatares de ciudadanos, ferrocarril, transporte fluvial, aeropuerto, más destinos, servicios urbanos, política, eras, multijugador y mapas aleatorios.
