import * as THREE from 'three';
import { BUILDINGS } from '../data/definitions';
import type { BuildTool, MapOverlay } from '../game/tools';
import { MAP_HEIGHT, MAP_WIDTH, tileCoordinates, tileIndex, VALLEY_MAP } from '../sim/map';

const MAX_PEDESTRIANS = 256;
const PED_SHIRTS = [0xc84b3c, 0xe0a13f, 0x4f7fae, 0x6a9a4d, 0x8a5fa0, 0x39a0a0, 0xd3698e, 0xf0f0e8];
const PED_SKIN = [0xe8c39e, 0xc9905f, 0x8d5b3c, 0xf0d0b0, 0x6e4528];
import type { Simulation } from '../sim/Simulation';
import type { Building, Vehicle } from '../sim/types';
import { calculateDragPan } from './cameraMath';
import { dimsFor } from '../sim/helpers';
import { ZONE_COLORS, ZONE_NAMES } from '../sim/zoning';

interface RendererHandlers {
  onSelect: (buildingId: number | null) => void;
  onSelectVehicle: (vehicleId: number) => void;
  onSelectTile: (index: number) => void;
  onPlace: (x: number, z: number) => void;
  onRoad: (x: number, z: number) => void;
  onZone: (x: number, z: number) => void;
  onHover: (message: string) => void;
}

const TERRAIN_COLORS = {
  meadow: new THREE.Color(0x789b5a),
  forest: new THREE.Color(0x476b48),
  mountain: new THREE.Color(0x77776b),
  water: new THREE.Color(0x657c65),
  urban: new THREE.Color(0x87917b),
};

function tileHeight(x: number, z: number): number {
  const clampedX = Math.max(0, Math.min(MAP_WIDTH - 1, x));
  const clampedZ = Math.max(0, Math.min(MAP_HEIGHT - 1, z));
  return VALLEY_MAP.tiles[clampedZ * MAP_WIDTH + clampedX].height;
}

function vertexHeight(x: number, z: number): number {
  let sum = 0;
  let count = 0;
  for (const [dx, dz] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
    const tx = x + dx;
    const tz = z + dz;
    if (tx >= 0 && tz >= 0 && tx < MAP_WIDTH && tz < MAP_HEIGHT) {
      sum += tileHeight(tx, tz);
      count += 1;
    }
  }
  return count ? sum / count : 0;
}

function makeLabel(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = 'rgba(20, 35, 30, .88)';
    context.roundRect(4, 4, 504, 88, 18);
    context.fill();
    context.fillStyle = '#f1dfad';
    context.font = '600 30px system-ui';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, 256, 50);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(9, 1.7, 1);
  return sprite;
}

export function laneOffset(directionX: number, directionZ: number): { x: number; z: number } {
  // Conducción por la derecha: cada sentido usa su carril dentro de la vía de doble sentido.
  if (directionX > 0) return { x: 0, z: 0.4 };
  if (directionX < 0) return { x: 0, z: -0.4 };
  if (directionZ > 0) return { x: -0.4, z: 0 };
  if (directionZ < 0) return { x: 0.4, z: 0 };
  return { x: 0, z: 0 };
}

export function lerpAngle(current: number, target: number, amount: number): number {
  const difference = ((target - current + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return current + difference * amount;
}

export class WorldRenderer {
  private readonly scene = new THREE.Scene();
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera: THREE.OrthographicCamera;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly terrain: THREE.Mesh;
  private readonly roads: THREE.InstancedMesh;
  private readonly roadDashes: THREE.InstancedMesh;
  private readonly roadEdges: THREE.InstancedMesh;
  private readonly roadSidewalks: THREE.InstancedMesh;
  private readonly roadCornerPads: THREE.InstancedMesh;
  private readonly roadCrossings: THREE.InstancedMesh;
  private readonly bridgeDecks: THREE.InstancedMesh;
  private readonly bridgeRails: THREE.InstancedMesh;
  private readonly bridgePiers: THREE.InstancedMesh;
  private readonly buildingGroups = new Map<number, THREE.Group>();
  private readonly vehicleGroups = new Map<number, THREE.Group>();
  private readonly vehicleVisuals = new Map<number, {
    path: number[];
    segment: number;
    progress: number;
    rotation: number;
  }>();
  // Progreso del acoplamiento al muelle (carga/descarga).
  private readonly parkedVisuals = new Map<number, { t: number }>();
  private vegetation: {
    trunks: THREE.InstancedMesh;
    crowns: THREE.InstancedMesh;
    locations: Array<{ x: number; y: number; z: number; scale: number; tile: number }>;
  } | null = null;
  private vegetationSignature = '';
  private readonly ghost: THREE.Mesh;
  private readonly ghostPath: THREE.Mesh;
  private readonly anchorMarker: THREE.Mesh;
  private readonly selection: THREE.Mesh;
  private readonly routeLines: THREE.LineSegments;
  private readonly pedBodies: THREE.InstancedMesh;
  private readonly pedHeads: THREE.InstancedMesh;
  // Humo de chimeneas: pool de bocanadas recicladas — cada planta activa
  // con trabajadores presentes emite; la brisa del valle las lleva al oeste.
  private readonly smoke: THREE.InstancedMesh;
  private readonly smokePuffs: Array<{
    x: number; y: number; z: number;
    age: number; life: number; drift: number;
  }> = [];
  private smokeClock = 0;
  // Bandadas de pájaros: sombras oscuras que cruzan el valle de la
  // cordillera al río — la vida no está solo en las calles.
  private readonly birds: THREE.InstancedMesh;
  private readonly flocks: Array<{
    x: number; z: number; y: number;
    speed: number; phase: number; dir: number;
  }> = [];
  // Estado visual por peatón: avanza por fotograma siguiendo la ruta real.
  private readonly pedVisuals = new Map<number, {
    path: number[];
    segment: number;
    progress: number;
  }>();
  private pedClock = 0;
  private readonly resizeObserver: ResizeObserver;
  private tool: BuildTool = null;
  private roadAnchor: number | null = null;
  private overlay: MapOverlay = 'terrain';
  private selectedId: number | null = null;
  private selectedVehicleId: number | null = null;
  private hoveredTile: number | null = null;
  private facing = 0;
  private roadSignature = -1;
  private zoningSignature = '';
  private routeTick = -1;
  private logicTick = -1;
  private viewSize = 48;
  private yaw = Math.PI * 0.25;
  private readonly target = new THREE.Vector3(28, 0, 26);
  private drag: { button: number; x: number; y: number; targetX: number; targetZ: number; yaw: number; moved: boolean } | null = null;
  private lastRoadTile: number | null = null;
  private disposed = false;

  constructor(
    private readonly container: HTMLElement,
    private readonly simulation: Simulation,
    private readonly handlers: RendererHandlers,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = 'world-canvas';
    this.renderer.domElement.tabIndex = 0;
    this.renderer.domElement.setAttribute('role', 'application');
    this.renderer.domElement.setAttribute('aria-label', 'Mapa tridimensional del distrito');
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.OrthographicCamera(-30, 30, 20, -20, 0.1, 300);
    this.scene.background = new THREE.Color(0xa8c5bd);
    this.scene.fog = new THREE.Fog(0xa8c5bd, 75, 155);
    this.addLighting();
    this.terrain = this.createTerrain();
    this.scene.add(this.terrain);
    this.river = this.createRiver();
    this.scene.add(this.river);
    this.createVegetation();
    this.createGateway();

    // Asfalto realista: losa fina y oscura con variación por loseta;
    // línea de borde continua + centro discontinuo orientado por vecinos.
    this.roads = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.98, 0.11, 1.98),
      new THREE.MeshStandardMaterial({ color: 0x33383b, roughness: 0.97 }),
      MAP_WIDTH * MAP_HEIGHT,
    );
    this.roads.count = 0;
    this.roads.receiveShadow = true;
    this.scene.add(this.roads);

    this.roadDashes = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.07, 0.022, 0.56),
      new THREE.MeshStandardMaterial({ color: 0xe6e4d8, roughness: 0.65 }),
      MAP_WIDTH * MAP_HEIGHT,
    );
    this.roadDashes.count = 0;
    this.scene.add(this.roadDashes);

    this.roadEdges = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.05, 0.022, 1.98),
      new THREE.MeshStandardMaterial({ color: 0xcfd4cf, roughness: 0.7 }),
      MAP_WIDTH * MAP_HEIGHT * 2,
    );
    this.roadEdges.count = 0;
    this.scene.add(this.roadEdges);

    // Andenes: pavimento casi rasante junto al filo del lote.
    this.roadSidewalks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.34, 0.045, 1.98),
      new THREE.MeshStandardMaterial({ color: 0xb5b0a1, roughness: 0.95 }),
      MAP_WIDTH * MAP_HEIGHT * 2,
    );
    this.roadSidewalks.count = 0;
    this.scene.add(this.roadSidewalks);

    // Puntos de cruce: franjas longitudinales paralelas al flujo — la
    // cebra colombiana — cuatro por paso más una línea de pare transversal.
    this.roadCrossings = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.14, 0.022, 0.78),
      new THREE.MeshStandardMaterial({ color: 0xe8e8e0, roughness: 0.7 }),
      MAP_WIDTH * MAP_HEIGHT * 10,
    );
    this.roadCrossings.count = 0;
    this.scene.add(this.roadCrossings);

    // Esquinas de andén en las intersecciones.
    this.roadCornerPads = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.26, 0.05, 0.26),
      new THREE.MeshStandardMaterial({ color: 0xa9a497, roughness: 0.9 }),
      MAP_WIDTH * MAP_HEIGHT * 4,
    );
    this.roadCornerPads.count = 0;
    this.scene.add(this.roadCornerPads);

    this.bridgeDecks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.06, 0.09, 1.06),
      new THREE.MeshStandardMaterial({ color: 0x3a3f42, roughness: 0.95 }),
      MAP_WIDTH * MAP_HEIGHT,
    );
    this.bridgeDecks.count = 0;
    this.bridgeDecks.receiveShadow = true;
    this.scene.add(this.bridgeDecks);

    // Barandas del puente (van a los bordes del tablero).
    this.bridgeRails = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.06, 0.16, 0.07),
      new THREE.MeshStandardMaterial({ color: 0xbdb7a6, roughness: 0.85 }),
      MAP_WIDTH * MAP_HEIGHT * 2,
    );
    this.bridgeRails.count = 0;
    this.bridgeRails.castShadow = true;
    this.scene.add(this.bridgeRails);

    // Pilotes hundiéndose en el cauce.
    this.bridgePiers = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.26, 0.32, 1.1, 8),
      new THREE.MeshStandardMaterial({ color: 0x8f8a7c, roughness: 0.9 }),
      MAP_WIDTH * MAP_HEIGHT,
    );
    this.bridgePiers.count = 0;
    this.scene.add(this.bridgePiers);

    // Pájaro minimalista: dos triángulos en V — a esta escala el aleteo
    // lo sugiere el vaivén vertical, no la geometría.
    this.birds = new THREE.InstancedMesh(
      new THREE.ConeGeometry(0.16, 0.5, 3),
      new THREE.MeshStandardMaterial({ color: 0x2c3134, roughness: 0.9 }),
      15,
    );
    this.birds.count = 0;
    this.scene.add(this.birds);
    for (let flock = 0; flock < 3; flock += 1) {
      for (let member = 0; member < 5; member += 1) {
        this.flocks.push({
          x: -8 - flock * 14 - member * 1.2,
          z: 8 + flock * 16 + member * 0.8,
          y: 14 + flock * 2.5 + (member % 2) * 0.6,
          speed: 2.2 + flock * 0.35,
          phase: member * 1.1 + flock * 2,
          dir: 1,
        });
      }
    }

    // Bocanada de humo: esfera suave translúcida — instanciada y reciclada.
    this.smoke = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.22, 6, 5),
      new THREE.MeshStandardMaterial({
        color: 0xc8c4bc, transparent: true, opacity: 0.42,
        roughness: 1, depthWrite: false,
      }),
      160,
    );
    this.smoke.count = 0;
    this.scene.add(this.smoke);

    this.ghost = new THREE.Mesh(
      new THREE.BoxGeometry(1, 0.16, 1),
      new THREE.MeshBasicMaterial({ color: 0x77e095, transparent: true, opacity: 0.52, depthWrite: false }),
    );
    this.ghost.visible = false;
    this.scene.add(this.ghost);

    // Trazo vial clic-clic: banda de losetas del tramo propuesto y marca
    // del punto de origen ya fijado.
    this.ghostPath = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ color: 0x77e095, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.ghostPath.renderOrder = 4;
    this.ghostPath.visible = false;
    this.scene.add(this.ghostPath);

    this.anchorMarker = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 0.1, 0.62),
      new THREE.MeshBasicMaterial({ color: 0xffd36a, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    this.anchorMarker.renderOrder = 5;
    this.anchorMarker.visible = false;
    this.scene.add(this.anchorMarker);

    this.selection = new THREE.Mesh(
      new THREE.RingGeometry(0.8, 1, 48),
      new THREE.MeshBasicMaterial({ color: 0xffd36a, side: THREE.DoubleSide, depthTest: false }),
    );
    this.selection.rotation.x = -Math.PI / 2;
    this.selection.renderOrder = 10;
    this.selection.visible = false;
    this.scene.add(this.selection);

    this.routeLines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x7de4e4, transparent: true, opacity: 0.75, depthTest: false }),
    );
    this.routeLines.renderOrder = 9;
    this.scene.add(this.routeLines);

    // Peatones: cilindro alto + cabeza esférica, diversidad por color.
    this.pedBodies = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.08, 0.1, 0.36, 8),
      new THREE.MeshStandardMaterial({ roughness: 0.85 }),
      MAX_PEDESTRIANS,
    );
    this.pedBodies.count = 0;
    // Con count=0 en el primer render, three cachea un boundingSphere vacío
    // y el mesh queda descartado por el frustum para siempre: sin culling.
    this.pedBodies.frustumCulled = false;
    this.pedBodies.castShadow = true;
    this.scene.add(this.pedBodies);

    this.pedHeads = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.085, 8, 6),
      new THREE.MeshStandardMaterial({ roughness: 0.55 }),
      MAX_PEDESTRIANS,
    );
    this.pedHeads.count = 0;
    this.pedHeads.frustumCulled = false;
    this.pedHeads.castShadow = true;
    this.scene.add(this.pedHeads);

    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.updateCamera();
  }

  private sun!: THREE.DirectionalLight;
  private hemi!: THREE.HemisphereLight;
  private skyColor = new THREE.Color(0xa8c5bd);
  private river!: THREE.Mesh;
  private riverClock = 0;

  private addLighting(): void {
    this.hemi = new THREE.HemisphereLight(0xe8f1df, 0x425044, 2.1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffedcd, 3.1);
    this.sun.position.set(28, 65, 18);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -48;
    this.sun.shadow.camera.right = 48;
    this.sun.shadow.camera.top = 48;
    this.sun.shadow.camera.bottom = -48;
    this.sun.shadow.camera.far = 160;
    this.sun.shadow.bias = -0.00035;
    this.scene.add(this.sun);
  }

  /* El valle respira con la hora de la simulación: el sol sale por el
     oriente a las 6, cruza el cenit y cae a las 18; la noche es azul
     y quieta. Todo se interpola por fotograma — sin saltos. */
  private updateDayNight(): void {
    const hour = this.simulation.state.tick % 24;
    // Recorrido solar: 0 en el amanecer (6h), 1 en el ocaso (18h).
    const dayT = (hour - 6) / 12;
    const isDay = dayT >= 0 && dayT <= 1;
    const elevation = isDay ? Math.sin(dayT * Math.PI) : 0;

    // Sol: arco oriente→occidente; de noche baja la intensidad a luna.
    const sunAngle = dayT * Math.PI;
    const sx = 28 + Math.cos(sunAngle) * 55;
    const sy = Math.max(14, 14 + elevation * 55);
    this.sun.position.set(sx, sy, 18 + Math.sin(sunAngle * 0.7) * 10);
    const dayStrength = 0.35 + elevation * 2.9;
    this.sun.intensity = isDay ? dayStrength : 0.35;
    if (!isDay) {
      this.sun.color.setHex(0x9fb8e8); // luna fría
    } else if (dayT < 0.15 || dayT > 0.85) {
      this.sun.color.setHex(0xffb877); // oro de amanecer y ocaso
    } else {
      this.sun.color.setHex(0xffedcd);
    }

    // Hemisferio: la noche no es negra, es azul y quieta.
    this.hemi.intensity = isDay ? 1.4 + elevation * 0.8 : 0.55;

    // Cielo y niebla: verde-agua de día, brasa al ocaso, azul profundo
    // de noche. La transición se concentra en los bordes del día.
    const dusk = isDay ? Math.max(0, 1 - Math.abs(dayT - 0.5) * 2) : 0;
    const edge = isDay ? 1 - dusk : 0; // 1 en amanecer/ocaso
    const day = new THREE.Color(0xa8c5bd);
    const ember = new THREE.Color(0xcf9060);
    const night = new THREE.Color(0x18222e);
    this.skyColor.copy(day);
    if (edge > 0.3) this.skyColor.lerp(ember, (edge - 0.3) * 0.9);
    if (!isDay) this.skyColor.copy(night);
    else if (elevation < 0.25) this.skyColor.lerp(night, Math.max(0, 0.25 - elevation) * 2);
    this.scene.background = this.skyColor;
    if (this.scene.fog) (this.scene.fog as THREE.Fog).color.copy(this.skyColor);
  }

  private createTerrain(): THREE.Mesh {
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    for (let z = 0; z <= MAP_HEIGHT; z += 1) {
      for (let x = 0; x <= MAP_WIDTH; x += 1) {
        positions.push(x, vertexHeight(x, z), z);
        colors.push(1, 1, 1);
      }
    }
    for (let z = 0; z < MAP_HEIGHT; z += 1) {
      for (let x = 0; x < MAP_WIDTH; x += 1) {
        const a = z * (MAP_WIDTH + 1) + x;
        const b = a + 1;
        const c = a + MAP_WIDTH + 1;
        const d = c + 1;
        if ((x + z) % 2 === 0) indices.push(a, c, b, b, c, d);
        else indices.push(a, c, d, a, d, b);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      vertexColors: true, flatShading: true, roughness: 1,
    }));
    mesh.receiveShadow = true;
    this.updateTerrainColors(mesh);
    return mesh;
  }

  /** Cobertura de personal por loseta: ratio presentes/plazas; -1 = detenido. */
  private employmentCoverage(): Map<number, number> {
    const map = new Map<number, number>();
    for (const building of this.simulation.state.buildings) {
      const definition = BUILDINGS[building.type];
      if (!definition.jobs) continue;
      const dims = dimsFor(definition, building.facing ?? 0);
      const ratio = building.status !== 'active' ? -1
        : Math.min(1, building.workers.filter((id) =>
          this.simulation.state.citizens[id - 1]?.activity === 'work').length / definition.jobs);
      for (let dz = 0; dz < dims.depth; dz += 1) {
        for (let dx = 0; dx < dims.width; dx += 1) {
          const tx = building.x + dx;
          const tz = building.z + dz;
          if (tx < MAP_WIDTH && tz < MAP_HEIGHT) map.set(tz * MAP_WIDTH + tx, ratio);
        }
      }
    }
    return map;
  }

  /** Camiones que ocupan cada loseta de la red vial en este instante. */
  private trafficDensity(): Map<number, number> {
    const map = new Map<number, number>();
    for (const vehicle of this.simulation.state.vehicles)
      map.set(vehicle.location, (map.get(vehicle.location) ?? 0) + 1);
    return map;
  }

  private updateTerrainColors(mesh = this.terrain): void {
    const attribute = mesh.geometry.getAttribute('color') as THREE.BufferAttribute;
    const color = new THREE.Color();
    const employment = this.overlay === 'empleo' ? this.employmentCoverage() : null;
    const traffic = this.overlay === 'trafico' ? this.trafficDensity() : null;
    const roadSet = traffic ? new Set(this.simulation.state.roads) : null;
    for (let z = 0; z <= MAP_HEIGHT; z += 1) {
      for (let x = 0; x <= MAP_WIDTH; x += 1) {
        const vertex = z * (MAP_WIDTH + 1) + x;
        const tileIndexHere = Math.min(MAP_HEIGHT - 1, z) * MAP_WIDTH + Math.min(MAP_WIDTH - 1, x);
        const tile = VALLEY_MAP.tiles[tileIndexHere];
        if (this.overlay === 'empleo' && employment) {
          const coverage = employment.get(tileIndexHere);
          if (coverage === undefined) color.copy(TERRAIN_COLORS[tile.terrain]).multiplyScalar(0.5);
          else if (coverage < 0) color.setHex(0x5c6470);   // edificio detenido
          else color.setHSL(0.02 + coverage * 0.34, 0.66, 0.4);
          if (!tile.buildable) color.multiplyScalar(0.6);
        } else if (this.overlay === 'trafico' && traffic && roadSet) {
          if (roadSet.has(tileIndexHere)) {
            const heat = Math.min(1, (traffic.get(tileIndexHere) ?? 0) / 4);
            color.setHSL(0.04, 0.12 + heat * 0.78, 0.3 + heat * 0.24);
          } else color.copy(TERRAIN_COLORS[tile.terrain]).multiplyScalar(0.5);
          if (!tile.buildable) color.multiplyScalar(0.7);
        } else if (this.overlay === 'fertility') {
          color.setHSL(0.02 + tile.fertility * 0.31, 0.72, 0.34 + tile.fertility * 0.16);
          if (!tile.buildable) color.multiplyScalar(0.55);
        } else if (this.overlay === 'elevation') {
          const elevation = Math.min(1, tile.height / 3);
          color.setHSL(0.31 - elevation * 0.2, 0.46, 0.27 + elevation * 0.42);
          if (!tile.buildable) color.multiplyScalar(0.58);
        } else if (this.overlay === 'zoning') {
          const zone = this.simulation.state.zoning[
            Math.min(MAP_HEIGHT - 1, z) * MAP_WIDTH + Math.min(MAP_WIDTH - 1, x)];
          if (zone) {
            color.setHex(ZONE_COLORS[zone]);
            color.lerp(TERRAIN_COLORS[tile.terrain], 0.22);
          } else {
            color.copy(TERRAIN_COLORS[tile.terrain]).multiplyScalar(0.68);
          }
          if (!tile.buildable) color.multiplyScalar(0.6);
        } else {
          color.copy(TERRAIN_COLORS[tile.terrain]);
          if (tile.terrain === 'mountain') {
            // Pisos térmicos andinos: falda baja = bosque seco tropical,
            // media ladera = bosque oscuro, cresta alta = páramo.
            if (tile.height < 1.4) color.setHex(0x6f7a48);
            else if (tile.height < 2.3) color.setHex(0x49684d);
            else color.setHex(0x8f8a76);
          }
          const variation = 0.94 + ((x * 13 + z * 7) % 9) * 0.012;
          color.multiplyScalar(variation);
        }
        attribute.setXYZ(vertex, color.r, color.g, color.b);
      }
    }
    attribute.needsUpdate = true;
  }

  private createRiver(): THREE.Mesh {
    const positions: number[] = [];
    const indices: number[] = [];
    for (let z = 0; z < MAP_HEIGHT; z += 1) {
      const x = VALLEY_MAP.river[z].x + 0.5;
      positions.push(x - 1.95, 0.1, z, x + 1.95, 0.1, z);
      if (z < MAP_HEIGHT - 1) {
        const a = z * 2;
        indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: 0x4f9aa5, roughness: 0.28, metalness: 0.05, transparent: true, opacity: 0.9,
      side: THREE.DoubleSide,
    }));
  }

  private createVegetation(): void {
    const locations: Array<{ x: number; y: number; z: number; scale: number; tile: number;
      kind: 'forest' | 'dry' | 'cloud' }> = [];
    for (const tile of VALLEY_MAP.tiles) {
      // Regla del valle: el bosque seco tropical cubre las faldas; el
      // bosque oscuro trepa la media ladera; solo el páramo queda despejado.
      let kind: 'forest' | 'dry' | 'cloud' | null = null;
      if (tile.terrain === 'forest') kind = 'forest';
      else if (tile.terrain === 'mountain') {
        if (tile.height < 1.4) kind = 'dry';
        else if (tile.height < 2.3) kind = 'cloud';
      }
      if (!kind) continue;
      const limite = kind === 'forest' ? 5 : kind === 'dry' ? 5 : 7;
      if ((tile.index * 37) % 11 > limite) continue;
      const jitterX = (((tile.index * 71) % 100) / 100 - 0.5) * 0.55;
      const jitterZ = (((tile.index * 43) % 100) / 100 - 0.5) * 0.55;
      locations.push({
        x: tile.x + 0.5 + jitterX, y: tile.height, z: tile.z + 0.5 + jitterZ,
        scale: 0.75 + ((tile.index * 19) % 40) / 100, tile: tile.index, kind,
      });
    }
    const trunks = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.08, 0.12, 0.8, 5),
      new THREE.MeshStandardMaterial({ color: 0x644b35 }), locations.length,
    );
    const crowns = new THREE.InstancedMesh(
      new THREE.ConeGeometry(0.48, 1.55, 7),
      new THREE.MeshStandardMaterial({ color: 0x365c3d, roughness: 1 }), locations.length,
    );
    const matrix = new THREE.Matrix4();
    const crownColor = new THREE.Color();
    const CROWN_TONES = { forest: 0x365c3d, dry: 0x6d7c3c, cloud: 0x2c4a38 };
    locations.forEach((location, index) => {
      matrix.compose(
        new THREE.Vector3(location.x, location.y + 0.4 * location.scale, location.z),
        new THREE.Quaternion(), new THREE.Vector3(location.scale, location.scale, location.scale),
      );
      trunks.setMatrixAt(index, matrix);
      matrix.compose(
        new THREE.Vector3(location.x, location.y + 1.35 * location.scale, location.z),
        new THREE.Quaternion(), new THREE.Vector3(location.scale, location.scale, location.scale),
      );
      crowns.setMatrixAt(index, matrix);
      crowns.setColorAt(index, crownColor.setHex(CROWN_TONES[location.kind]));
    });
    trunks.castShadow = true;
    crowns.castShadow = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    this.vegetation = { trunks, crowns, locations };
    this.scene.add(trunks, crowns);
  }

  private syncVegetation(): void {
    if (!this.vegetation) return;
    const signature = `${this.simulation.state.roads.length}:${this.simulation.state.buildings.map((building) => building.id).join(',')}`;
    if (signature === this.vegetationSignature) return;
    this.vegetationSignature = signature;

    const cleared = new Set(this.simulation.state.roads);
    for (const building of this.simulation.state.buildings) {
      const definition = BUILDINGS[building.type];
      const dims = dimsFor(definition, building.facing ?? 0);
      for (let dz = -1; dz <= dims.depth; dz += 1) {
        for (let dx = -1; dx <= dims.width; dx += 1) {
          const x = building.x + dx;
          const z = building.z + dz;
          if (x >= 0 && z >= 0 && x < MAP_WIDTH && z < MAP_HEIGHT) cleared.add(tileIndex(x, z));
        }
      }
    }

    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    this.vegetation.locations.forEach((location, index) => {
      const scale = cleared.has(location.tile) ? 0 : location.scale;
      matrix.compose(
        new THREE.Vector3(location.x, location.y + 0.4 * location.scale, location.z),
        quaternion, new THREE.Vector3(scale, scale, scale),
      );
      this.vegetation?.trunks.setMatrixAt(index, matrix);
      matrix.compose(
        new THREE.Vector3(location.x, location.y + 1.35 * location.scale, location.z),
        quaternion, new THREE.Vector3(scale, scale, scale),
      );
      this.vegetation?.crowns.setMatrixAt(index, matrix);
    });
    this.vegetation.trunks.instanceMatrix.needsUpdate = true;
    this.vegetation.crowns.instanceMatrix.needsUpdate = true;
  }

  private createGateway(): void {
    const group = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({ color: 0xe3cf9c });
    // Arco a horcajadas sobre la vía de salida oeste (corredor z=28),
    // justo al lado del gateway; cada pilar se planta en su terreno.
    const gx = VALLEY_MAP.gateway.x + 0.5;
    const gz = VALLEY_MAP.gateway.z + 0.5;
    let beamY = Infinity;
    for (const z of [gz - 1.7, gz + 1.7]) {
      const ground = tileHeight(Math.floor(gx), Math.floor(z));
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.6, 0.45), material);
      pillar.position.set(gx, ground + 1.62, z);
      pillar.castShadow = true;
      group.add(pillar);
      beamY = Math.min(beamY, ground + 3.3);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.45, 4), material);
    beam.position.set(gx, beamY, gz);
    group.add(beam);
    const label = makeLabel('BUENAVENTURA  ←');
    label.position.set(gx + 0.05, beamY + 1.15, gz);
    group.add(label);
    this.scene.add(group);

    const north = makeLabel('BOGOTÁ · MEDELLÍN  ↑');
    north.position.set(VALLEY_MAP.north.x, tileHeight(VALLEY_MAP.north.x, VALLEY_MAP.north.z) + 4, VALLEY_MAP.north.z + 0.5);
    this.scene.add(north);
    const south = makeLabel('POPAYÁN · PASTO · QUITO  ↓');
    south.position.set(VALLEY_MAP.south.x, tileHeight(VALLEY_MAP.south.x, VALLEY_MAP.south.z) + 4, VALLEY_MAP.south.z + 0.5);
    this.scene.add(south);
  }

  private buildingHeight(type: Building['type']): number {
    if (type === 'house') return 1.15;
    if (type === 'maizeFarm' || type === 'sugarcaneFarm' || type === 'coffeeFarm') return 0.18;
    if (type === 'sugarMill') return 2.35;
    if (type === 'admin') return 1.9;
    if (type === 'market') return 1.3;
    if (type === 'roadTerminal' || type === 'transportDepot') return 1.35;
    if (type === 'cattleRanch') return 1.6;
    return 1.7;
  }

  // Retiro frontal: el cuerpo de la obra retrocede ~0.3 desde su acceso,
  // dejando un jardín delantero libre frente al andén.
  private buildingOffset(building: Building, dims: { width: number; depth: number }): { ox: number; oz: number } {
    if (building.access === null) return { ox: 0, oz: 0 };
    const access = tileCoordinates(building.access);
    const dx = access.x + 0.5 - (building.x + dims.width / 2);
    const dz = access.z + 0.5 - (building.z + dims.depth / 2);
    const len = Math.hypot(dx, dz) || 1;
    return { ox: (-dx / len) * 0.3, oz: (-dz / len) * 0.3 };
  }

  private createBuilding(building: Building): THREE.Group {
    const definition = BUILDINGS[building.type];
    const group = new THREE.Group();
    const height = this.buildingHeight(building.type);
    const ground = tileHeight(building.x, building.z);
    const dims = dimsFor(definition, building.facing ?? 0);
    const off = this.buildingOffset(building, dims);
    group.position.set(building.x + dims.width / 2 + off.ox, ground + 0.04,
      building.z + dims.depth / 2 + off.oz);
    group.rotation.y = -(building.facing ?? 0) * (Math.PI / 2);
    group.userData.ground = ground;

    // La estructura va en un subgrupo sobre la plancha; los cultivos
    // siembran directo en tierra y no llevan losa.
    let structure: THREE.Object3D = group;
    const addBox = (w: number, h: number, d: number, color: number, x: number, y: number, z: number, shadow = true): THREE.Mesh => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.85 }));
      mesh.position.set(x, y, z);
      if (shadow) mesh.castShadow = true;
      structure.add(mesh);
      return mesh;
    };
    const addCylinder = (r: number, h: number, color: number, x: number, y: number, z: number): THREE.Mesh => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.15, h, 8), new THREE.MeshStandardMaterial({ color, roughness: 0.8 }));
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      structure.add(mesh);
      return mesh;
    };

    if (!definition.farm) {
      // Plancha de concreto al ras del andén (coronación ≈ terreno + 0.29):
      // toda obra urbana arranca por ella en la animación de construcción.
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(dims.width + 0.08, 0.25, dims.depth + 0.08),
        new THREE.MeshStandardMaterial({ color: 0xa9a497, roughness: 0.92 }),
      );
      slab.position.y = 0.125;
      slab.receiveShadow = true;
      slab.userData.slab = true;
      group.add(slab);
      const upper = new THREE.Group();
      upper.position.y = 0.25;
      group.add(upper);
      group.userData.structure = upper;
      structure = upper;
    }

    if (definition.farm) {
      addBox(definition.width * 0.92, 0.15, definition.depth * 0.92, 0x755e3d, 0, 0.08, 0, false);
      for (let row = -2; row <= 2; row += 1) {
        addBox(definition.width * 0.78, 0.25, 0.18, definition.color, 0, 0.26, row * 0.42, false);
      }
      addBox(1.1, 0.7, 0.8, 0x8a6a42, 0, 0.45, -definition.depth * 0.32);
      const shedRoof = addBox(1.2, 0.12, 0.9, 0x5f4630, 0, 0.82, -definition.depth * 0.32, false);
      shedRoof.rotation.x = -0.28;
    } else {
      const body = addBox(definition.width * 0.78, height, definition.depth * 0.76, definition.color, 0, height / 2, 0);
      body.receiveShadow = true;
      body.userData.body = true;

      const frontZ = definition.depth * 0.38 + 0.02;
      const type = building.type;

      if (type === 'house' || type === 'admin' || type === 'market' || type === 'cattleRanch') {
        const roof = new THREE.Mesh(
          new THREE.ConeGeometry(Math.max(definition.width, definition.depth) * 0.58, 0.65, 4),
          new THREE.MeshStandardMaterial({ color: type === 'admin' ? 0x506d5c : type === 'market' ? 0xb0413a : 0x8a4d3b }),
        );
        roof.position.y = height + 0.3;
        roof.rotation.y = Math.PI / 4;
        roof.castShadow = true;
        roof.userData.roof = true;
        group.add(roof);
      }

      if (type === 'house') {
        addBox(0.3, 0.55, 0.06, 0x5a4630, 0, 0.28, frontZ);
        addBox(0.22, 0.22, 0.05, 0xd8e0d2, -0.42, 0.58, frontZ);
        addBox(0.22, 0.22, 0.05, 0xd8e0d2, 0.42, 0.58, frontZ);
        addBox(0.14, 0.42, 0.14, 0x6c5a4a, 0.65, height + 0.42, -0.35);
        for (const fenceX of [-0.8, -0.2, 0.4, 1]) {
          addBox(0.06, 0.3, 0.06, 0x8a6f4c, fenceX, 0.15, definition.depth * 0.48, false);
        }
      } else if (type === 'admin') {
        for (const columnX of [-0.75, -0.25, 0.25, 0.75]) addCylinder(0.08, height, 0xefe0b8, columnX, height / 2, frontZ);
        addBox(definition.width * 0.5, height * 0.45, definition.depth * 0.42, 0xdccda6, 0, height + height * 0.25, -0.1);
        addBox(0.05, height + 1.4, 0.05, 0x5c6a5c, 1.1, (height + 1.4) / 2 + 0.2, 0);
        addBox(0.7, 0.35, 0.04, 0x4f7a5c, 1.45, height + 1.15, 0);
        addCylinder(0.16, 0.34, 0x8ba5b4, 1.1, height + 1.62, 0);
      } else if (type === 'market') {
        for (let stripe = -1; stripe <= 1; stripe += 1) {
          addBox(definition.width * 0.76, 0.18, 0.5, stripe % 2 === 0 ? 0xd7c9a2 : 0xb0413a, 0, height + 0.16, frontZ + stripe * 0.55);
        }
        addBox(0.35, 0.28, 0.35, 0x8f5f37, -0.75, 0.14, definition.depth * 0.16);
        addBox(0.28, 0.22, 0.28, 0x9c6f42, 0.8, 0.11, definition.depth * 0.2);
      } else if (type === 'constructionOffice') {
        addCylinder(0.07, height + 2.1, 0xd6a74c, 0, (height + 2.1) / 2 + 0.2, -definition.depth * 0.2);
        addBox(1.6, 0.12, 0.12, 0xd6a74c, 0.6, height + 2, -definition.depth * 0.2, false);
        addBox(0.3, 0.25, 0.25, 0x8a6a42, 0.6, height + 1.7, -definition.depth * 0.2);
        addBox(0.4, 0.18, 0.4, 0x7d643c, -0.95, 0.09, frontZ);
        addCylinder(0.05, 0.5, 0x8b7a52, -1.1, 0.25, definition.depth * 0.2);
      } else if (type === 'transportDepot') {
        addBox(0.7, 0.75, 0.06, 0x3c4c54, -0.6, 0.38, frontZ);
        addBox(0.7, 0.75, 0.06, 0x3c4c54, 0.6, 0.38, frontZ);
        addBox(definition.width * 0.82, 0.1, definition.depth * 0.82, 0x535f5c, 0, height + 0.05, 0, false);
        addBox(0.26, 0.42, 0.2, 0xb24c3f, 1.15, 0.21, -definition.depth * 0.18);
        addCylinder(0.07, 0.34, 0x8c9297, 1.15, 0.52, -definition.depth * 0.18);
      } else if (type === 'warehouse') {
        addBox(1.4, height * 0.72, 0.06, 0x4c584a, 0, height * 0.36, frontZ);
        addCylinder(0.12, 0.6, 0x87917e, -0.8, height + 0.3, -definition.depth * 0.2);
        addBox(definition.width * 0.82, 0.12, definition.depth * 0.82, 0x5f6a5c, 0, height + 0.06, 0, false);
        for (let vent = -1; vent <= 1; vent += 1) {
          addBox(0.24, 0.1, 0.24, 0x8d987f, vent * 0.7, height + 0.18, -definition.depth * 0.25, false);
        }
      } else if (type === 'cattleRanch') {
        for (const [fx, fz] of [[-0.9, 0.9], [-0.9, -0.9], [0.9, 0.9], [0.9, -0.9]]) {
          addBox(0.08, 0.5, 0.08, 0x9b7a4e, fx, 0.25, fz, false);
        }
        addBox(1.15, 0.7, 0.85, 0x8b5f3d, 0, 0.4, -definition.depth * 0.26);
        addBox(1.28, 0.12, 0.95, 0x6d4a31, 0, 0.79, -definition.depth * 0.26);
      } else if (type === 'roadTerminal') {
        addBox(0.12, 2.6, 0.12, 0x4a5c62, -1.1, 1.3, -definition.depth * 0.2);
        addBox(0.12, 2.6, 0.12, 0x4a5c62, 1.1, 1.3, -definition.depth * 0.2);
        addBox(2.4, 0.14, 0.14, 0x4a5c62, 0, 2.6, -definition.depth * 0.2, false);
        addBox(0.55, 0.55, 0.55, 0x8c3a2e, -0.7, 0.28, -definition.depth * 0.1, false);
        addBox(0.55, 0.55, 0.55, 0x3a6b7c, 0.1, 0.28, -definition.depth * 0.05, false);
        addBox(0.85, 0.55, 0.65, 0xd9cda8, 1.35, 0.28, definition.depth * 0.18);
        addBox(0.95, 0.1, 0.75, 0x6f7a68, 1.35, 0.58, definition.depth * 0.18, false);
      } else if (type === 'sugarMill') {
        addCylinder(0.2, height + 1.15, 0x6e6a60, definition.width * 0.28, (height + 1.15) / 2 + 0.1, definition.depth * 0.2);
        addBox(0.75, 0.55, 0.6, 0x7b7367, -definition.width * 0.25, height * 0.28, -definition.depth * 0.12);
        addBox(0.12, height * 0.72, 0.4, 0x5d6257, -definition.width * 0.02, height * 0.45, definition.depth * 0.15, false);
        for (let pipe = 0; pipe < 3; pipe += 1) {
          addCylinder(0.05, 0.65, 0x8a8578, -0.55 + pipe * 0.22, height + 0.3, -definition.depth * 0.3);
        }
      } else if (type === 'sawmill') {
        addCylinder(0.16, height + 0.55, 0x6e6a60, definition.width * 0.28, (height + 0.55) / 2 + 0.1, definition.depth * 0.18);
        for (let log = 0; log < 3; log += 1) {
          addCylinder(0.16, 0.9, 0x8a613d, -definition.width * 0.3, 0.16, -definition.depth * 0.2 + log * 0.28);
        }
        addBox(0.7, 0.1, 0.7, 0x54584b, -definition.width * 0.3, 0.42, -definition.depth * 0.06, false);
        addBox(0.1, 0.5, 0.1, 0xb8b1a2, definition.width * 0.12, height + 0.25, -definition.depth * 0.2);
      } else if (type === 'coffeeProcessor') {
        addCylinder(0.24, height + 0.85, 0x777066, definition.width * 0.27, (height + 0.85) / 2 + 0.1, definition.depth * 0.18);
        addBox(1.15, 0.12, 0.75, 0x8b6c55, -definition.width * 0.2, 0.12, -definition.depth * 0.2, false);
        addBox(0.95, 0.09, 0.55, 0x6d5540, -definition.width * 0.2, 0.24, -definition.depth * 0.05, false);
        addCylinder(0.14, 0.45, 0x9a8a6d, -0.95, height + 0.22, -definition.depth * 0.3);
      } else if (type === 'dairy') {
        for (const tankX of [-0.85, -0.35, 0.15]) {
          addCylinder(0.21, 0.72, 0xd7d3c3, tankX, height + 0.36, -definition.depth * 0.22);
        }
        addBox(0.8, 0.12, 0.5, 0x6f7a68, 0.75, height + 0.08, -definition.depth * 0.25, false);
        addBox(0.32, 0.28, 0.22, 0xb24c3f, 1.1, 0.16, definition.depth * 0.18);
      }
    }
    // Muelle de despacho/descarga en edificios que mueven mercancía,
    // abierto hacia la loseta de acceso (su puerta mira a la vía).
    const handlesGoods = definition.category === 'produccion' || definition.category === 'comercio'
      || building.type === 'market' || building.type === 'transportDepot';
    if (handlesGoods && building.access !== null) {
      const access = tileCoordinates(building.access);
      const dxw = access.x + 0.5 - (building.x + dims.width / 2);
      const dzw = access.z + 0.5 - (building.z + dims.depth / 2);
      const dw = Math.hypot(dxw, dzw) || 1;
      const rot = group.rotation.y;
      const lx = (dxw / dw) * Math.cos(rot) - (dzw / dw) * Math.sin(rot);
      const lz = (dxw / dw) * Math.sin(rot) + (dzw / dw) * Math.cos(rot);
      const useX = Math.abs(lx) >= Math.abs(lz);
      const sx = useX ? Math.sign(lx) : 0;
      const sz = useX ? 0 : Math.sign(lz);
      const face = useX ? (definition.width * 0.78) / 2 : (definition.depth * 0.76) / 2;
      const plane = useX ? Math.PI / 2 : 0;
      const apron = addBox(1.15, 0.05, 0.75, 0x8f8d84,
        sx * (face + 0.42), 0.045, sz * (face + 0.42), false);
      apron.rotation.y = plane;
      if (definition.farm) {
        addBox(0.32, 0.24, 0.32, 0x8a6a42,
          sx * (face + 0.3) + (useX ? 0 : 0.34), 0.2,
          sz * (face + 0.3) + (useX ? 0.34 : 0), false);
        addBox(0.26, 0.2, 0.26, 0xa07a48,
          sx * (face + 0.52), 0.16, sz * (face + 0.52), false);
      } else {
        const shutter = addBox(0.95, 0.78, 0.1, 0x2e3438,
          sx * (face + 0.02), 0.44, sz * (face + 0.02));
        shutter.rotation.y = plane;
        const lintel = addBox(1.1, 0.14, 0.16, 0xb9b3a4,
          sx * (face + 0.04), 0.9, sz * (face + 0.04), false);
        lintel.rotation.y = plane;
      }
    }
    this.scene.add(group);
    this.buildingGroups.set(building.id, group);
    return group;
  }

  private createVehicle(vehicle: Vehicle): THREE.Group {
    const group = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.52, 0.38, 0.9),
      new THREE.MeshStandardMaterial({ color: 0xd9b44c, roughness: 0.7 }),
    );
    body.position.y = 0.32;
    body.userData.cargoBody = true;
    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.42, 0.38),
      new THREE.MeshStandardMaterial({ color: 0x3f6f79 }),
    );
    cabin.position.set(0, 0.38, 0.53);
    body.castShadow = true;
    cabin.castShadow = true;
    group.add(body, cabin);
    group.scale.setScalar(0.85);
    group.userData.vehicleId = vehicle.id;
    this.scene.add(group);
    this.vehicleGroups.set(vehicle.id, group);
    return group;
  }

  private syncBuildings(): void {
    const ids = new Set(this.simulation.state.buildings.map((building) => building.id));
    for (const [id, group] of this.buildingGroups) {
      if (!ids.has(id)) {
        this.scene.remove(group);
        this.buildingGroups.delete(id);
      }
    }
    for (const building of this.simulation.state.buildings) {
      const group = this.buildingGroups.get(building.id) ?? this.createBuilding(building);
      const definition = BUILDINGS[building.type];
      const progress = building.status === 'blueprint'
        ? Math.max(0.12, building.construction / Math.max(1, definition.construction))
        : 1;
      const upper = group.userData.structure as THREE.Group | undefined;
      if (upper) {
        // Obra urbana: la plancha aparece entera y la estructura crece
        // desde su coronación.
        group.scale.y = 1;
        upper.scale.y = progress;
      } else {
        group.scale.y = progress;
      }
      group.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        const material = object.material as THREE.MeshStandardMaterial;
        material.transparent = building.status === 'blueprint';
        material.opacity = building.status === 'blueprint' ? 0.52 : 1;
        if (building.status === 'disabled') material.color.setHex(0x696b67);
        else if (object.userData.body) material.color.setHex(definition.color);
      });
    }

  }

  private syncSelection(): void {
    const selected = this.simulation.state.buildings.find((building) => building.id === this.selectedId);
    if (selected) {
      const definition = BUILDINGS[selected.type];
      const dims = dimsFor(definition, selected.facing ?? 0);
      const selOff = this.buildingOffset(selected, dims);
      this.selection.position.set(
        selected.x + dims.width / 2 + selOff.ox,
        tileHeight(selected.x, selected.z) + 0.22,
        selected.z + dims.depth / 2 + selOff.oz,
      );
      this.selection.scale.setScalar(Math.max(definition.width, definition.depth) * 0.72);
      this.selection.visible = true;
      return;
    }
    const group = this.selectedVehicleId === null ? undefined : this.vehicleGroups.get(this.selectedVehicleId);
    if (group) {
      this.selection.position.set(group.position.x, group.position.y + 0.05, group.position.z);
      this.selection.scale.setScalar(0.9);
      this.selection.visible = true;
      return;
    }
    this.selection.visible = false;
  }

  private syncLogicOverlay(): void {
    if (this.overlay !== 'empleo' && this.overlay !== 'trafico') return;
    if (this.logicTick === this.simulation.state.tick) return;
    this.logicTick = this.simulation.state.tick;
    this.updateTerrainColors();
  }

  private syncVehicles(deltaSeconds: number): void {
    const ids = new Set(this.simulation.state.vehicles.map((vehicle) => vehicle.id));
    for (const [id, group] of this.vehicleGroups) {
      if (!ids.has(id)) {
        this.scene.remove(group);
        this.vehicleGroups.delete(id);
        this.vehicleVisuals.delete(id);
        this.parkedVisuals.delete(id);
      }
    }

    // Un tick de simulación dura 500 ms a ×1; el camión recorre 4 casillas por hora.
    // El movimiento visual avanza por fotograma, no por tick, para no saltar entre nodos.
    const tilesPerSecond = 8 * this.simulation.state.speed;
    for (const vehicle of this.simulation.state.vehicles) {
      const group = this.vehicleGroups.get(vehicle.id) ?? this.createVehicle(vehicle);
      const moving = (vehicle.activity === 'toPickup' || vehicle.activity === 'toDelivery' || vehicle.activity === 'returning')
        && vehicle.route.path.length > 1;

      let x: number;
      let z: number;
      let y: number;
      if (moving) {
        this.parkedVisuals.delete(vehicle.id);
        let visual = this.vehicleVisuals.get(vehicle.id);
        if (!visual || visual.path !== vehicle.route.path) {
          visual = {
            path: vehicle.route.path,
            segment: vehicle.route.segment,
            progress: vehicle.route.progress,
            rotation: group.rotation.y,
          };
          this.vehicleVisuals.set(vehicle.id, visual);
        }

        visual.progress += tilesPerSecond * deltaSeconds;
        while (visual.progress >= 1 && visual.segment < visual.path.length - 1) {
          visual.progress -= 1;
          visual.segment += 1;
        }
        if (visual.segment >= visual.path.length - 1) visual.progress = Math.min(visual.progress, 1);

        const current = tileCoordinates(visual.path[visual.segment]);
        const nextIndex = visual.path[visual.segment + 1];
        const next = nextIndex === undefined ? current : tileCoordinates(nextIndex);
        const progress = nextIndex === undefined ? 1 : visual.progress;
        const directionX = next.x - current.x;
        const directionZ = next.z - current.z;
        const lane = laneOffset(directionX, directionZ);
        x = current.x + 0.5 + directionX * progress + lane.x;
        z = current.z + 0.5 + directionZ * progress + lane.z;
        y = this.rideHeight(current.x, current.z) * (1 - progress)
          + this.rideHeight(next.x, next.z) * progress;

        const targetRotation = directionX === 0 && directionZ === 0
          ? visual.rotation
          : Math.atan2(directionX, directionZ);
        visual.rotation = lerpAngle(visual.rotation, targetRotation, Math.min(1, deltaSeconds * 9));
        group.rotation.y = visual.rotation;
      } else {
        this.vehicleVisuals.delete(vehicle.id);
        const current = tileCoordinates(vehicle.location);
        x = current.x + 0.5;
        z = current.z + 0.5;
        y = this.rideHeight(current.x, current.z);
        // Acoplamiento: el camión entra al muelle de la obra que le dio
        // acceso, tirando hacia la fachada y girando a mirar la puerta.
        const served = this.simulation.state.buildings.find(
          (candidate) => candidate.access === vehicle.location);
        if (served) {
          const servedDims = dimsFor(BUILDINGS[served.type], served.facing ?? 0);
          const dockOff = this.buildingOffset(served, servedDims);
          const cx = served.x + servedDims.width / 2 + dockOff.ox;
          const cz = served.z + servedDims.depth / 2 + dockOff.oz;
          const dx = cx - x;
          const dz = cz - z;
          const gap = Math.hypot(dx, dz) || 1;
          let park = this.parkedVisuals.get(vehicle.id);
          if (!park) { park = { t: 0 }; this.parkedVisuals.set(vehicle.id, park); }
          park.t = Math.min(1, park.t + deltaSeconds * 1.4);
          const ease = park.t * (2 - park.t);
          const pull = Math.max(0, (gap - 0.42) / gap) * ease;
          x += dx * pull;
          z += dz * pull;
          group.rotation.y = lerpAngle(group.rotation.y, Math.atan2(dx, dz),
            Math.min(1, deltaSeconds * 6));
        } else {
          this.parkedVisuals.delete(vehicle.id);
        }
      }

      group.position.set(x, y + 0.19, z);
      group.traverse((object) => {
        if (object instanceof THREE.Mesh && object.userData.cargoBody) {
          (object.material as THREE.MeshStandardMaterial).color.setHex(vehicle.cargo ? 0xd9b44c : 0x8d938c);
        }
      });
    }
  }

  // Peatones caminando entre casa y empleo (actividad toWork/toHome).
  private syncPedestrians(deltaSeconds: number): void {
    const matrix = new THREE.Matrix4();
    const citizens = this.simulation.state.citizens;
    // La sim avanza 4 losetas por tick (500 ms a ×1): el visual reproduce
    // el mismo desplazamiento por fotograma para no saltar entre nodos.
    const tilesPerSecond = 8 * this.simulation.state.speed;
    this.pedClock += deltaSeconds;
    const active = new Set<number>();
    let count = 0;
    for (const citizen of citizens) {
      if (count >= MAX_PEDESTRIANS) break;
      if (citizen.activity !== 'toWork' && citizen.activity !== 'toHome') continue;
      const path = citizen.route.path;
      if (path.length < 2) continue;
      active.add(citizen.id);

      let visual = this.pedVisuals.get(citizen.id);
      if (!visual || visual.path !== path) {
        visual = {
          path,
          segment: citizen.route.segment,
          progress: citizen.route.progress,
        };
        this.pedVisuals.set(citizen.id, visual);
      }
      // El tick también mueve al peatón: el visual nunca va por detrás
      // de la posición real que dejó la simulación.
      if (visual.segment < citizen.route.segment
        || (visual.segment === citizen.route.segment && visual.progress < citizen.route.progress)) {
        visual.segment = citizen.route.segment;
        visual.progress = citizen.route.progress;
      }
      // Ritmo propio por ciudadano (0.82x-1.12x segun id): a velocidad
      // uniforme los peatones caminan en pelotones eternos — al solaparse,
      // colores distintos en el mismo punto se leen como un peaton que
      // cambia de color. La sincronia hacia adelante con la sim se conserva.
      visual.progress += tilesPerSecond * deltaSeconds * (0.82 + (citizen.id % 7) * 0.05);
      while (visual.progress >= 1 && visual.segment < path.length - 1) {
        visual.progress -= 1;
        visual.segment += 1;
      }
      if (visual.segment >= path.length - 1) visual.progress = Math.min(visual.progress, 1);

      const seg = Math.min(visual.segment, path.length - 2);
      const a = tileCoordinates(path[seg]);
      const b = tileCoordinates(path[seg + 1]);
      const t = visual.progress;
      let x = a.x + 0.5 + (b.x - a.x) * t;
      let z = a.z + 0.5 + (b.z - a.z) * t;
      // Lado derecho del sentido de marcha = acera derecha.
      // El ancho de acera se reparte en 5 carriles según el ciudadano:
      // con un carril único los peatones caminaban unos dentro de otros
      // y los colores solapados se leían como un solo punto cambiante.
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const laneWidth = 0.55 + (citizen.id % 5) * 0.11;
      x += (-dz / len) * laneWidth;
      z += (dx / len) * laneWidth;
      const y = this.rideHeight(Math.floor(x), Math.floor(z)) + 0.19;
      const bob = Math.sin(this.pedClock * 9 + citizen.id * 13) * 0.02;
      const shade = citizen.id % PED_SHIRTS.length;
      matrix.identity().setPosition(x, y + 0.18 + bob, z);
      this.pedBodies.setMatrixAt(count, matrix);
      this.pedBodies.setColorAt(count, new THREE.Color(PED_SHIRTS[shade]));
      matrix.identity().setPosition(x, y + 0.42 + bob, z);
      this.pedHeads.setMatrixAt(count, matrix);
      this.pedHeads.setColorAt(count, new THREE.Color(PED_SKIN[citizen.id % PED_SKIN.length]));
      count += 1;
    }
    for (const id of this.pedVisuals.keys()) if (!active.has(id)) this.pedVisuals.delete(id);
    this.pedBodies.count = count;
    this.pedBodies.instanceMatrix.needsUpdate = true;
    if (this.pedBodies.instanceColor) this.pedBodies.instanceColor.needsUpdate = true;
    this.pedHeads.count = count;
    this.pedHeads.instanceMatrix.needsUpdate = true;
    if (this.pedHeads.instanceColor) this.pedHeads.instanceColor.needsUpdate = true;
  }

  // Altura de rodadura: sobre el tablero del puente, no del agua.
  private rideHeight(x: number, z: number): number {
    const riverDistance = Math.abs(x - VALLEY_MAP.river[z].x);
    if (riverDistance <= 2.4) {
      return Math.max(0.42, tileHeight(x, z) + 0.2) + 0.055
        + 0.3 * Math.max(0, 1 - riverDistance / 2.4);
    }
    return tileHeight(x, z);
  }

  private syncZoning(): void {
    if (this.overlay !== 'zoning') return;
    const signature = JSON.stringify(this.simulation.state.zoning);
    if (signature === this.zoningSignature) return;
    this.zoningSignature = signature;
    this.updateTerrainColors();
  }

  private syncRoads(): void {
    if (this.roadSignature === this.simulation.state.roads.length) return;
    this.roadSignature = this.simulation.state.roads.length;
    const matrix = new THREE.Matrix4();
    const markMatrix = new THREE.Matrix4();
    const bridgeMatrix = new THREE.Matrix4();
    const rotX = new THREE.Matrix4().makeRotationY(Math.PI / 2);
    const asphalt = new THREE.Color();
    const set = new Set(this.simulation.state.roads);
    const isJunction = (ti: number): boolean => {
      const { x: jx, z: jz } = tileCoordinates(ti);
      let degree = 0;
      if (jx > 0 && set.has(ti - 1)) degree += 1;
      if (jx < MAP_WIDTH - 1 && set.has(ti + 1)) degree += 1;
      if (jz > 0 && set.has(ti - MAP_WIDTH)) degree += 1;
      if (jz < MAP_HEIGHT - 1 && set.has(ti + MAP_WIDTH)) degree += 1;
      return degree >= 3;
    };
    // Un sector vial peinado a brochazos encadena cruces contiguos; la
    // señalización (cebras) solo se pinta al llegar a un cruce aislado.
    const isIsolatedJunction = (ti: number): boolean =>
      isJunction(ti) && ![ti - 1, ti + 1, ti - MAP_WIDTH, ti + MAP_WIDTH]
        .some((n) => set.has(n) && isJunction(n));
    let dashCount = 0;
    let edgeCount = 0;
    let sidewalkCount = 0;
    let cornerCount = 0;
    let crossingCount = 0;
    let bridgeCount = 0;
    let railCount = 0;
    let pierCount = 0;
    this.simulation.state.roads.forEach((index, instance) => {
      const { x, z } = tileCoordinates(index);
      const isBridge = Math.abs(x - VALLEY_MAP.river[z].x) <= 2.4;
      const height = isBridge ? Math.max(0.42, tileHeight(x, z) + 0.2) : tileHeight(x, z) + 0.1;
      matrix.makeTranslation(x + 0.5, height, z + 0.5);
      this.roads.setMatrixAt(instance, matrix);
      // variación sutil de asfalto por loseta (rompe el look de bloque)
      this.roads.setColorAt(instance, asphalt.setHex(0x33383b)
        .offsetHSL(0, 0, (((x * 7 + z * 13) % 7) - 3) * 0.008));

      const hX = set.has(index - 1) || set.has(index + 1);
      const hZ = set.has(index - MAP_WIDTH) || set.has(index + MAP_WIDTH);

      if (isBridge) {
        // Tablero arqueado: cada loseta se inclina siguiendo la pendiente
        // del arco — no una escalera de losas planas sino un lomo continuo.
        const archAt = (tx: number): number =>
          0.3 * Math.max(0, 1 - Math.abs(tx - VALLEY_MAP.river[z].x) / 2.4);
        const arch = archAt(x);
        const alongZ = hZ && !hX;
        const slope = alongZ
          ? (archAt(x) - archAt(x)) // el puente del valle cruza en X; Z queda plano
          : (archAt(x + 1) - archAt(x - 1)) / 2;
        const tilt = alongZ ? 0 : Math.atan(slope);
        const deckY = height + 0.02 + arch;

        const tiltZ = new THREE.Matrix4().makeRotationZ(tilt);
        bridgeMatrix.makeTranslation(x + 0.5, deckY, z + 0.5).multiply(tiltZ);
        this.bridgeDecks.setMatrixAt(bridgeCount, bridgeMatrix);
        bridgeCount += 1;

        // Marcas viales continuas sobre el tablero: el puente no interrumpe
        // la demarcación — centro discontinuo y bordes, inclinados igual.
        const markTilt = new THREE.Matrix4().makeRotationZ(tilt);
        if (!alongZ) {
          markMatrix.makeTranslation(x + 0.5, deckY + 0.055, z + 0.5).multiply(markTilt);
          markMatrix.multiply(rotX);
          this.roadDashes.setMatrixAt(dashCount, markMatrix);
          dashCount += 1;
          for (const side of [-0.54, 0.54]) {
            markMatrix.makeTranslation(x + 0.5, deckY + 0.055, z + 0.5 + side).multiply(markTilt);
            markMatrix.multiply(rotX);
            this.roadEdges.setMatrixAt(edgeCount, markMatrix);
            edgeCount += 1;
          }
          // Andenes peatonales dentro de las barandas.
          for (const side of [-0.78, 0.78]) {
            markMatrix.makeTranslation(x + 0.5, deckY + 0.09, z + 0.5 + side).multiply(markTilt);
            markMatrix.multiply(rotX);
            this.roadSidewalks.setMatrixAt(sidewalkCount, markMatrix);
            sidewalkCount += 1;
          }
        }

        // Baranda tipo poste + riel: el riel corre continuo a lo largo del
        // borde y los postes marcan el ritmo — no un muro macizo.
        for (const side of [-0.94, 0.94]) {
          const px = alongZ ? x + 0.5 + side : x + 0.5;
          const pz = alongZ ? z + 0.5 : z + 0.5 + side;
          bridgeMatrix.makeTranslation(px, deckY + 0.3, pz).multiply(tiltZ);
          if (alongZ) bridgeMatrix.multiply(rotX);
          this.bridgeRails.setMatrixAt(railCount, bridgeMatrix);
          railCount += 1;
          // Postes en los extremos de cada loseta.
          for (const end of [-0.42, 0.42]) {
            const ex = alongZ ? px : x + 0.5 + end;
            const ez = alongZ ? z + 0.5 + end : pz;
            const endArch = alongZ ? arch : archAt(x + end * 2);
            bridgeMatrix.makeTranslation(ex, deckY + 0.02 + (endArch - arch) + 0.17, ez);
            bridgeMatrix.multiply(new THREE.Matrix4().makeScale(0.12, 1, 0.12));
            this.bridgePiers.setMatrixAt(pierCount, bridgeMatrix);
            pierCount += 1;
          }
        }

        // Bent de pilotes solo bajo el cauce profundo — no en cada loseta.
        if (Math.abs(x - VALLEY_MAP.river[z].x) <= 1.2) {
          bridgeMatrix.makeTranslation(x + 0.5, height - 0.3, z + 0.5)
            .multiply(new THREE.Matrix4().makeScale(1.7, 1, 1.7));
          this.bridgePiers.setMatrixAt(pierCount, bridgeMatrix);
          pierCount += 1;
        }
        return;
      }

      // Orientación por vecinos: recto X/Z pinta marcas; cruces y
      // curvas se dejan limpios como una intersección real.
      if (hX && hZ) {
        // Esquineras solo donde la esquina es exterior al cruce: los dos
        // brazos que la flanquean existen y la diagonal no es vía (así un
        // sector de cruces contiguos queda limpio en vez de un mar de pads).
        if (isJunction(index)) {
          for (const [ox, oz] of [[-0.95, -0.95], [0.95, -0.95], [-0.95, 0.95], [0.95, 0.95]]) {
            const sx = Math.sign(ox);
            const sz = Math.sign(oz);
            if (!set.has(index + sx) || !set.has(index + sz * MAP_WIDTH)
              || set.has(index + sx + sz * MAP_WIDTH)) continue;
            markMatrix.identity().setPosition(x + 0.5 + ox, height + 0.165, z + 0.5 + oz);
            this.roadCornerPads.setMatrixAt(cornerCount, markMatrix);
            cornerCount += 1;
          }
        }
        return;
      }
      const alongX = hX && !hZ;
      const markY = height + 0.075;

      markMatrix.identity().setPosition(x + 0.5, markY, z + 0.5);
      if (alongX) markMatrix.multiply(rotX);
      this.roadDashes.setMatrixAt(dashCount, markMatrix);
      dashCount += 1;

      // Las líneas de borde y los andenes miden casi 2 unidades: se dejan
      // entrar a la loseta vecina solo si esta sigue recta en el mismo eje.
      // En cruces, curvas y callejones se cortan en el propio borde.
      const continues = (ni: number): boolean => {
        if (ni < 0 || !set.has(ni)) return false;
        const nX = set.has(ni - 1) || set.has(ni + 1);
        const nZ = set.has(ni - MAP_WIDTH) || set.has(ni + MAP_WIDTH);
        return alongX ? (nX && !nZ) : (nZ && !nX);
      };
      const negNi = alongX ? (x > 0 ? index - 1 : -1) : (z > 0 ? index - MAP_WIDTH : -1);
      const posNi = alongX ? (x < MAP_WIDTH - 1 ? index + 1 : -1) : (z < MAP_HEIGHT - 1 ? index + MAP_WIDTH : -1);
      const negEnd = continues(negNi) ? 0.99 : 0.5;
      const posEnd = continues(posNi) ? 0.99 : 0.5;
      const shift = (posEnd - negEnd) / 2;
      const spanMatrix = new THREE.Matrix4().makeScale(1, 1, (negEnd + posEnd) / 1.98);

      for (const side of [-0.54, 0.54]) {
        const px = alongX ? x + 0.5 + shift : x + 0.5 + side;
        const pz = alongX ? z + 0.5 + side : z + 0.5 + shift;
        markMatrix.identity().setPosition(px, markY, pz);
        if (alongX) markMatrix.multiply(rotX);
        markMatrix.multiply(spanMatrix);
        this.roadEdges.setMatrixAt(edgeCount, markMatrix);
        edgeCount += 1;
      }

      // Andenes elevados sobre el borde de la losa vial (solo tramos rectos):
      // quedan dentro de la sección de vía y no entran al lote del edificio.
      for (const side of [-0.78, 0.78]) {
        const px = alongX ? x + 0.5 + shift : x + 0.5 + side;
        const pz = alongX ? z + 0.5 + side : z + 0.5 + shift;
        markMatrix.identity().setPosition(px, height + 0.165, pz);
        if (alongX) markMatrix.multiply(rotX);
        markMatrix.multiply(spanMatrix);
        this.roadSidewalks.setMatrixAt(sidewalkCount, markMatrix);
        sidewalkCount += 1;
      }

      // Cebras colombianas: franjas longitudinales paralelas al flujo
      // vehicular, repartidas a lo ancho del paso peatonal, más la línea
      // de pare transversal que las antecede. Solo al llegar a un cruce
      // aislado — un sector peinado a brochazos no se llena de cebras.
      const ahead = alongX
        ? [[x > 0 ? index - 1 : -1, -1], [x < MAP_WIDTH - 1 ? index + 1 : -1, 1]]
        : [[z > 0 ? index - MAP_WIDTH : -1, -1], [z < MAP_HEIGHT - 1 ? index + MAP_WIDTH : -1, 1]];
      for (const [ni, dir] of ahead) {
        if (ni < 0 || !set.has(ni) || !isIsolatedJunction(ni)) continue;
        // Cuatro franjas repartidas en el ancho, en el tercio del acceso.
        for (const across of [-0.42, -0.14, 0.14, 0.42]) {
          const along = dir * 0.45;
          const px = alongX ? x + 0.5 + along : x + 0.5 + across;
          const pz = alongX ? z + 0.5 + across : z + 0.5 + along;
          markMatrix.identity().setPosition(px, markY, pz);
          if (alongX) markMatrix.multiply(rotX);
          this.roadCrossings.setMatrixAt(crossingCount, markMatrix);
          crossingCount += 1;
        }
        // Línea de pare: transversal, un paso antes de las franjas.
        {
          const along = dir * 0.24;
          const px = alongX ? x + 0.5 + along : x + 0.5;
          const pz = alongX ? z + 0.5 : z + 0.5 + along;
          markMatrix.identity().setPosition(px, markY, pz);
          // La línea de pare es transversal al flujo: la pieza nace
          // alargada en Z, correcta para vía en X; se rota para vía en Z.
          if (!alongX) markMatrix.multiply(rotX);
          this.roadCrossings.setMatrixAt(crossingCount, markMatrix);
          crossingCount += 1;
        }
      }
    });
    this.roads.count = this.simulation.state.roads.length;
    this.roads.instanceMatrix.needsUpdate = true;
    if (this.roads.instanceColor) this.roads.instanceColor.needsUpdate = true;
    this.roadDashes.count = dashCount;
    this.roadDashes.instanceMatrix.needsUpdate = true;
    this.roadEdges.count = edgeCount;
    this.roadEdges.instanceMatrix.needsUpdate = true;
    this.roadSidewalks.count = sidewalkCount;
    this.roadSidewalks.instanceMatrix.needsUpdate = true;
    this.roadCrossings.count = crossingCount;
    this.roadCrossings.instanceMatrix.needsUpdate = true;
    this.roadCornerPads.count = cornerCount;
    this.roadCornerPads.instanceMatrix.needsUpdate = true;
    this.bridgeRails.count = railCount;
    this.bridgeRails.instanceMatrix.needsUpdate = true;
    this.bridgePiers.count = pierCount;
    this.bridgePiers.instanceMatrix.needsUpdate = true;
    this.bridgeDecks.count = bridgeCount;
    this.bridgeDecks.instanceMatrix.needsUpdate = true;
    this.carveTerrain();
  }

  /* Baja los vértices del terreno adyacentes a carreteras para que la
     pendiente nunca tape la losa. Solo corre al cambiar la red vial. */
  private carveTerrain(): void {
    const pos = this.terrain.geometry.getAttribute('position') as THREE.BufferAttribute;
    const roadSet = new Set(this.simulation.state.roads);
    for (let vz = 0; vz <= MAP_HEIGHT; vz += 1) {
      for (let vx = 0; vx <= MAP_WIDTH; vx += 1) {
        let minTop = Infinity;
        for (const [dx, dz] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
          const tx = vx + dx;
          const tz = vz + dz;
          if (tx < 0 || tz < 0 || tx >= MAP_WIDTH || tz >= MAP_HEIGHT) continue;
          if (!roadSet.has(tz * MAP_WIDTH + tx)) continue;
          if (Math.abs(tx - VALLEY_MAP.river[tz].x) <= 2.6) continue;  // puente: no cavar
          minTop = Math.min(minTop, tileHeight(tx, tz) + 0.18);
        }
        if (minTop === Infinity) continue;
        const vi = vz * (MAP_WIDTH + 1) + vx;
        if (pos.getY(vi) > minTop) pos.setY(vi, minTop);
      }
    }
    pos.needsUpdate = true;
    this.terrain.geometry.computeVertexNormals();
  }

  /* Chimeneas vivas: las plantas manufactureras con obreros presentes
     emiten bocanadas que suben, se expanden y se desvanecen al oeste —
     la brisa del valle sopla de la cordillera al río. */
  private syncSmoke(deltaSeconds: number): void {
    const SMOKE_TYPES = new Set([
      'sugarMill', 'panelaMill', 'sawmill', 'coffeeProcessor',
      'coffeeRoaster', 'confectionery', 'fruitProcessor', 'dairy',
    ]);
    this.smokeClock += deltaSeconds;
    // Emisión pausada: una bocanada por planta cada ~1.4 segundos de reloj.
    if (this.smokeClock > 1.4) {
      this.smokeClock = 0;
      for (const building of this.simulation.state.buildings) {
        if (!SMOKE_TYPES.has(building.type) || building.status !== 'active') continue;
        if (building.workers.length === 0) continue;
        if (this.smokePuffs.length >= 150) break;
        // Un poco de azar por edificio: no todas las chimeneas a la vez.
        if ((building.id + Math.floor(this.simulation.state.tick / 5)) % 3 !== 0) continue;
        this.smokePuffs.push({
          x: building.x + 0.5 + ((building.id % 3) - 1) * 0.3,
          y: tileHeight(building.x, building.z) + 1.6,
          z: building.z + 0.5,
          age: 0, life: 3.5 + (building.id % 4) * 0.4,
          drift: 0.5 + (building.id % 5) * 0.12,
        });
      }
    }
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    let count = 0;
    for (let i = this.smokePuffs.length - 1; i >= 0; i -= 1) {
      const puff = this.smokePuffs[i];
      puff.age += deltaSeconds;
      if (puff.age >= puff.life) {
        this.smokePuffs.splice(i, 1);
        continue;
      }
      const t = puff.age / puff.life;
      puff.y += deltaSeconds * 0.55;
      puff.x -= deltaSeconds * puff.drift * 0.3; // brisa al oeste
      const scale = 0.5 + t * 1.6;
      matrix.makeScale(scale, scale * 0.8, scale);
      matrix.setPosition(puff.x, puff.y, puff.z);
      this.smoke.setMatrixAt(count, matrix);
      // Se desvanece al subir — la opacidad por instancia va en el color.
      this.smoke.setColorAt(count, color.setScalar(1 - t * 0.55));
      count += 1;
    }
    this.smoke.count = count;
    this.smoke.instanceMatrix.needsUpdate = true;
    if (this.smoke.instanceColor) this.smoke.instanceColor.needsUpdate = true;
  }

  /* El río no es una lámina muerta: las olas viajan aguas abajo en los
     vértices y el agua respira con un brillo que cambia con la corriente.
     112 vértices — costo despreciable por fotograma. */
  private syncRiver(deltaSeconds: number): void {
    this.riverClock += deltaSeconds;
    const positions = this.river.geometry.getAttribute('position') as THREE.BufferAttribute;
    const t = this.riverClock;
    for (let i = 0; i < positions.count; i += 1) {
      const z = positions.getZ(i);
      const x = positions.getX(i);
      positions.setY(i, 0.1 + Math.sin(z * 1.7 - t * 2.2 + x * 0.8) * 0.045
        + Math.sin(z * 0.6 - t * 1.1) * 0.03);
    }
    positions.needsUpdate = true;
    this.river.geometry.computeVertexNormals();
    // La corriente brilla y se apaga — como el sol picando el agua.
    const material = this.river.material as THREE.MeshStandardMaterial;
    material.opacity = 0.86 + Math.sin(t * 0.9) * 0.06;
  }

  /* Bandadas cruzando el valle: trayectoria con vaivén senoidal,
     se reciclan al salir por el borde oriental. Solo vuelan de día —
     como los pájaros de verdad. */
  private syncBirds(deltaSeconds: number): void {
    const hour = this.simulation.state.tick % 24;
    const daytime = hour >= 6 && hour < 19;
    const matrix = new THREE.Matrix4();
    const rotZ = new THREE.Matrix4();
    let count = 0;
    if (daytime) {
      for (const bird of this.flocks) {
        bird.x += bird.speed * deltaSeconds * bird.dir;
        const wobble = Math.sin(bird.x * 0.35 + bird.phase);
        const flap = Math.sin(bird.x * 2.2 + bird.phase * 3);
        const y = bird.y + wobble * 1.6 + flap * 0.15;
        const z = bird.z + Math.sin(bird.x * 0.1 + bird.phase) * 3;
        if (bird.x > MAP_WIDTH + 12) {
          bird.x = -10 - Math.random() * 20;
          bird.z = 6 + Math.random() * 40;
        }
        matrix.makeRotationX(Math.PI / 2);
        rotZ.makeRotationZ(flap * 0.5);
        matrix.multiply(rotZ);
        matrix.setPosition(bird.x, y, z);
        this.birds.setMatrixAt(count, matrix);
        count += 1;
      }
    }
    this.birds.count = count;
    this.birds.instanceMatrix.needsUpdate = true;
  }

  private syncRouteLines(): void {
    if (this.overlay !== 'logistics') {
      this.routeLines.visible = false;
      return;
    }
    this.routeLines.visible = true;
    if (this.routeTick === this.simulation.state.tick) return;
    this.routeTick = this.simulation.state.tick;
    const points: number[] = [];
    for (const vehicle of this.simulation.state.vehicles) {
      const path = vehicle.route.path;
      for (let index = Math.max(0, vehicle.route.segment); index < path.length - 1; index += 1) {
        const a = tileCoordinates(path[index]);
        const b = tileCoordinates(path[index + 1]);
        points.push(a.x + 0.5, tileHeight(a.x, a.z) + 0.42, a.z + 0.5);
        points.push(b.x + 0.5, tileHeight(b.x, b.z) + 0.42, b.z + 0.5);
      }
    }
    this.routeLines.geometry.dispose();
    this.routeLines.geometry = new THREE.BufferGeometry();
    this.routeLines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  }

  private updateCamera(): void {
    const aspect = Math.max(0.2, this.container.clientWidth / Math.max(1, this.container.clientHeight));
    this.camera.left = -this.viewSize * aspect / 2;
    this.camera.right = this.viewSize * aspect / 2;
    this.camera.top = this.viewSize / 2;
    this.camera.bottom = -this.viewSize / 2;
    this.camera.updateProjectionMatrix();
    const distance = 72;
    this.camera.position.set(
      this.target.x + Math.cos(this.yaw) * distance,
      58,
      this.target.z + Math.sin(this.yaw) * distance,
    );
    this.camera.lookAt(this.target.x, this.target.y, this.target.z);
  }

  private resize(): void {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.updateCamera();
  }

  private tileFromEvent(event: PointerEvent): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const intersection = this.raycaster.intersectObject(this.terrain, false)[0];
    if (!intersection) return null;
    const x = Math.floor(intersection.point.x);
    const z = Math.floor(intersection.point.z);
    if (x < 0 || z < 0 || x >= MAP_WIDTH || z >= MAP_HEIGHT) return null;
    return z * MAP_WIDTH + x;
  }

  /** Banda de losetas del tramo propuesto (una cara plana por loseta). */
  private drawGhostPath(tiles: number[], colorHex: number): void {
    const positions: number[] = [];
    const indices: number[] = [];
    tiles.forEach((ti, i) => {
      const { x, z } = tileCoordinates(ti);
      const y = tileHeight(x, z) + 0.24;
      const base = i * 4;
      positions.push(
        x + 0.14, y, z + 0.14, x + 0.86, y, z + 0.14,
        x + 0.86, y, z + 0.86, x + 0.14, y, z + 0.86,
      );
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    this.ghostPath.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    this.ghostPath.geometry = geometry;
    (this.ghostPath.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    this.ghostPath.visible = true;
  }

  private updateGhost(index: number | null): void {
    this.hoveredTile = index;
    this.ghostPath.visible = false;
    if (index === null || !this.tool) {
      this.ghost.visible = false;
      if (!this.tool) this.handlers.onHover('');
      return;
    }
    const { x, z } = tileCoordinates(index);
    let width = 1;
    let depth = 1;
    let valid = VALLEY_MAP.tiles[index].buildable && this.simulation.buildingAt(index) === null;
    let message = valid ? 'Carretera: clic en el punto de origen' : 'Terreno no válido';
    if (this.tool.kind === 'building') {
      const definition = BUILDINGS[this.tool.type];
      const dims = dimsFor(definition, this.facing);
      width = dims.width;
      depth = dims.depth;
      const validation = this.simulation.validatePlacement(this.tool.type, x, z, this.facing);
      valid = validation.ok;
      message = validation.ok ? `${definition.name} · $${definition.cost}` : validation.message;
    } else if (this.tool.kind === 'zone') {
      const validation = this.simulation.zoneValidation(index, this.tool.zone);
      valid = validation.ok;
      message = valid
        ? (this.tool.zone ? `Uso «${ZONE_NAMES[this.tool.zone]}»` : 'Retirar uso del suelo')
        : validation.message;
    } else if (this.roadAnchor !== null) {
      // Segundo clic: previsualiza el tramo completo origen→cursor.
      const origin = tileCoordinates(this.roadAnchor);
      const preview = this.simulation.previewRoadPath(origin.x, origin.z, x, z);
      this.drawGhostPath(preview.tiles, preview.ok ? 0x77e095 : 0xe46e64);
      this.ghost.visible = false;
      this.handlers.onHover(preview.message);
      return;
    } else {
      // El ancla puede caer sobre vía existente (conectar tramos).
      valid = true;
    }
    this.ghost.visible = true;
    this.ghost.scale.set(width, 1, depth);
    this.ghost.position.set(x + width / 2, tileHeight(x, z) + 0.2, z + depth / 2);
    (this.ghost.material as THREE.MeshBasicMaterial).color.setHex(
      valid
        ? (this.tool?.kind === 'zone' && this.tool.zone ? ZONE_COLORS[this.tool.zone] : 0x77e095)
        : 0xe46e64);
    this.handlers.onHover(message);
  }

  /** Dedos/punteros activos — la base del pinch táctil. */
  private activePointers = new Map<number, { x: number; y: number }>();
  /** Distancia inicial del pinch para calcular el zoom. */
  private pinchStart = 0;
  private pinchViewSize = 0;

  private onPointerDown = (event: PointerEvent): void => {
    this.renderer.domElement.setPointerCapture(event.pointerId);
    this.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.activePointers.size === 2) {
      // Dos dedos: cancela el arrastre simple y arranca el pinch.
      const [a, b] = [...this.activePointers.values()];
      this.pinchStart = Math.hypot(a.x - b.x, a.y - b.y);
      this.pinchViewSize = this.viewSize;
      this.drag = null;
      return;
    }
    this.drag = {
      button: event.button, x: event.clientX, y: event.clientY,
      targetX: this.target.x, targetZ: this.target.z, yaw: this.yaw, moved: false,
    };
    // Táctil sin herramienta: un dedo arrastra la cámara — no hay
    // botón derecho en un teléfono.
    if (event.pointerType === 'touch' && !this.tool) this.drag.button = 2;
    if (event.button === 0 && this.tool?.kind === 'zone') {
      const index = this.tileFromEvent(event);
      if (index !== null) {
        const { x, z } = tileCoordinates(index);
        this.handlers.onZone(x, z);
        this.lastRoadTile = index;
      }
    }
  };

  private onPointerMove = (event: PointerEvent): void => {
    const index = this.tileFromEvent(event);
    this.updateGhost(index);
    if (this.activePointers.has(event.pointerId)) {
      this.activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    }
    // Pinch: la razón de distancias escala el zoom; el punto medio arrastra.
    if (this.activePointers.size === 2 && this.pinchStart > 0) {
      const [a, b] = [...this.activePointers.values()];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance > 0) {
        this.viewSize = Math.max(16, Math.min(78, this.pinchViewSize * (this.pinchStart / distance)));
        this.updateCamera();
      }
      return;
    }
    if (!this.drag) return;
    const dx = event.clientX - this.drag.x;
    const dy = event.clientY - this.drag.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;

    if (this.drag.button === 2) {
      const scale = this.viewSize / Math.max(1, this.container.clientHeight);
      const target = calculateDragPan(
        { x: this.drag.targetX, z: this.drag.targetZ },
        dx, dy, this.yaw, scale,
      );
      this.target.x = target.x;
      this.target.z = target.z;
      this.target.x = Math.max(0, Math.min(MAP_WIDTH, this.target.x));
      this.target.z = Math.max(0, Math.min(MAP_HEIGHT, this.target.z));
      this.updateCamera();
    } else if (this.drag.button === 1) {
      this.yaw = this.drag.yaw + dx * 0.008;
      this.updateCamera();
    } else if (this.drag.button === 0 && this.tool?.kind === 'zone'
      && index !== null && index !== this.lastRoadTile) {
      const { x, z } = tileCoordinates(index);
      this.handlers.onZone(x, z);
      this.lastRoadTile = index;
    }
  };

  /** Primer camión bajo el puntero (grupos con userData.vehicleId). */
  private vehicleFromEvent(event: PointerEvent): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    for (const hit of this.raycaster.intersectObjects([...this.vehicleGroups.values()], true)) {
      let object: THREE.Object3D | null = hit.object;
      while (object) {
        if (typeof object.userData.vehicleId === 'number') return object.userData.vehicleId;
        object = object.parent;
      }
    }
    return null;
  }

  private onPointerUp = (event: PointerEvent): void => {
    this.activePointers.delete(event.pointerId);
    if (this.activePointers.size < 2) this.pinchStart = 0;
    const drag = this.drag;
    this.drag = null;
    this.lastRoadTile = null;
    // En táctil el arrastre usa button=2 prestado: el tap real sigue siendo
    // button 0 original — se reconoce porque no hubo movimiento.
    const wasTouchTap = event.pointerType === 'touch' && drag && !drag.moved;
    if (!drag || (drag.button !== 0 && !wasTouchTap) || drag.moved) return;
    const index = this.tileFromEvent(event);
    if (index === null) return;
    const { x, z } = tileCoordinates(index);
    if (this.tool?.kind === 'building') this.handlers.onPlace(x, z);
    else if (this.tool?.kind === 'road') this.handlers.onRoad(x, z);
    else if (!this.tool) {
      const vehicleId = this.vehicleFromEvent(event);
      if (vehicleId !== null) this.handlers.onSelectVehicle(vehicleId);
      else {
        const buildingId = this.simulation.buildingAt(index);
        if (buildingId !== null) this.handlers.onSelect(buildingId);
        else this.handlers.onSelectTile(index);
      }
    }
  };

  private onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.viewSize = Math.max(16, Math.min(78, this.viewSize * (event.deltaY > 0 ? 1.09 : 0.92)));
    this.updateCamera();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    const key = event.key.toLowerCase();
    const cardinal: Record<string, [number, number]> = {
      arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0],
    };
    if (cardinal[key]) {
      event.preventDefault();
      this.target.x = Math.max(0, Math.min(MAP_WIDTH, this.target.x + cardinal[key][0]));
      this.target.z = Math.max(0, Math.min(MAP_HEIGHT, this.target.z + cardinal[key][1]));
      this.updateCamera();
      return;
    }
    if (key === 'q' || key === 'e') {
      this.yaw += key === 'q' ? -0.14 : 0.14;
      this.updateCamera();
      return;
    }
    const movement: Record<string, [number, number]> = {
      w: [-Math.cos(this.yaw), -Math.sin(this.yaw)],
      s: [Math.cos(this.yaw), Math.sin(this.yaw)],
      a: [Math.sin(this.yaw), -Math.cos(this.yaw)],
      d: [-Math.sin(this.yaw), Math.cos(this.yaw)],
    };
    const direction = movement[key];
    if (!direction) return;
    this.target.x = Math.max(0, Math.min(MAP_WIDTH, this.target.x + direction[0] * 2));
    this.target.z = Math.max(0, Math.min(MAP_HEIGHT, this.target.z + direction[1] * 2));
    this.updateCamera();
  };

  private bindEvents(): void {
    const canvas = this.renderer.domElement;
    // Sin esto el navegador convierte los arrastres en scroll de página
    // y el pinch en zoom del navegador — el mapa jamás recibe el gesto.
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointerleave', () => this.updateGhost(null));
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    window.addEventListener('keydown', this.onKeyDown);
  }

  setFacing(facing: number): void {
    this.facing = facing & 3;
    if (this.hoveredTile !== null) this.updateGhost(this.hoveredTile);
  }

  setTool(tool: BuildTool): void {
    this.tool = tool;
    this.renderer.domElement.style.cursor = tool ? 'crosshair' : 'default';
    this.updateGhost(this.hoveredTile);
  }

  setOverlay(overlay: MapOverlay): void {
    this.overlay = overlay;
    this.routeTick = -1;
    this.logicTick = -1;
    this.updateTerrainColors();
  }

  setRoadAnchor(index: number | null): void {
    this.roadAnchor = index;
    if (index === null) {
      this.anchorMarker.visible = false;
      this.ghostPath.visible = false;
    } else {
      const { x, z } = tileCoordinates(index);
      this.anchorMarker.position.set(x + 0.5, tileHeight(x, z) + 0.24, z + 0.5);
      this.anchorMarker.visible = true;
    }
    if (this.hoveredTile !== null) this.updateGhost(this.hoveredTile);
  }

  setSelected(id: number | null): void {
    this.selectedId = id;
  }

  setSelectedVehicle(id: number | null): void {
    this.selectedVehicleId = id;
  }

  resetDynamic(): void {
    for (const group of this.buildingGroups.values()) this.scene.remove(group);
    for (const group of this.vehicleGroups.values()) this.scene.remove(group);
    this.buildingGroups.clear();
    this.vehicleGroups.clear();
    this.roadSignature = -1;
    this.vegetationSignature = '';
    this.routeTick = -1;
    this.logicTick = -1;
    this.selectedId = null;
    this.selectedVehicleId = null;
    this.roadAnchor = null;
    this.anchorMarker.visible = false;
    this.ghostPath.visible = false;
    this.selection.visible = false;
  }

  render(deltaSeconds = 0): void {
    if ((window as any).__fx !== false) this.updateDayNight();
    this.syncRoads();
    this.syncZoning();
    this.syncBuildings();
    this.syncVegetation();
    this.syncVehicles(deltaSeconds);
    this.syncPedestrians(deltaSeconds);
    if ((window as any).__fx !== false) {
      this.syncSmoke(deltaSeconds);
      this.syncBirds(deltaSeconds);
      this.syncRiver(deltaSeconds);
    }
    this.syncRouteLines();
    this.syncLogicOverlay();
    this.syncSelection();
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.disposed = true;
    this.resizeObserver.disconnect();
    window.removeEventListener('keydown', this.onKeyDown);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
