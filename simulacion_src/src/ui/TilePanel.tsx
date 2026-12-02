import { tileCoordinates, VALLEY_MAP } from '../sim/map';
import { riverCorridor, ZONE_NAMES } from '../sim/zoning';
import type { GameController } from '../game/GameController';

const TERRAIN_NAMES = {
  meadow: 'Pradera', forest: 'Bosque', mountain: 'Montaña', water: 'Río', urban: 'Urbano',
};

/** Ficha de la parcela seleccionada: suelo, uso POT y accesibilidad. */
export function TilePanel({ game, index }: { game: GameController; index: number }) {
  const state = game.simulation.state;
  const { x, z } = tileCoordinates(index);
  const tile = VALLEY_MAP.tiles[index];
  const zone = state.zoning[index];
  const hasRoad = state.roads.includes(index);
  const corridor = riverCorridor(index);

  return (
    <section class="building-panel">
      <div class="section-eyebrow">Parcela del distrito</div>
      <div class="building-title-row">
        <h2>Lote {x} · {z}</h2>
        <button class="icon-button subtle" onClick={() => game.selectTile(null)} aria-label="Cerrar detalle">×</button>
      </div>
      <span class={`status-pill ${tile.buildable ? 'active' : 'failed'}`}>
        {tile.buildable ? 'Apto para obra' : 'No edificable'}
      </span>

      <div class="stat-grid">
        <div><span>Terreno</span><strong>{TERRAIN_NAMES[tile.terrain]}</strong><small>tipo de suelo</small></div>
        <div><span>Fertilidad</span><strong>{Math.round(tile.fertility * 100)} %</strong><small>rendimiento agrícola</small></div>
        <div><span>Altura</span><strong>{tile.height.toFixed(1)}</strong><small>sobre el cauce</small></div>
        <div><span>Uso POT</span><strong>{zone ? ZONE_NAMES[zone] : 'Sin clasificar'}</strong><small>{corridor ? 'corredor del río' : 'fuera del corredor'}</small></div>
      </div>

      <div class="detail-block">
        <label class="detail-label">Accesibilidad</label>
        <div class="inventory-row">
          <span class="good-name">Vía pública</span>
          <span><strong>{hasRoad ? 'Presente' : 'Sin vía'}</strong></span>
        </div>
        <small class="hint">
          {corridor
            ? 'La franja junto al río solo admite uso verde (corredor ambiental).'
            : 'Los edificios exigen vía adyacente para recibir camiones.'}
        </small>
      </div>
    </section>
  );
}
