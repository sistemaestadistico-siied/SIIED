import { describe, expect, it } from 'vitest';
import { calculateDragPan } from '../src/render/cameraMath';

describe('desplazamiento con clic derecho', () => {
  it('hace que el terreno acompañe horizontal y verticalmente al cursor', () => {
    // Con yaw=0 la cámara está al este: la derecha de pantalla apunta a -Z.
    expect(calculateDragPan({ x: 10, z: 10 }, 5, 0, 0, 1)).toEqual({ x: 10, z: 15 });
    expect(calculateDragPan({ x: 10, z: 10 }, -5, 0, 0, 1)).toEqual({ x: 10, z: 5 });
    // Arrastrar hacia abajo desplaza la cámara hacia la parte superior de pantalla (-X).
    expect(calculateDragPan({ x: 10, z: 10 }, 0, 5, 0, 1)).toEqual({ x: 5, z: 10 });
    expect(calculateDragPan({ x: 10, z: 10 }, 0, -5, 0, 1)).toEqual({ x: 15, z: 10 });
  });

  it('mantiene el mismo comportamiento después de rotar la cámara', () => {
    expect(calculateDragPan({ x: 20, z: 20 }, 4, 0, Math.PI / 2, 0.5))
      .toEqual({ x: 18, z: 20 });
    expect(calculateDragPan({ x: 20, z: 20 }, 0, 4, Math.PI / 2, 0.5))
      .toEqual({ x: 20, z: 18 });
  });
});
