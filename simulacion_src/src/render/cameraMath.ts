export interface GroundPoint {
  x: number;
  z: number;
}

/**
 * Desplazamiento tipo "agarrar el mapa": el punto bajo el cursor acompaña al ratón.
 * right es el vector derecho de la cámara; screenUp es su vector superior sobre el suelo.
 */
export function calculateDragPan(
  start: GroundPoint,
  deltaX: number,
  deltaY: number,
  yaw: number,
  scale: number,
): GroundPoint {
  const right = { x: Math.sin(yaw), z: -Math.cos(yaw) };
  const screenUp = { x: -Math.cos(yaw), z: -Math.sin(yaw) };
  return {
    x: start.x - deltaX * scale * right.x + deltaY * scale * screenUp.x,
    z: start.z - deltaX * scale * right.z + deltaY * scale * screenUp.z,
  };
}
