# Diseño del vertical jugable 0.1

## Objetivo

Demostrar una cadena completa sin teletransportación de mercancía:

```text
Caña → camión → ingenio → azúcar → camión → terminal
→ convoy externo → Buenaventura → tesorería
```

La importación sigue el camino contrario hasta una granja. El contrato inicial exige 40 sacos de azúcar en 30 días y sirve como prueba de aceptación jugable.

## Tiempo y población

- Un tick equivale a una hora.
- La jornada general comienza a las 06:00 y termina a las 18:00.
- Los trabajadores necesitan una vivienda y una ruta por carretera.
- Los obreros eligen obras con acceso vial y aportan trabajo estando presentes.
- Cada conductor presente permite operar un camión de su depósito.
- La terminal despacha exportaciones a las 15:00 si tiene personal y mercancía.
- La nómina, el mantenimiento y el consumo de alimentos se procesan diariamente.

## Inventarios

- `inputs`: insumos de fábricas, alimentos del mercado, fertilizante y mercancía destinada a exportación.
- `outputs`: producción terminada, carga de almacenes e importaciones listas para retirar.
- `reservedIn`: cantidad que vehículos aún no han entregado, pero cuyo espacio está reservado.
- `reservedOut`: cantidad todavía presente en origen, pero asignada a un vehículo.

## Decisiones de alcance

- La terminal terrestre inicial está construida para concentrar el primer escenario en producción y transporte.
- Las carreteras se terminan al colocarlas; los edificios requieren mano de obra.
- No hay materiales de construcción, electricidad, migración ni política en esta versión.
- La escasez alimentaria se registra y afecta el estado de los ciudadanos, pero todavía no provoca abandono o mortalidad.
- La fertilidad modifica la velocidad agrícola. El fertilizante aumenta un 50 % la cosecha de un ciclo.
- Los camiones consolidan exportaciones. Los almacenes sí pueden despachar remanentes parciales.

## Aceptación técnica

La suite incluye:

1. Rutas conexas y nodos aislados.
2. Validación y cobro de construcción.
3. Producción detenida sin personal.
4. Conservación de insumos mientras el personal está ausente.
5. Conservación de carga y reservas al perderse un acceso.
6. Separación de capacidades de importación/exportación.
7. Remanentes parciales desde almacenes.
8. Obras detenidas al desactivar su oficina.
9. Contratos que no pueden cumplirse después del plazo.
10. Partidas inválidas que no reemplazan el estado actual.
11. Partida económica completa hasta cumplir el contrato.
12. Determinismo al guardar y restaurar.

## Siguiente fase recomendada

Profundizar el mismo mapa antes de añadir política: contratos configurables, más cultivos y ganadería, materiales de construcción y una segunda empresa de transporte. Después implementar el ferrocarril como grafo independiente con estaciones, capacidad y horarios.
