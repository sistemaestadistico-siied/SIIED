import { BUILDINGS, GOODS } from '../data/definitions';
import { getBuilding } from '../sim/helpers';
import type { Vehicle } from '../sim/types';
import type { GameController } from '../game/GameController';
import { VEHICLE_ACTIVITIES } from './BuildingPanel';

/** Ficha del camión seleccionado: depot, carga y tarea logística en curso. */
export function VehiclePanel({ game, vehicle }: { game: GameController; vehicle: Vehicle }) {
  const state = game.simulation.state;
  const depot = getBuilding(state, vehicle.depotId);
  const source = vehicle.task ? getBuilding(state, vehicle.task.sourceId) : undefined;
  const destination = vehicle.task ? getBuilding(state, vehicle.task.destinationId) : undefined;
  const depotName = depot ? BUILDINGS[depot.type].name : 'Sin depósito';
  const legs = vehicle.route.path.length;

  return (
    <section class="building-panel">
      <div class="section-eyebrow">Flota del distrito</div>
      <div class="building-title-row">
        <h2>Camión #{vehicle.id}</h2>
        <button class="icon-button subtle" onClick={() => game.selectVehicle(null)} aria-label="Cerrar detalle">×</button>
      </div>
      <span class="status-pill active">{VEHICLE_ACTIVITIES[vehicle.activity]}</span>

      <div class="stat-grid">
        <div><span>Depósito</span><strong>{depotName}</strong><small>base asignada</small></div>
        <div><span>Capacidad</span><strong>{vehicle.capacity}</strong><small>unidades por viaje</small></div>
        <div><span>Carga</span><strong>{vehicle.cargo ? `${GOODS[vehicle.cargo.good].name} × ${vehicle.cargo.amount}` : 'Vacío'}</strong><small>{vehicle.cargo ? 'en el estribo' : 'sin mercancía'}</small></div>
        <div><span>Ruta</span><strong>{legs > 1 ? `${vehicle.route.segment + 1} / ${legs}` : '—'}</strong><small>tramo del itinerario</small></div>
      </div>

      {vehicle.task && (
        <div class="detail-block">
          <label class="detail-label">Tarea logística</label>
          <div class="inventory-row">
            <span class="good-name"><i style={{ background: GOODS[vehicle.task.good].color }} />{GOODS[vehicle.task.good].name}</span>
            <span><strong>{vehicle.task.amount}</strong><small> unidades</small></span>
          </div>
          <small class="hint">
            {source ? BUILDINGS[source.type].name : 'Origen retirado'} → {destination ? BUILDINGS[destination.type].name : 'Destino retirado'}
          </small>
        </div>
      )}

      {depot && (
        <button class="primary full" onClick={() => game.selectBuilding(depot.id)}>Ver depósito</button>
      )}
    </section>
  );
}
