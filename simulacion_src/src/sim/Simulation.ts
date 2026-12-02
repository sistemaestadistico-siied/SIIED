import { BUILDINGS, CONTRACT, GOODS } from '../data/definitions';
import { addEvent, addLedger, getBuilding } from './helpers';
import { inBounds, isEastOfRiver, MAP_WIDTH, tileCoordinates, tileIndex, VALLEY_MAP, exitNear } from './map';
import { findAccessForFootprint, refreshAccess } from './routing';
import { dimsFor } from './helpers';
import { ZONE_NAMES, riverCorridor, zoneCounts, zoneForBuilding } from './zoning';
import { createBuilding, createInitialState } from './state';
import { updateCitizens, syncPopulation } from './systems/citizens';
import { updateConstruction } from './systems/construction';
import { updateDailyEconomy } from './systems/economy';
import { updateLogistics } from './systems/logistics';
import { updateProduction } from './systems/production';
import { updateTrade } from './systems/trade';
import { updateCityLife } from './systems/cityLife';
import { updateRandomEvents } from './systems/events';
import { updateTourism } from './systems/tourism';
import type { BuildingType, CommandResult, GameSpeed, GameState, Zone } from './types';

export const ROAD_COST = 55;

const URBAN_TYPES = new Set<BuildingType>([
  'admin', 'house', 'market', 'constructionOffice', 'transportDepot',
  'warehouse', 'roadTerminal', 'sugarMill', 'panelaMill', 'sawmill',
  'coffeeProcessor', 'coffeeRoaster', 'dairy', 'confectionery', 'fruitProcessor',
  'hotel', 'restaurant', 'theater',
]);

export class Simulation {
  state: GameState;

  constructor(state?: GameState) {
    this.state = state ?? createInitialState();
    refreshAccess(this.state.buildings, this.state.roads);
    syncPopulation(this.state);
  }

  step(): void {
    if (this.state.gameOver) return;   // la quiebra congela el mundo
    this.state.tick += 1;
    syncPopulation(this.state);
    updateCitizens(this.state);
    updateConstruction(this.state);
    syncPopulation(this.state);
    updateProduction(this.state);
    updateLogistics(this.state);
    updateTrade(this.state);
    updateDailyEconomy(this.state);
    updateRandomEvents(this.state);
    updateCityLife(this.state);
    updateTourism(this.state);
  }

  runTicks(count: number): void {
    for (let index = 0; index < count; index += 1) this.step();
  }

  setSpeed(speed: GameSpeed): void {
    this.state.speed = speed;
  }

  footprint(type: BuildingType, x: number, z: number, facing = 0): number[] {
    const definition = dimsFor(BUILDINGS[type], facing);
    const indices: number[] = [];
    for (let dz = 0; dz < definition.depth; dz += 1) {
      for (let dx = 0; dx < definition.width; dx += 1) {
        if (inBounds(x + dx, z + dz)) indices.push(tileIndex(x + dx, z + dz));
      }
    }
    return indices;
  }

  buildingAt(index: number): number | null {
    return this.state.buildings.find((building) => this.footprint(building.type, building.x, building.z, building.facing ?? 0).includes(index))?.id ?? null;
  }

  validatePlacement(type: BuildingType, x: number, z: number, facing = 0): CommandResult {
    const rawDefinition = BUILDINGS[type];
    const definition = dimsFor(rawDefinition, facing);
    // a partir de aquí `definition` son las dimensiones efectivas rotadas
    if (!rawDefinition) return { ok: false, message: 'Edificio desconocido.' };
    if (rawDefinition.unique && this.state.buildings.some((building) => building.type === type)) {
      return { ok: false, message: 'Este edificio es único y ya existe.' };
    }
    if (this.state.money < rawDefinition.cost) return { ok: false, message: 'No hay fondos suficientes.' };
    if (x < 0 || z < 0 || x + definition.width > MAP_WIDTH || z + definition.depth > VALLEY_MAP.height) {
      return { ok: false, message: 'La huella del edificio sale del mapa.' };
    }

    const footprint = this.footprint(type, x, z, facing);
    for (const index of footprint) {
      if (!VALLEY_MAP.tiles[index]?.buildable) return { ok: false, message: 'El terreno es inundable o demasiado escarpado.' };
      if (this.state.roads.includes(index)) return { ok: false, message: 'La huella ocupa una carretera.' };
      if (this.buildingAt(index) !== null) return { ok: false, message: 'La huella ocupa otro edificio.' };
    }

    if (URBAN_TYPES.has(type)) {
      const crossesEast = footprint.some((index) => {
        const point = tileCoordinates(index);
        return isEastOfRiver(point.x, point.z);
      });
      if (crossesEast) {
        return { ok: false, message: 'El POT reserva la orilla oriental del río para uso agropecuario y extracción.' };
      }
    }

    if (type === 'loggingCamp') {
      let nearForest = false;
      for (let dz = -1; dz <= definition.depth; dz += 1) {
        for (let dx = -1; dx <= definition.width; dx += 1) {
          const nx = x + dx;
          const nz = z + dz;
          if (inBounds(nx, nz) && VALLEY_MAP.tiles[tileIndex(nx, nz)].terrain === 'forest') nearForest = true;
        }
      }
      if (!nearForest) return { ok: false, message: 'El campamento debe estar junto a un bosque.' };
    }

    if (rawDefinition.hillside) {
      const center = VALLEY_MAP.tiles[tileIndex(x + Math.floor(definition.width / 2), z + Math.floor(definition.depth / 2))];
      if (!center || center.height < 0.42) {
        return { ok: false, message: 'El cafetal necesita una ladera elevada; pruebe hacia el oriente o el sur.' };
      }
    }

    if (type === 'roadTerminal') {
      const exit = exitNear(x, z);
      if (!exit) {
        return { ok: false, message: 'La terminal debe estar junto a una salida del Distrito (Buenaventura, norte o sur).' };
      }
      const ocupada = this.state.buildings.some((building) => building.type === 'roadTerminal'
        && exitNear(building.x, building.z)?.key === exit.key);
      if (ocupada) {
        return { ok: false, message: `Ya existe una terminal en la salida de ${exit.name}.` };
      }
    }

    if (findAccessForFootprint(type, x, z, this.state.roads, facing) === null) {
      return { ok: false, message: 'El edificio necesita una carretera junto a su huella.' };
    }
    const uso = zoneForBuilding(type);
    if (uso) {
      // El suelo sin clasificar cuenta como agropecuario por defecto:
      // en un POT real el rural es el uso base del territorio no urbano,
      // y exigir pintura previa haría injugable la expansión agrícola.
      const usoEfectivo = (index: number) => this.state.zoning[index] ?? 'rural';
      const sinUso = footprint.some((index) => usoEfectivo(index) !== uso);
      if (sinUso) {
        return { ok: false, message: `El POT exige uso del suelo «${ZONE_NAMES[uso]}» para ${rawDefinition.name}.` };
      }
    }
    return { ok: true, message: 'Ubicación válida.' };
  }

  /* ── POT: clasificar usos del suelo ── */
  zoneValidation(index: number, zone: Zone | null): CommandResult {
    const tile = VALLEY_MAP.tiles[index];
    if (!tile) return { ok: false, message: 'Fuera del mapa.' };
    if (tile.terrain === 'water') return { ok: false, message: 'No se clasifica el cauce del río.' };
    if (this.buildingAt(index) !== null) return { ok: false, message: 'La huella ya está construida.' };
    if (zone && riverCorridor(index) && zone !== 'verde') {
      return { ok: false, message: 'La franja del río es corredor ambiental: solo admite uso verde.' };
    }
    const trial = { ...this.state.zoning };
    if (zone) trial[index] = zone; else delete trial[index];
    const counts = zoneCounts(trial);
    if (counts.industrial > counts.verde * 2) {
      return { ok: false, message: 'El POT exige amortización: por cada suelo industrial, al menos la mitad en zonas verdes.' };
    }
    if (counts.residencial > (counts.comercial + counts.verde) * 2) {
      return { ok: false, message: 'El POT exige equipamiento: por cada suelo de vivienda, la mitad en comercio o zonas verdes.' };
    }
    return { ok: true, message: 'Uso del suelo válido.' };
  }

  zoneTile(x: number, z: number, zone: Zone | null): CommandResult {
    if (!inBounds(x, z)) return { ok: false, message: 'Fuera del mapa.' };
    const index = tileIndex(x, z);
    const validation = this.zoneValidation(index, zone);
    if (!validation.ok) return validation;
    if (zone) this.state.zoning[index] = zone;
    else delete this.state.zoning[index];
    return { ok: true, message: zone ? `Uso «${ZONE_NAMES[zone]}» asignado.` : 'Uso del suelo retirado.' };
  }

  placeBuilding(type: BuildingType, x: number, z: number, facing = 0): CommandResult {
    if (this.state.gameOver) return { ok: false, message: 'La administración está embargada. La partida terminó.' };
    const validation = this.validatePlacement(type, x, z, facing);
    if (!validation.ok) return validation;
    const definition = BUILDINGS[type];
    const building = createBuilding(this.state, type, x, z, false, facing & 3);
    building.access = findAccessForFootprint(type, x, z, this.state.roads, building.facing);
    addLedger(this.state, 'construction', -definition.cost, `Proyecto: ${definition.name}`);
    this.state.stats.totalConstruction += 1;
    addEvent(this.state, `Comenzó la construcción: ${definition.name}.`);
    return { ok: true, message: `${definition.name} en construcción.` };
  }

  buildRoad(x: number, z: number): CommandResult {
    if (!inBounds(x, z)) return { ok: false, message: 'Fuera del mapa.' };
    const index = tileIndex(x, z);
    if (this.state.roads.includes(index)) return { ok: false, message: 'Ya existe una carretera aquí.' };
    if (!VALLEY_MAP.tiles[index].buildable) return { ok: false, message: 'No se puede construir sobre agua o pendiente fuerte.' };
    if (this.buildingAt(index) !== null) return { ok: false, message: 'Hay un edificio en esta casilla.' };
    if (this.state.money < ROAD_COST) return { ok: false, message: 'No hay fondos para la carretera.' };

    this.state.roads.push(index);
    this.state.roads.sort((a, b) => a - b);
    addLedger(this.state, 'construction', -ROAD_COST, 'Construcción de carretera');
    refreshAccess(this.state.buildings, this.state.roads);
    return { ok: true, message: 'Carretera construida.' };
  }

  /** Trazo en L entre dos puntos de conexión: primero corre en X, luego en Z. */
  roadPath(ax: number, az: number, bx: number, bz: number): number[] {
    const path: number[] = [];
    const stepX = Math.sign(bx - ax) || 1;
    for (let x = ax; x !== bx; x += stepX) path.push(tileIndex(x, az));
    const stepZ = Math.sign(bz - az) || 1;
    for (let z = az; z !== bz; z += stepZ) path.push(tileIndex(bx, z));
    path.push(tileIndex(bx, bz));
    return path;
  }

  /** Valida el trazo entre puntos y calcula el costo de las losetas nuevas. */
  previewRoadPath(ax: number, az: number, bx: number, bz: number): CommandResult & { tiles: number[]; cost: number } {
    const tiles = this.roadPath(ax, az, bx, bz);
    let cost = 0;
    for (const index of tiles) {
      if (this.state.roads.includes(index)) continue;
      if (!VALLEY_MAP.tiles[index].buildable)
        return { ok: false, message: 'El trazo cruza agua o pendiente fuerte.', tiles, cost };
      if (this.buildingAt(index) !== null)
        return { ok: false, message: 'El trazo cruza un edificio.', tiles, cost };
      cost += ROAD_COST;
    }
    if (cost === 0)
      return { ok: false, message: 'Ya existe una carretera en todo el trazo.', tiles, cost };
    if (this.state.money < cost)
      return { ok: false, message: `No hay fondos para el tramo ($${cost}).`, tiles, cost };
    return { ok: true, message: `Tramo de ${cost / ROAD_COST} loseta(s) · $${cost}`, tiles, cost };
  }

  /** Construye de una vez el tramo validado entre dos puntos de conexión. */
  buildRoadPath(ax: number, az: number, bx: number, bz: number): CommandResult {
    const preview = this.previewRoadPath(ax, az, bx, bz);
    if (!preview.ok) return { ok: false, message: preview.message };
    for (const index of preview.tiles) {
      if (!this.state.roads.includes(index)) this.state.roads.push(index);
    }
    this.state.roads.sort((a, b) => a - b);
    addLedger(this.state, 'construction', -preview.cost,
      `Tramo de carretera (${preview.cost / ROAD_COST} losetas)`);
    refreshAccess(this.state.buildings, this.state.roads);
    return { ok: true, message: 'Tramo de carretera construido.' };
  }

  toggleBuilding(id: number): CommandResult {
    const building = getBuilding(this.state, id);
    if (!building || building.status === 'blueprint') return { ok: false, message: 'El edificio no está operativo.' };
    building.status = building.status === 'disabled' ? 'active' : 'disabled';
    return { ok: true, message: building.status === 'active' ? 'Edificio reactivado.' : 'Edificio detenido.' };
  }

  setBudget(id: number, budget: number): CommandResult {
    const building = getBuilding(this.state, id);
    if (!building || ![0.8, 1, 1.25].includes(budget)) return { ok: false, message: 'Presupuesto no válido.' };
    building.budget = budget;
    return { ok: true, message: 'Presupuesto actualizado.' };
  }

  configureContract(good: keyof typeof GOODS, target: number, durationDays: number): CommandResult {
    const contract = this.state.contract;
    if (contract.status !== 'available') return { ok: false, message: 'No se puede modificar un contrato ya gestionado.' };
    if (!['sugar', 'panela', 'planks', 'coffee', 'roastedCoffee', 'cheese', 'sweets', 'fruitPulp'].includes(good)) {
      return { ok: false, message: 'Esta mercancía no tiene compradores en la junta comercial.' };
    }
    if (![20, 40, 60].includes(target) || ![20, 30, 45].includes(durationDays)) {
      return { ok: false, message: 'Volumen o plazo no válido.' };
    }
    const urgency = 30 / durationDays;
    contract.good = good;
    contract.target = target;
    contract.durationDays = durationDays;
    contract.reward = Math.max(500, Math.round((target * GOODS[good].price * 0.5 * urgency) / 50) * 50);
    return { ok: true, message: 'Condiciones del contrato actualizadas.' };
  }

  acceptContract(): CommandResult {
    if (this.state.contract.status !== 'available') return { ok: false, message: 'El contrato ya fue gestionado.' };
    const contract = this.state.contract;
    const duration = contract.durationDays ?? CONTRACT.durationDays;
    contract.durationDays = duration;
    contract.status = 'active';
    contract.deadline = this.state.tick + duration * 24;
    addEvent(this.state, `Contrato aceptado: ${contract.target} unidades de ${GOODS[contract.good].name.toLowerCase()} en ${duration} días.`, 'success');
    return { ok: true, message: 'Contrato aceptado.' };
  }

  orderFertilizer(quantity = 10): CommandResult {
    const terminal = this.state.buildings.find((building) => building.type === 'roadTerminal' && building.status === 'active');
    if (!terminal) return { ok: false, message: 'Se necesita una terminal operativa.' };
    if (![10, 25].includes(quantity)) return { ok: false, message: 'Cantidad no válida.' };
    const cost = quantity * GOODS.fertilizer.price + 100;
    if (this.state.money < cost) return { ok: false, message: 'No hay fondos para esta importación.' };
    addLedger(this.state, 'import', -cost, `Importación de ${quantity} sacos de fertilizante`);
    this.state.shipments.push({
      id: this.state.nextIds.shipment++, direction: 'import',
      destination: exitNear(terminal.x, terminal.z)?.name ?? 'Buenaventura',
      cargo: [{ good: 'fertilizer', amount: quantity }], ticksRemaining: 24, value: cost,
    });
    addEvent(this.state, `Importación pedida: ${quantity} sacos de fertilizante. Llegará en 24 horas.`);
    return { ok: true, message: 'Importación en camino.' };
  }

  save(): string {
    return JSON.stringify(this.state);
  }

  load(serialized: string): CommandResult {
    try {
      const state = JSON.parse(serialized) as GameState;
      if (state.version !== 1 || !Array.isArray(state.buildings) || !Array.isArray(state.roads)) {
        return { ok: false, message: 'La partida tiene un formato incompatible.' };
      }
      state.contract.durationDays ??= CONTRACT.durationDays;
      state.zoning ??= {};
      state.rng ??= 882023;
      state.gameOver ??= null;
      state.milestones ??= [];
      state.effects ??= [];
      state.stats.negativeDays ??= 0;
      state.tourism ??= { visitors: 0 };
      state.disastersEnabled ??= true;
      state.speed = 0;
      refreshAccess(state.buildings, state.roads);
      syncPopulation(state);
      this.state = state;
      addEvent(this.state, 'Partida cargada. La simulación está en pausa.');
      return { ok: true, message: 'Partida cargada.' };
    } catch {
      return { ok: false, message: 'No se pudo leer la partida guardada.' };
    }
  }
}
