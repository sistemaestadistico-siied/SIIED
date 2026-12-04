export const TICKS_PER_DAY = 24;

export type GoodId =
  | 'maize'
  | 'sugarcane'
  | 'sugar'
  | 'panela'
  | 'logs'
  | 'planks'
  | 'fertilizer'
  | 'coffeeBeans'
  | 'coffee'
  | 'roastedCoffee'
  | 'milk'
  | 'cheese'
  | 'sweets'
  | 'tropicalFruit'
  | 'fruitPulp';
export type Goods = Partial<Record<GoodId, number>>;

export type BuildingType =
  | 'admin'
  | 'house'
  | 'market'
  | 'constructionOffice'
  | 'transportDepot'
  | 'warehouse'
  | 'maizeFarm'
  | 'sugarcaneFarm'
  | 'loggingCamp'
  | 'sugarMill'
  | 'panelaMill'
  | 'sawmill'
  | 'coffeeFarm'
  | 'coffeeProcessor'
  | 'coffeeRoaster'
  | 'cattleRanch'
  | 'dairy'
  | 'confectionery'
  | 'fruitFarm'
  | 'fruitProcessor'
  | 'hotel'
  | 'restaurant'
  | 'cristoRey'
  | 'zoo'
  | 'theater'
  | 'roadTerminal';

export type TerrainType = 'meadow' | 'forest' | 'mountain' | 'water' | 'urban';
export type CitizenActivity = 'home' | 'toWork' | 'work' | 'toHome';
export type VehicleActivity = 'idle' | 'toPickup' | 'loading' | 'toDelivery' | 'unloading' | 'returning';

/** POT — usos del suelo clasificables por el jugador. */
export type Zone = 'residencial' | 'comercial' | 'industrial' | 'rural' | 'verde';
export type GameSpeed = 0 | 0.25 | 0.5 | 1 | 2 | 4;

export interface MapTile {
  index: number;
  x: number;
  z: number;
  height: number;
  fertility: number;
  terrain: TerrainType;
  buildable: boolean;
}

export interface ValleyMap {
  width: number;
  height: number;
  tiles: MapTile[];
  river: Array<{ x: number; z: number }>;
  gateway: { x: number; z: number };
  north: { x: number; z: number };
  south: { x: number; z: number };
}

export interface RouteState {
  path: number[];
  segment: number;
  progress: number;
}

export interface ProductionCycle {
  active: boolean;
  progress: number;
  fertilized: boolean;
}

export interface Building {
  id: number;
  type: BuildingType;
  x: number;
  z: number;
  facing: number;  // 0-3: giros de 90° aplicados al colocar
  status: 'blueprint' | 'active' | 'disabled';
  construction: number;
  workers: number[];
  inputs: Goods;
  outputs: Goods;
  reservedIn: Goods;
  reservedOut: Goods;
  cycle: ProductionCycle;
  budget: number;
  access: number | null;
  alert: string;
}

export interface Citizen {
  id: number;
  name: string;
  homeId: number | null;
  jobId: number | null;
  activity: CitizenActivity;
  location: number;
  destinationId: number | null;
  route: RouteState;
  food: number;
}

export interface Cargo {
  good: GoodId;
  amount: number;
}

export interface TransportTask {
  sourceId: number;
  destinationId: number;
  good: GoodId;
  amount: number;
}

export interface Vehicle {
  id: number;
  depotId: number;
  activity: VehicleActivity;
  location: number;
  route: RouteState;
  capacity: number;
  timer: number;
  cargo: Cargo | null;
  task: TransportTask | null;
}

export interface Shipment {
  id: number;
  direction: 'export' | 'import';
  destination: string;
  cargo: Cargo[];
  ticksRemaining: number;
  value: number;
}

export interface ContractState {
  status: 'available' | 'active' | 'completed' | 'failed';
  good: GoodId;
  target: number;
  progress: number;
  deadline: number;
  reward: number;
  durationDays: number;
}

export interface GameEvent {
  id: number;
  tick: number;
  tone: 'info' | 'success' | 'warning';
  message: string;
}

export interface LedgerEntry {
  id: number;
  tick: number;
  category: 'construction' | 'wages' | 'maintenance' | 'export' | 'import' | 'contract' | 'tourism';
  amount: number;
  description: string;
}

export interface GameStats {
  exported: Goods;
  imported: Goods;
  foodSatisfaction: number;
  lastDailyBalance: number;
  totalConstruction: number;
  /** Días consecutivos con tesorería negativa — a los 5 hay quiebra. */
  negativeDays?: number;
}

/** Efecto temporal de un evento de ciudad, con fecha de expiración. */
export interface ActiveEffect {
  kind: 'cropPlague' | 'portClosed' | 'heavyWinter' | 'riverFlood';
  untilTick: number;
}

/** Escala urbana alcanzada — se logra una sola vez y queda en el estado. */
export type MilestoneId = 'aldea' | 'villa' | 'ciudad' | 'metropoli';

export interface GameState {
  version: 1;
  tick: number;
  speed: GameSpeed;
  money: number;
  nextIds: {
    building: number;
    citizen: number;
    vehicle: number;
    shipment: number;
    event: number;
    ledger: number;
  };
  roads: number[];
  zoning: Record<number, Zone>;
  buildings: Building[];
  citizens: Citizen[];
  vehicles: Vehicle[];
  shipments: Shipment[];
  contract: ContractState;
  events: GameEvent[];
  ledger: LedgerEntry[];
  stats: GameStats;
  /** Semilla del generador lineal — viaja en el guardado para que los
      eventos aleatorios sean reproducibles al recargar la partida. */
  rng?: number;
  /** Presente cuando la partida terminó en quiebra. */
  gameOver?: { reason: string; tick: number } | null;
  /** Escalas urbanas ya alcanzadas (aldea/villa/ciudad/metropoli). */
  milestones?: MilestoneId[];
  /** Efectos temporales activos de eventos de ciudad. */
  effects?: ActiveEffect[];
  /** Visitantes pernoctando en el Distrito esta noche. */
  tourism?: { visitors: number };
  /** Si es false, los eventos aleatorios de desastre no se disparan.
      Opción de dificultad del jugador — y puerta de las pruebas de
      mecánica pura, que no deben depender del azar. */
  disastersEnabled?: boolean;
}

export interface CommandResult {
  ok: boolean;
  message: string;
}

export interface BuildingDefinition {
  type: BuildingType;
  name: string;
  shortName: string;
  description: string;
  category: 'infraestructura' | 'poblacion' | 'produccion' | 'comercio' | 'turismo';
  width: number;
  depth: number;
  cost: number;
  construction: number;
  jobs: number;
  wage: number;
  upkeep: number;
  housing: number;
  trucks: number;
  unique?: boolean;
  builder?: boolean;
  farm?: boolean;
  hillside?: boolean;
  materials?: Goods;
  inputCapacity: number;
  outputCapacity: number;
  cycleHours?: number;
  recipe?: {
    inputs: Goods;
    output: Cargo;
  };
  optionalInput?: GoodId;
  acceptedInputs?: GoodId[];
  exportable?: GoodId[];
  /** Puntos de atractivo turístico que aporta (solo atractivos). */
  attraction?: number;
  /** Camas de hotel: limitan cuántos visitantes pernoctan. */
  beds?: number;
  color: number;
}
