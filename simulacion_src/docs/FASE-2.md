# Fase 2 — Profundización económica

## Nuevas cadenas

```text
Cafetal de ladera → café en cereza → beneficio → café procesado → exportación
Cultivo de maíz → finca ganadera → leche → quesería → queso → exportación
```

El cafetal exige una altura mínima en el centro de la parcela. La capa **Relieve** permite localizar laderas aptas sin alterar el mapa fijo.

## Materiales de construcción

Las viviendas, almacenes, beneficios de café y queserías requieren madera aserrada:

- La mercancía se entrega en `inputs` mientras el edificio está en `blueprint`.
- El despachador da prioridad 95 a los materiales de obra, por debajo del abastecimiento alimentario y por encima de fábricas y exportaciones.
- Los obreros no aportan trabajo hasta que todos los materiales estén presentes.
- Los materiales se consumen cuando la construcción termina.
- Un almacén en obra recibe en `inputs`; al activarse, sus existencias logísticas pasan a utilizar `outputs`.

## Contratos configurables

Antes de aceptar el contrato se puede elegir:

- Mercancía: azúcar, café procesado, queso o madera aserrada.
- Volumen: 20, 40 o 60 unidades.
- Plazo: 20, 30 o 45 días.

La prima depende del valor de la carga y de la urgencia. Una vez aceptado, el contrato no puede modificarse. La terminal da prioridad a la mercancía contratada al formar el convoy diario.

## Consolidación por valor

- Azúcar y madera aserrada consolidan camiones de hasta ocho unidades.
- Café y queso pueden salir desde cuatro unidades para evitar bloqueos por sus ciclos más lentos y su mayor valor.
- Los almacenes pueden vaciar remanentes parciales.

## Verificación

Las pruebas nuevas comprueban:

1. Restricción de cafetales a laderas.
2. Obras detenidas sin materiales.
3. Transporte y consumo de madera al completar una obra.
4. Cadena cafetera completa hasta una exportación.
5. Consumo de maíz y producción de leche y queso.
6. Configuración y cumplimiento de contratos de café.
7. Separación correcta de inventarios de un almacén durante su construcción.

La siguiente fase es el **ferrocarril del Pacífico**, con vías y grafo independiente, estaciones, trenes con capacidad y horarios, y transbordos entre camiones y trenes.
