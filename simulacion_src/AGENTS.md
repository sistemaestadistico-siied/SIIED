# Proyecto Valle

## Comandos

- `npm run dev`: servidor Vite en el puerto 5173.
- `npm test`: pruebas Vitest del núcleo.
- `npm run build`: TypeScript estricto y build de producción.

Ejecutar pruebas y build después de modificar simulación, definiciones o interfaz.

## Reglas arquitectónicas

- `src/sim` es independiente de Three.js, Preact y DOM.
- El estado de partida debe seguir siendo serializable como JSON y tener versión.
- Un tick equivale a una hora. La velocidad cambia cuántos ticks se ejecutan, no sus reglas.
- Los comandos del jugador pasan por `Simulation`; la UI no muta edificios directamente.
- Las mercancías usan `inputs` para consumo/exportación y `outputs` para producción/importación/almacenamiento.
- Los materiales de obra se entregan en `inputs` mientras el edificio es `blueprint` y se consumen al terminar la construcción; un almacén solo usa `outputs` después de activarse.
- Todo transporte reserva origen y destino antes de moverse. Al cancelar o fallar, liberar reservas y conservar la carga exactamente una vez.
- Los ingresos de exportación se registran al llegar el envío; las importaciones se pagan al pedirlas.
- Las definiciones de contenido viven en `src/data/definitions.ts`, no dispersas en sistemas.
- La interfaz y los mensajes para el jugador se escriben en español.

## Pruebas obligatorias para cambios de logística

Conservar las pruebas de partida completa y añadir casos para cualquier cambio de:

- reservas de carga;
- acceso vial durante una ruta;
- consumo al inicio de un ciclo;
- capacidad de inventarios;
- tiempos y vencimiento de contratos;
- guardado/restauración.

## Presentación

El vertical actual usa modelos low-poly procedurales. Los ciudadanos no se dibujan todavía, pero sí existen individualmente en la simulación. No añadir avatares, nuevos modos de transporte o sistemas políticos sin cerrar primero su fase de diseño.

- Las carreteras se representan como corredores de doble carril; cada sentido usa su lado de la vía.
- El estado lógico de los vehículos avanza por tick, pero su posición visual avanza por fotograma con `WorldRenderer.render(deltaSeconds)`. No volver a vincular el movimiento visual al tick de simulación.
- El Almanaque usa funciones puras en `src/ui/almanac.ts`; añadir allí nuevos cálculos y probarlos antes de tocar la interfaz.
