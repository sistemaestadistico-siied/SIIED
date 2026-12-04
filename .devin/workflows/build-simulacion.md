---
description: cómo compilar y desplegar el simulador Cali Vivo (/datico-simulacion/)
---

# Build y deploy del simulador Cali Vivo

El código fuente vive en `simulacion_src/` (proyecto Vite + TypeScript + Preact + Three.js).
El bundle compilado se sirve desde `indicadores/static/indicadores/simulacion/assets/`.

## Pasos

1. Hacer cambios en `simulacion_src/src/` (nunca editar el bundle minificado).

// turbo
2. Ejecutar pruebas (regla de AGENTS.md): `npm test` en `simulacion_src/`.

// turbo
3. Compilar: `npm run build` en `simulacion_src/`. Produce `dist/assets/index-<hash>.js` — el hash cambia con cada cambio del código.

4. Copiar TODOS los assets generados, no solo el index:
   `cp simulacion_src/dist/assets/*.js simulacion_src/dist/assets/*.css indicadores/static/indicadores/simulacion/assets/`
   CRÍTICO: los chunks vendor (`three-<hash>.js`, `preact-<hash>.js`) cambian de hash cuando el código usa nuevas exports de la librería (ej. una geometría nueva de three), no solo al actualizar dependencias. Si el bundle importa un chunk cuyo archivo no existe en staticfiles, el módulo muere en silencio: página con fondo pero `#app` vacío, sin error visible.

5. Actualizar los hashes en `indicadores/templates/datico_simulacion/simulacion.html`: la referencia `index-<hash>.js`, el `<link>` del CSS si cambió, Y los `modulepreload` de los chunks vendor (`preact-<hash>.js`, `three-<hash>.js`) — si un preload apunta a un chunk borrado, el navegador dispara un error de arranque silencioso (`err-arranque` muestra `@ :undefined:undefined`).

6. Borrar TODOS los hashes anteriores de `indicadores/static/indicadores/simulacion/assets/` — incluidos los chunks vendor viejos. Regla: el directorio final debe ser exactamente el contenido de `dist/assets/`.

7. Verificar: `curl -o /dev/null -w '%{http_code}' http://127.0.0.1:8000/static/indicadores/simulacion/assets/index-<hashNuevo>.js` debe dar 200, y lo mismo para cada chunk que el bundle importe (buscar con `grep -oE '(preact|three)-[A-Za-z0-9_-]+\.js'`).

## Notas

- `node_modules` se copió del proyecto original; si falta, `npm ci` con el lockfile incluido.
- El archivo original de donde proviene este fuente: `/home/amiranda/Documentos/Proyecto predeterminado` (ya no es canónico — el canónico es `simulacion_src/`).
- Al deployar en producción, correr `collectstatic` en el servidor como con cualquier estático.
