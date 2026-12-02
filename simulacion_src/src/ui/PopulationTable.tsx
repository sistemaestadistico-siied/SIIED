import { useState } from 'preact/hooks';
import { BUILDINGS } from '../data/definitions';
import { getBuilding } from '../sim/helpers';
import type { GameState } from '../sim/types';

const ACTIVITIES = {
  home: 'En casa', toWork: 'Yendo al trabajo', work: 'Trabajando', toHome: 'Regresando a casa',
};

export function PopulationTable({ state, onClose }: { state: GameState; onClose: () => void }) {
  const [filter, setFilter] = useState('all');
  const citizens = state.citizens.filter((citizen) => {
    if (filter === 'unemployed') return citizen.jobId === null;
    if (filter === 'working') return citizen.activity === 'work';
    if (filter === 'commuting') return citizen.activity === 'toWork' || citizen.activity === 'toHome';
    return true;
  });

  return (
    <div class="modal-backdrop" onClick={onClose}>
      <section class="population-modal" onClick={(event) => event.stopPropagation()}>
        <header class="modal-header">
          <div>
            <div class="section-eyebrow">Registro administrativo</div>
            <h2>Población del Distrito</h2>
            <p>Los ciudadanos son agentes simulados, no simples puestos de trabajo.</p>
          </div>
          <button class="icon-button" onClick={onClose} aria-label="Cerrar">×</button>
        </header>
        <div class="table-toolbar">
          <label>Filtrar ciudadanos</label>
          <select value={filter} onChange={(event) => setFilter(event.currentTarget.value)}>
            <option value="all">Todos ({state.citizens.length})</option>
            <option value="unemployed">Desempleados</option>
            <option value="working">Trabajando ahora</option>
            <option value="commuting">Desplazándose</option>
          </select>
        </div>
        <div class="citizen-table-wrap">
          <table class="citizen-table">
            <thead><tr><th>Ciudadano</th><th>Vivienda</th><th>Empleo</th><th>Actividad</th><th>Alimentación</th></tr></thead>
            <tbody>
              {citizens.map((citizen) => {
                const home = getBuilding(state, citizen.homeId);
                const job = getBuilding(state, citizen.jobId);
                return (
                  <tr key={citizen.id}>
                    <td>{citizen.name}</td>
                    <td>{home ? `#${home.id}` : 'Sin vivienda'}</td>
                    <td>{job ? BUILDINGS[job.type].name : 'Desempleado'}</td>
                    <td><span class={`activity-dot ${citizen.activity}`} />{ACTIVITIES[citizen.activity]}</td>
                    <td><span class={citizen.food < 50 ? 'danger-text' : ''}>{Math.round(citizen.food)} %</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {citizens.length === 0 && <div class="empty-state">No hay ciudadanos en este filtro.</div>}
        </div>
      </section>
    </div>
  );
}
