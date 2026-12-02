import { WorldRenderer } from '../render/WorldRenderer';
import { Simulation } from '../sim/Simulation';
import { audio } from './audio';
import { nextHint } from './onboarding';
import { isWinter } from '../sim/systems/events';
import { tileCoordinates, tileIndex } from '../sim/map';
import type { BuildingType, GameSpeed, GoodId } from '../sim/types';
import type { BuildTool, MapOverlay } from './tools';

const SAVE_KEY = 'proyecto-valle.save.v1';
const STEP_MS = 500;

/** Puente sesión ↔ juego expuesto por el template del SIIED. */
interface SimulacionApi {
  autenticado: boolean;
  csrf: string;
  partidas: string;
}
function simulacionApi(): SimulacionApi | null {
  const api = (window as unknown as { SIMULACION_API?: SimulacionApi }).SIMULACION_API;
  return api?.autenticado ? api : null;
}

export class GameController {
  readonly simulation = new Simulation();
  private readonly renderer: WorldRenderer;
  private readonly listeners = new Set<() => void>();
  private version = 0;
  private frame = 0;
  private previousTime = 0;
  private accumulator = 0;
  private previousSpeed: GameSpeed = 1;
  private noticeTimer = 0;
  /** Partida remota abierta: las siguientes guardadas la sobrescriben. */
  private partidaRemotaId: number | null = null;
  /** Marca temporal de la última acción significativa del jugador. */
  private lastActionAt = Date.now();
  /** Ayuda contextual visible por atasco — el jugador la descarta actuando. */
  stuckHint = '';
  private stuckCheckedAt = 0;
  private lastAmbienceAt = 0;
  selectedId: number | null = null;
  selectedVehicleId: number | null = null;
  selectedTile: number | null = null;
  roadAnchor: number | null = null;   // punto de origen del trazo vial clic-clic
  tool: BuildTool = null;
  rotation = 0;              // giros de 90° para el siguiente edificio
  overlay: MapOverlay = 'terrain';
  notice = '';
  hoverMessage = '';

  constructor(container: HTMLElement) {
    this.renderer = new WorldRenderer(container, this.simulation, {
      onSelect: (id) => this.selectBuilding(id),
      onSelectVehicle: (id) => this.selectVehicle(id),
      onSelectTile: (index) => this.selectTile(index),
      onPlace: (x, z) => this.placeBuilding(x, z),
      onRoad: (x, z) => this.buildRoad(x, z),
      onZone: (x, z) => this.zoneTile(x, z),
      onHover: (message) => {
        if (message === this.hoverMessage) return;
        this.hoverMessage = message;
        this.emit();
      },
    });
    window.addEventListener('keydown', this.onKeyDown);
    // WebAudio exige un gesto del usuario: cualquier clic o tecla vale.
    const unlock = () => audio.unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    this.frame = requestAnimationFrame(this.loop);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): number => this.version;

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  private setNotice(message: string): void {
    this.notice = message;
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      this.notice = '';
      this.emit();
    }, 4000);
  }

  private lastEventId = 0;

  /** Los eventos del estado también se escuchan: plata, hitos y golpes. */
  private soundEvents(): void {
    const events = this.simulation.state.events;
    if (events.length === 0) return;
    // La primera pasada no suena: no queremos la fanfarria de la bienvenida
    // ni un concierto retroactivo al cargar una partida larga.
    if (this.lastEventId === 0) {
      this.lastEventId = events[0].id;
      return;
    }
    for (const event of events) {
      if (event.id <= this.lastEventId) break;
      if (event.message.includes('Exportación recibida') || event.message.includes('Prima recibida') || event.message.includes('Hospedaje')) audio.playCoin();
      else if (event.message.includes('Villa') || event.message.includes('Ciudad') || event.message.includes('Metrópoli')) audio.playMilestone();
      else if (event.tone === 'warning') audio.playWarning();
    }
    this.lastEventId = events[0].id;
  }

  private loop = (time: number): void => {
    const elapsed = this.previousTime === 0 ? 0 : Math.min(250, time - this.previousTime);
    this.previousTime = time;
    const speed = this.simulation.state.speed;
    if (speed > 0) {
      this.accumulator += elapsed * speed;
      let steps = 0;
      while (this.accumulator >= STEP_MS && steps < 12) {
        this.simulation.step();
        this.accumulator -= STEP_MS;
        steps += 1;
      }
      if (steps > 0) {
        this.soundEvents();
        this.emit();
      }
    } else {
      this.accumulator = 0;
    }
    this.checkStall(time);
    // Ambiente sonoro vivo: grillos de noche, gallo al alba, el río
    // siempre, trueno cuando el invierno aprieta.
    if (time - (this.lastAmbienceAt ?? 0) > 1200) {
      this.lastAmbienceAt = time;
      audio.updateAmbience(this.simulation.state.tick % 24, isWinter(this.simulation.state));
    }
    this.renderer.render(elapsed / 1000);
    this.frame = requestAnimationFrame(this.loop);
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (event.key === 'Escape') {
      this.setTool(null);
      this.clearSelection();
    } else if (event.code === 'Space') {
      event.preventDefault();
      this.setSpeed(this.simulation.state.speed === 0 ? this.previousSpeed : 0);
    } else if (event.code === 'KeyR' && this.tool?.kind === 'building') {
      this.rotateTool();
    }
  };

  rotateTool(): void {
    this.rotation = (this.rotation + 1) % 4;
    this.renderer.setFacing(this.rotation);
    this.emit();
  }

  setTool(tool: BuildTool): void {
    this.tool = tool;
    this.renderer.setTool(tool);
    this.renderer.setFacing(this.rotation);
    this.roadAnchor = null;
    this.renderer.setRoadAnchor(null);
    if (tool) this.clearSelection();
    this.emit();
  }

  setOverlay(overlay: MapOverlay): void {
    this.overlay = overlay;
    this.renderer.setOverlay(overlay);
    this.emit();
  }

  selectBuilding(id: number | null): void {
    if (this.selectedId === id) return;
    this.selectedId = id;
    if (id !== null) {
      this.selectedVehicleId = null;
      this.selectedTile = null;
      this.renderer.setSelectedVehicle(null);
    }
    this.renderer.setSelected(id);
    this.emit();
  }

  selectVehicle(id: number | null): void {
    if (this.selectedVehicleId === id) return;
    this.selectedVehicleId = id;
    if (id !== null) {
      this.selectedId = null;
      this.selectedTile = null;
      this.renderer.setSelected(null);
    }
    this.renderer.setSelectedVehicle(id);
    this.emit();
  }

  selectTile(index: number | null): void {
    if (this.selectedTile === index) return;
    this.selectedTile = index;
    if (index !== null) {
      this.selectedId = null;
      this.selectedVehicleId = null;
      this.renderer.setSelected(null);
      this.renderer.setSelectedVehicle(null);
    }
    this.emit();
  }

  clearSelection(): void {
    this.selectedId = null;
    this.selectedVehicleId = null;
    this.selectedTile = null;
    this.renderer.setSelected(null);
    this.renderer.setSelectedVehicle(null);
    this.emit();
  }

  setSpeed(speed: GameSpeed): void {
    if (speed !== 0) this.previousSpeed = speed;
    this.simulation.setSpeed(speed);
    this.emit();
  }

  private markAction(): void {
    this.lastActionAt = Date.now();
    if (this.stuckHint) {
      this.stuckHint = '';
      this.emit();
    }
  }

  /** ¿Cuánto lleva el jugador sin hacer nada que cambie la partida? */
  private checkStall(time: number): void {
    if (time - this.stuckCheckedAt < 4000) return;
    this.stuckCheckedAt = time;
    const idleMs = Date.now() - this.lastActionAt;
    // Tres minutos sin actuar y la partida en pausa no cuenta: atascar
    // no es lo mismo que irse por un tintico.
    if (idleMs < 180_000 || this.simulation.state.speed === 0 || this.simulation.state.gameOver) return;
    if (this.stuckHint) return;
    const hint = nextHint(this.simulation.state);
    if (!hint) return;
    this.stuckHint = `Lleva un rato sin construir. ${hint.message}`;
    this.emit();
  }

  dismissStuckHint(): void {
    this.stuckHint = '';
    this.lastActionAt = Date.now();
    this.emit();
  }

  placeBuilding(x: number, z: number): void {
    if (this.tool?.kind !== 'building') return;
    const result = this.simulation.placeBuilding(this.tool.type, x, z, this.rotation);
    if (result.ok) {
      audio.playConstruction();
      this.markAction();
    }
    this.setNotice(result.message);
    this.emit();
  }

  private zoneTile(x: number, z: number): void {
    if (this.tool?.kind !== 'zone') return;
    const result = this.simulation.zoneTile(x, z, this.tool.zone);
    if (result.ok) this.markAction();
    if (!result.ok) this.setNotice(result.message);
    this.emit();
  }

  /** Trazo por puntos: el primer clic fija el origen y el segundo construye. */
  private buildRoad(x: number, z: number): void {
    if (this.roadAnchor === null) {
      this.roadAnchor = tileIndex(x, z);
      this.renderer.setRoadAnchor(this.roadAnchor);
      this.setNotice('Origen fijado. Haga clic en el punto de llegada del tramo.');
      this.emit();
      return;
    }
    const origin = tileCoordinates(this.roadAnchor);
    const result = this.simulation.buildRoadPath(origin.x, origin.z, x, z);
    if (result.ok) this.markAction();
    this.setNotice(result.message);
    this.roadAnchor = null;
    this.renderer.setRoadAnchor(null);
    this.emit();
  }

  chooseBuilding(type: BuildingType): void {
    this.setTool({ kind: 'building', type });
  }

  toggleBuilding(id: number): void {
    this.setNotice(this.simulation.toggleBuilding(id).message);
    this.emit();
  }

  setBudget(id: number, budget: number): void {
    this.setNotice(this.simulation.setBudget(id, budget).message);
    this.emit();
  }

  configureContract(good: GoodId, target: number, durationDays: number): void {
    this.setNotice(this.simulation.configureContract(good, target, durationDays).message);
    this.emit();
  }

  acceptContract(): void {
    this.markAction();
    this.setNotice(this.simulation.acceptContract().message);
    this.emit();
  }

  orderFertilizer(quantity: number): void {
    this.setNotice(this.simulation.orderFertilizer(quantity).message);
    this.emit();
  }

  saveGame(): void {
    const api = simulacionApi();
    if (!api) {
      try {
        localStorage.setItem(SAVE_KEY, this.simulation.save());
        this.setNotice('Partida guardada en este navegador.');
      } catch {
        this.setNotice('El navegador no permitió guardar la partida.');
      }
      this.emit();
      return;
    }
    const cuerpo = {
      id: this.partidaRemotaId ?? undefined,
      nombre: `Distrito · día ${Math.floor(this.simulation.state.tick / 24) + 1}`,
      estado: JSON.parse(this.simulation.save()),
    };
    fetch(api.partidas, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': api.csrf },
      credentials: 'same-origin',
      body: JSON.stringify(cuerpo),
    }).then(async (response) => {
      const data = await response.json();
      if (response.ok && data.ok) {
        this.partidaRemotaId = data.partida.id;
        this.setNotice('Partida guardada en el servidor del SIIED.');
      } else {
        this.setNotice(data.error ?? 'El servidor no aceptó la partida.');
      }
      this.emit();
    }).catch(() => {
      this.setNotice('Sin conexión con el servidor — la partida no se guardó.');
      this.emit();
    });
  }

  loadGame(): void {
    const api = simulacionApi();
    if (!api) {
      this.loadLocal();
      return;
    }
    fetch(api.partidas, { credentials: 'same-origin' })
      .then((response) => response.json())
      .then((lista) => {
        if (!Array.isArray(lista) || lista.length === 0) {
          this.setNotice('No hay partidas guardadas en el servidor.');
          this.emit();
          return;
        }
        const reciente = lista[0];
        return fetch(`${api.partidas}${reciente.id}/`, { credentials: 'same-origin' })
          .then((response) => response.json())
          .then((detalle) => {
            if (!detalle.ok) {
              this.setNotice(detalle.error ?? 'No se pudo abrir la partida.');
              this.emit();
              return;
            }
            const result = this.simulation.load(JSON.stringify(detalle.estado));
            this.setNotice(result.ok ? `Partida «${detalle.nombre}» cargada del servidor.` : result.message);
            if (result.ok) {
              this.partidaRemotaId = detalle.id;
              this.clearSelection();
              this.roadAnchor = null;
              this.renderer.setRoadAnchor(null);
              this.renderer.resetDynamic();
            }
            this.emit();
          });
      })
      .catch(() => {
        this.setNotice('Sin conexión con el servidor.');
        this.emit();
      });
  }

  private loadLocal(): void {
    const saved = localStorage.getItem(SAVE_KEY);
    if (!saved) {
      this.setNotice('Todavía no hay una partida guardada.');
    } else {
      const result = this.simulation.load(saved);
      this.setNotice(result.message);
      if (result.ok) {
        this.clearSelection();
        this.roadAnchor = null;
        this.renderer.setRoadAnchor(null);
        this.renderer.resetDynamic();
      }
    }
    this.emit();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    window.clearTimeout(this.noticeTimer);
    window.removeEventListener('keydown', this.onKeyDown);
    this.renderer.dispose();
    this.listeners.clear();
  }
}
