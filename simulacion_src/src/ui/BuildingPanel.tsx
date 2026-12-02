import { BUILDINGS, GOODS } from '../data/definitions';
import { amount } from '../sim/goods';
import { tileIndex, VALLEY_MAP } from '../sim/map';
import type { Building, GoodId } from '../sim/types';
import { terminalExit } from '../sim/helpers';
import type { GameController } from '../game/GameController';
import { money } from './format';

export const VEHICLE_ACTIVITIES = {
  idle: 'En el depósito', toPickup: 'Va a recoger', loading: 'Cargando',
  toDelivery: 'Va a entregar', unloading: 'Descargando', returning: 'Regresa al depósito',
};

function InventoryRow({ good, value, capacity, reserved = 0 }: { good: GoodId; value: number; capacity?: number; reserved?: number }) {
  return (
    <div class="inventory-row">
      <span class="good-name"><i style={{ background: GOODS[good].color }} />{GOODS[good].name}</span>
      <span><strong>{Math.floor(value)}</strong>{capacity ? ` / ${capacity}` : ''}{reserved > 0 && <small> · {reserved} res.</small>}</span>
    </div>
  );
}

export function BuildingPanel({ game, building }: { game: GameController; building: Building }) {
  const state = game.simulation.state;
  const definition = BUILDINGS[building.type];
  const exit = terminalExit(building);
  const present = building.workers.filter((id) => state.citizens[id - 1]?.activity === 'work').length;
  const occupants = state.citizens.filter((citizen) => citizen.homeId === building.id).length;
  const constructionPercent = Math.min(100, (building.construction / Math.max(1, definition.construction)) * 100);
  const cyclePercent = definition.cycleHours ? Math.min(100, (building.cycle.progress / definition.cycleHours) * 100) : 0;
  const inputGoods = new Set<GoodId>([
    ...(definition.acceptedInputs ?? []),
    ...(Object.keys(building.inputs) as GoodId[]),
  ]);
  const outputGoods = new Set<GoodId>([
    ...(definition.recipe ? [definition.recipe.output.good] : []),
    ...(Object.keys(building.outputs) as GoodId[]),
  ]);
  const vehicles = state.vehicles.filter((vehicle) => vehicle.depotId === building.id);

  return (
    <section class="building-panel">
      <div class="section-eyebrow">{definition.category}</div>
      <div class="building-title-row">
        <h2>{exit ? `${definition.name} — ${exit.name}` : definition.name}</h2>
        <button class="icon-button subtle" onClick={() => game.selectBuilding(null)} aria-label="Cerrar detalle">×</button>
      </div>
      <span class={`status-pill ${building.status}`}>{building.status === 'blueprint' ? 'En construcción' : building.status === 'active' ? 'Operativo' : 'Detenido'}</span>
      <p class="building-description">{definition.description}</p>

      {building.status === 'blueprint' && (
        <div class="detail-block">
          <div class="progress-label"><span>Avance de obra</span><strong>{Math.floor(constructionPercent)} %</strong></div>
          <div class="progress-track"><div class="progress-fill" style={{ width: `${constructionPercent}%` }} /></div>
        </div>
      )}

      {building.status === 'blueprint' && definition.materials && (
        <div class="detail-block">
          <label class="detail-label">Materiales de obra</label>
          {(Object.entries(definition.materials) as Array<[GoodId, number]>).map(([good, required]) => (
            <InventoryRow good={good} value={amount(building.inputs, good)} capacity={required} reserved={amount(building.reservedIn, good)} />
          ))}
          <small class="hint">Los camiones deben entregar todos los materiales antes de avanzar la obra.</small>
        </div>
      )}

      <div class={`building-alert ${building.alert.includes('Falta') || building.alert.includes('Sin ') ? 'warning' : ''}`}>
        <span>Estado</span><strong>{building.alert}</strong>
      </div>

      <div class="stat-grid">
        {definition.jobs > 0 && <div><span>Personal</span><strong>{present} / {building.workers.length} presentes</strong><small>{definition.jobs} plazas</small></div>}
        {definition.housing > 0 && <div><span>Ocupación</span><strong>{occupants} / {definition.housing}</strong><small>ciudadanos</small></div>}
        {definition.farm && <div><span>Fertilidad</span><strong>{Math.round(VALLEY_MAP.tiles[tileIndex(building.x + 1, building.z + 1)].fertility * 100)} %</strong><small>en el centro de la parcela</small></div>}
        <div><span>Mantenimiento</span><strong>{money(definition.upkeep * building.budget)}</strong><small>por día</small></div>
      </div>

      {building.status !== 'blueprint' && definition.jobs + definition.upkeep > 0 && (
        <div class="detail-block">
          <label class="detail-label">Presupuesto del edificio</label>
          <div class="segmented-control">
            {([0.8, 1, 1.25] as const).map((budget) => (
              <button class={building.budget === budget ? 'active' : ''} onClick={() => game.setBudget(building.id, budget)}>
                {budget === 0.8 ? 'Bajo' : budget === 1 ? 'Normal' : 'Alto'}
              </button>
            ))}
          </div>
          <small class="hint">Afecta nómina, mantenimiento y velocidad de producción.</small>
        </div>
      )}

      {building.cycle.active && definition.cycleHours && (
        <div class="detail-block">
          <div class="progress-label"><span>{definition.farm ? 'Ciclo agrícola' : 'Ciclo productivo'}</span><strong>{Math.floor(cyclePercent)} %</strong></div>
          <div class="progress-track"><div class="progress-fill" style={{ width: `${cyclePercent}%` }} /></div>
          {building.cycle.fertilized && <small class="positive-text">Cosecha fertilizada · rendimiento +50 %</small>}
        </div>
      )}

      {inputGoods.size > 0 && building.status !== 'blueprint' && (
        <div class="detail-block">
          <label class="detail-label">Entradas</label>
          {[...inputGoods].map((good) => <InventoryRow good={good} value={amount(building.inputs, good)} reserved={amount(building.reservedIn, good)} />)}
        </div>
      )}

      {outputGoods.size > 0 && building.status !== 'blueprint' && (
        <div class="detail-block">
          <label class="detail-label">{building.type === 'warehouse' ? 'Existencias' : 'Salidas'}</label>
          {[...outputGoods].map((good) => <InventoryRow good={good} value={amount(building.outputs, good)} capacity={building.type === 'warehouse' ? undefined : definition.outputCapacity} reserved={amount(building.reservedOut, good)} />)}
        </div>
      )}

      {building.type === 'roadTerminal' && (
        <div class="detail-block terminal-actions">
          <label class="detail-label">Importar desde Buenaventura</label>
          <p>La carga tarda 24 horas en llegar y luego debe ser retirada por camiones.</p>
          <div class="button-row">
            <button class="secondary small" onClick={() => game.orderFertilizer(10)}>10 fertilizante · $400</button>
            <button class="secondary small" onClick={() => game.orderFertilizer(25)}>25 · $850</button>
          </div>
          <small class="hint">Exportación diaria a las 15:00 · capacidad 24 unidades.</small>
        </div>
      )}

      {vehicles.length > 0 && (
        <div class="detail-block">
          <label class="detail-label">Flota</label>
          {vehicles.map((vehicle) => (
            <div class="vehicle-row" key={vehicle.id}>
              <span>Camión #{vehicle.id}</span>
              <strong>{VEHICLE_ACTIVITIES[vehicle.activity]}</strong>
              <small>{vehicle.cargo ? `${GOODS[vehicle.cargo.good].name} × ${vehicle.cargo.amount}` : 'Sin carga'}</small>
            </div>
          ))}
        </div>
      )}

      {building.status !== 'blueprint' && building.type !== 'admin' && building.type !== 'house' && (
        <button class={building.status === 'active' ? 'danger-button' : 'primary full'} onClick={() => game.toggleBuilding(building.id)}>
          {building.status === 'active' ? 'Detener edificio' : 'Reactivar edificio'}
        </button>
      )}
    </section>
  );
}
