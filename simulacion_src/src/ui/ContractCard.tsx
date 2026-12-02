import { GOODS } from '../data/definitions';
import type { GoodId } from '../sim/types';
import type { GameController } from '../game/GameController';
import { daysRemaining } from './format';

const CONTRACT_GOODS: GoodId[] = ['sugar', 'coffee', 'cheese', 'planks'];

export function ContractCard({ game }: { game: GameController }) {
  const { contract, tick } = game.simulation.state;
  const percent = Math.min(100, (contract.progress / contract.target) * 100);
  const statusNames = {
    available: 'Disponible', active: 'En curso', completed: 'Cumplido', failed: 'Vencido',
  };
  const good = GOODS[contract.good];

  return (
    <section class={`contract-card status-${contract.status}`}>
      <div class="section-eyebrow">Junta comercial del Distrito</div>
      <div class="contract-heading">
        <h3>{good.name} para Buenaventura</h3>
        <span class={`status-pill ${contract.status}`}>{statusNames[contract.status]}</span>
      </div>

      {contract.status === 'available' && (
        <div class="contract-config">
          <label>Mercancía
            <select value={contract.good} onChange={(event) => game.configureContract(event.currentTarget.value as GoodId, contract.target, contract.durationDays)}>
              {CONTRACT_GOODS.map((id) => <option value={id}>{GOODS[id].name}</option>)}
            </select>
          </label>
          <div class="contract-config-row">
            <label>Volumen
              <select value={contract.target} onChange={(event) => game.configureContract(contract.good, Number(event.currentTarget.value), contract.durationDays)}>
                {[20, 40, 60].map((target) => <option value={target}>{target}</option>)}
              </select>
            </label>
            <label>Plazo
              <select value={contract.durationDays} onChange={(event) => game.configureContract(contract.good, contract.target, Number(event.currentTarget.value))}>
                {[20, 30, 45].map((duration) => <option value={duration}>{duration} días</option>)}
              </select>
            </label>
          </div>
        </div>
      )}

      <p>Exporte <strong>{contract.target} {good.unit} de {good.name.toLowerCase()}</strong>. La venta normal se paga aparte de la prima.</p>
      <div class="progress-label">
        <span>{contract.progress} / {contract.target} {good.unit}</span>
        {contract.status === 'active' && <span>{daysRemaining(contract.deadline, tick)} días restantes</span>}
      </div>
      <div class="progress-track"><div class="progress-fill" style={{ width: `${percent}%` }} /></div>
      <div class="contract-footer">
        <span>Prima <strong>${contract.reward.toLocaleString('es-CO')}</strong></span>
        {contract.status === 'available' && (
          <button class="primary small" onClick={() => game.acceptContract()}>Aceptar contrato</button>
        )}
      </div>
    </section>
  );
}
