import { useState } from 'preact/hooks';
import { useSyncExternalStore } from 'preact/compat';
import { BUILDING_ICONS, BUILDINGS, BUILD_ORDER, GOODS } from '../data/definitions';
import { ROAD_COST } from '../sim/Simulation';
import { formatDate } from '../sim/helpers';
import type { BuildingType } from '../sim/types';
import type { GameController } from '../game/GameController';
import type { MapOverlay } from '../game/tools';
import { zoneCounts, ZONE_ICONS } from '../sim/zoning';
import { cityTier } from '../sim/systems/cityLife';
import type { Zone } from '../sim/types';
import { BuildingPanel } from './BuildingPanel';
import { VehiclePanel } from './VehiclePanel';
import { TilePanel } from './TilePanel';
import { ContractCard } from './ContractCard';
import { PopulationTable } from './PopulationTable';
import { Almanac } from './Almanac';
import { money } from './format';
import { audio } from '../game/audio';

const CATEGORY_NAMES = {
  infraestructura: 'Infraestructura', poblacion: 'Población', produccion: 'Producción', comercio: 'Comercio', turismo: 'Turismo',
};

function BuildButton({ game, type, alElegir }: { game: GameController; type: BuildingType; alElegir?: () => void }) {
  const definition = BUILDINGS[type];
  const uniqueExists = definition.unique && game.simulation.state.buildings.some((building) => building.type === type);
  const selected = game.tool?.kind === 'building' && game.tool.type === type;
  const materials = Object.entries(definition.materials ?? {})
    .map(([good, required]) => `${required} ${GOODS[good as keyof typeof GOODS].name.toLowerCase()}`)
    .join(', ');
  const tooltip = uniqueExists
    ? 'Este edificio único ya existe'
    : `${definition.description}${materials ? ` Materiales de obra: ${materials}.` : ''}`;
  return (
    <button
      class={`build-button ${selected ? 'selected' : ''}`}
      disabled={Boolean(uniqueExists)}
      onClick={() => { game.chooseBuilding(type); alElegir?.(); }}
      title={tooltip}
    >
      <span class="build-icon" style={{ background: `#${definition.color.toString(16).padStart(6, '0')}` }}><i class={`fa-solid ${BUILDING_ICONS[type]}`} /></span>
      <span class="build-copy"><strong>{definition.shortName}</strong><small>{money(definition.cost)}</small></span>
    </button>
  );
}

export function App({ game }: { game: GameController }) {
  useSyncExternalStore(game.subscribe, game.getSnapshot);
  const [showPopulation, setShowPopulation] = useState(false);
  const [showAlmanac, setShowAlmanac] = useState(false);
  const [muted, setMuted] = useState(false);
  // Un solo panel desplegado a la vez — estilo Tropico: botones grandes
  // en el riel, paneles bajo demanda. El mapa manda; los paneles asisten.
  const [panelAbierto, setPanelAbierto] = useState<'construir' | 'capas' | 'pot' | null>(null);
  const [categoriaAbierta, setCategoriaAbierta] = useState<string>('produccion');
  const alternarPanel = (panel: 'construir' | 'capas' | 'pot') =>
    setPanelAbierto(panelAbierto === panel ? null : panel);
  const state = game.simulation.state;
  const selected = state.buildings.find((building) => building.id === game.selectedId);
  const selectedVehicle = game.selectedVehicleId === null ? undefined
    : state.vehicles.find((vehicle) => vehicle.id === game.selectedVehicleId);
  const unemployed = state.citizens.filter((citizen) => citizen.jobId === null).length;
  const count = (type: BuildingType) => state.buildings.filter((building) => building.type === type).length;
  const contractGood = state.contract.good;
  const exported = Math.floor(state.stats.exported[contractGood] ?? 0);
  let secondStep = {
    done: count('sugarcaneFarm') >= 3,
    title: 'Construya tres cultivos de caña',
    detail: `${count('sugarcaneFarm')} / 3 · Extienda la carretera hacia el este.`,
  };
  let thirdStep = {
    done: count('sugarMill') >= 1,
    title: 'Levante un ingenio',
    detail: 'La caña se procesa antes de exportarse.',
  };
  if (contractGood === 'coffee') {
    secondStep = {
      done: count('maizeFarm') > 0 && count('loggingCamp') > 0 && count('sawmill') > 0,
      title: 'Prepare alimento y madera',
      detail: 'Maíz, campamento y aserradero · La obra exige 6 maderas.',
    };
    thirdStep = {
      done: count('coffeeFarm') > 0 && count('coffeeProcessor') > 0,
      title: 'Construya cafetal y beneficio',
      detail: 'Use la capa Relieve para encontrar una ladera apta.',
    };
  } else if (contractGood === 'cheese') {
    secondStep = {
      done: count('maizeFarm') > 0 && count('loggingCamp') > 0 && count('sawmill') > 0,
      title: 'Prepare alimento y madera',
      detail: 'La finca consume maíz y la quesería exige 5 maderas.',
    };
    thirdStep = {
      done: count('cattleRanch') > 0 && count('dairy') > 0,
      title: 'Levante finca y quesería',
      detail: 'Maíz → leche → queso madurado.',
    };
  } else if (contractGood === 'planks') {
    secondStep = {
      done: count('loggingCamp') > 0,
      title: 'Construya un campamento maderero',
      detail: 'Debe quedar junto a una zona forestal.',
    };
    thirdStep = {
      done: count('sawmill') > 0,
      title: 'Construya un aserradero',
      detail: 'Los troncos se transforman en madera exportable.',
    };
  }
  const latestEvents = state.events.slice(0, 4);

  return (
    <div class="game-ui">
      <header class="top-hud">
        <div class="brand">
          <span class="brand-mark">C</span>
          <div><strong>SIMULADOR DE DESARROLLO ECONÓMICO Y PLANIFICACIÓN URBANA</strong><small>{cityTier(state.citizens.length).name} · evolución económica</small></div>
        </div>
        {(state.effects ?? []).length > 0 && (
          <div class="top-stat effects-stat" title="Eventos de ciudad activos">
            <span>Alerta</span>
            <strong class="warning-text">{(state.effects ?? []).map((effect) =>
              effect.kind === 'portClosed' ? 'Puerto cerrado'
                : effect.kind === 'cropPlague' ? 'Plaga en cultivos'
                : 'Invierno fuerte').join(' · ')}</strong>
            <small>hasta {formatDate(Math.min(...(state.effects ?? []).map((effect) => effect.untilTick)))}</small>
          </div>
        )}
        <a class="brand-back" href="/dominios-3d/" title="Volver al libro 3D del SIIED">‹ SIIED</a>
        <div class="time-controls">
          <div class="date-display"><strong>{formatDate(state.tick)}</strong><small>1 hora por ciclo</small></div>
          <div class="speed-buttons">
            <button class={state.speed === 0 ? 'active' : ''} onClick={() => game.setSpeed(0)} title="Pausa (Espacio)">Ⅱ</button>
            {([0.25, 0.5, 1, 2, 4] as const).map((speed) => <button class={state.speed === speed ? 'active' : ''} onClick={() => game.setSpeed(speed)} title={speed < 1 ? `Ritmo pausado — un día dura ${Math.round(12 / speed)} segundos` : undefined}>×{speed}</button>)}
          </div>
        </div>
      </header>

      {/* Riel de herramientas: botones grandes, un panel a la vez */}
      <nav class="tool-rail">
        <button class={`rail-button ${panelAbierto === 'construir' ? 'active' : ''}`}
          onClick={() => alternarPanel('construir')} title="Construir — ordenanzas del Distrito">
          <i class="fa-solid fa-hammer" /><span>Construir</span>
        </button>
        <button class={`rail-button ${game.tool?.kind === 'road' ? 'active' : ''}`}
          onClick={() => game.setTool(game.tool?.kind === 'road' ? null : { kind: 'road' })}
          title={`Carretera — arrastre para construir · ${money(ROAD_COST)} / tramo`}>
          <i class="fa-solid fa-road" /><span>Vías</span>
        </button>
        <button class={`rail-button ${panelAbierto === 'capas' ? 'active' : ''}`}
          onClick={() => alternarPanel('capas')} title="Capas de lectura del territorio">
          <i class="fa-solid fa-layer-group" /><span>Capas</span>
        </button>
        <button class={`rail-button ${panelAbierto === 'pot' ? 'active' : ''}`}
          onClick={() => alternarPanel('pot')} title="POT — uso del suelo">
          <i class="fa-solid fa-map" /><span>POT</span>
        </button>
        {game.tool && (
          <button class="rail-button rail-cancel" onClick={() => game.setTool(null)} title="Cancelar herramienta activa">
            <i class="fa-solid fa-xmark" /><span>Cancelar</span>
          </button>
        )}
      </nav>

      {panelAbierto === 'construir' && (
        <aside class="flyout panel build-flyout">
          <div class="panel-heading"><div><span class="section-eyebrow">Ordenanzas</span><h2>Construir</h2></div>
            {game.tool?.kind === 'building' && <button class="text-button rotate-hint" onClick={() => game.rotateTool()}>Girar ⟳ {game.rotation * 90}°</button>}
            <button class="text-button" onClick={() => setPanelAbierto(null)}>Cerrar ×</button>
          </div>
          <div class="build-list">
            {(['infraestructura', 'poblacion', 'produccion', 'turismo', 'comercio'] as const).map((category) => (
              <section class="build-category" key={category}>
                <button class={`category-toggle ${categoriaAbierta === category ? 'open' : ''}`}
                  onClick={() => setCategoriaAbierta(categoriaAbierta === category ? '' : category)}>
                  <span>{CATEGORY_NAMES[category]}</span>
                  <i class={`fa-solid fa-chevron-${categoriaAbierta === category ? 'up' : 'down'}`} />
                </button>
                {categoriaAbierta === category &&
                  BUILD_ORDER.filter((type) => BUILDINGS[type].category === category)
                    .map((type) => <BuildButton game={game} type={type} key={type} alElegir={() => setPanelAbierto(null)} />)}
              </section>
            ))}
          </div>
        </aside>
      )}

      {panelAbierto === 'capas' && (
        <aside class="flyout panel">
          <div class="panel-heading"><div><span class="section-eyebrow">Lectura territorial</span><h2>Capas del mapa</h2></div>
            <button class="text-button" onClick={() => setPanelAbierto(null)}>Cerrar ×</button>
          </div>
          <div class="flyout-options">
            {([['terrain', 'Terreno', 'fa-mountain'], ['fertility', 'Fertilidad', 'fa-seedling'],
              ['elevation', 'Relieve', 'fa-mountain-sun'], ['logistics', 'Rutas', 'fa-route'],
              ['zoning', 'POT', 'fa-map'], ['empleo', 'Empleo', 'fa-users'],
              ['trafico', 'Tráfico', 'fa-truck-moving']] as Array<[MapOverlay, string, string]>).map(([overlay, label, icon]) => (
              <button class={`flyout-option ${game.overlay === overlay ? 'active' : ''}`} onClick={() => game.setOverlay(overlay)}>
                <i class={`fa-solid ${icon}`} /><span>{label}</span>
              </button>
            ))}
          </div>
        </aside>
      )}

      {panelAbierto === 'pot' && (
        <aside class="flyout panel">
          <div class="panel-heading"><div><span class="section-eyebrow">Plan de ordenamiento</span><h2>Uso del suelo</h2></div>
            <button class="text-button" onClick={() => setPanelAbierto(null)}>Cerrar ×</button>
          </div>
          <div class="flyout-options">
            {(['residencial', 'comercial', 'industrial', 'rural', 'verde'] as Zone[]).map((zone) => (
              <button key={zone} class={`flyout-option ${game.tool?.kind === 'zone' && game.tool.zone === zone ? 'active' : ''}`}
                onClick={() => { game.setTool({ kind: 'zone', zone }); setPanelAbierto(null); }}>
                <i class={`fa-solid ${ZONE_ICONS[zone]}`} /><span>{zone}</span>
              </button>
            ))}
            <button class={`flyout-option ${game.tool?.kind === 'zone' && game.tool.zone === null ? 'active' : ''}`}
              onClick={() => { game.setTool({ kind: 'zone', zone: null }); setPanelAbierto(null); }}>
              <i class="fa-solid fa-xmark" /><span>retirar uso</span>
            </button>
          </div>
          <small class="pot-counts">Viv {zoneCounts(state.zoning ?? {}).residencial} · Com {zoneCounts(state.zoning ?? {}).comercial} · Ind {zoneCounts(state.zoning ?? {}).industrial} · Agr {zoneCounts(state.zoning ?? {}).rural} · Ver {zoneCounts(state.zoning ?? {}).verde}</small>
          <small class="pot-rule">Ind ≤ 2×Ver · Viv ≤ 2×(Com+Ver) · río = solo verde</small>
        </aside>
      )}

      <aside class="kpi-strip panel">
        <div class="kpi" title={`Balance del último día: ${money(state.stats.lastDailyBalance)}`}>
          <span>Tesorería</span>
          <strong class={state.money < 0 ? 'danger-text' : ''}>{money(state.money)}</strong>
        </div>
        <button class="kpi kpi-button" onClick={() => setShowPopulation(true)} title="Abrir registro de ciudadanos">
          <span>Población</span>
          <strong>{state.citizens.length}{unemployed > 0 ? <small class="kpi-alert">{unemployed} sin empleo</small> : null}</strong>
        </button>
        <div class="kpi" title="Cobertura de alimentación del último día">
          <span>Alimento</span>
          <strong class={state.stats.foodSatisfaction < 70 ? 'danger-text' : ''}>{state.stats.foodSatisfaction} %</strong>
        </div>
        {(state.tourism?.visitors ?? 0) > 0 && (
          <div class="kpi"><span>Visitantes</span><strong>{state.tourism?.visitors}</strong></div>
        )}
        <div class="kpi-actions">
          <button onClick={() => setShowAlmanac(true)} title="Almanaque — estadísticas de la ciudad"><i class="fa-solid fa-chart-column" /></button>
          <button onClick={() => game.saveGame()} title="Guardar partida"><i class="fa-solid fa-floppy-disk" /></button>
          <button onClick={() => game.loadGame()} title="Cargar partida"><i class="fa-solid fa-folder-open" /></button>
          <button onClick={() => { const next = !muted; setMuted(next); audio.setMuted(next); }} title={muted ? 'Activar sonido' : 'Silenciar'}>
            <i class={`fa-solid ${muted ? 'fa-volume-xmark' : 'fa-volume-high'}`} />
          </button>
        </div>
      </aside>

      <aside class="side-panel panel">
        {selected ? <BuildingPanel game={game} building={selected} />
          : selectedVehicle ? <VehiclePanel game={game} vehicle={selectedVehicle} />
            : game.selectedTile !== null ? <TilePanel game={game} index={game.selectedTile} /> : (
          <>
            <ContractCard game={game} />
            <section class="guide-card">
              <div class="section-eyebrow">Primer plan de desarrollo</div>
              <h3>Del surco al Distrito</h3>
              <ol class="objective-list">
                <li class={state.contract.status !== 'available' ? 'done' : ''}><span>{state.contract.status !== 'available' ? '✓' : '1'}</span><div><strong>Acepte el contrato</strong><small>Tiene {state.contract.durationDays} días para completarlo.</small></div></li>
                <li class={secondStep.done ? 'done' : ''}><span>{secondStep.done ? '✓' : '2'}</span><div><strong>{secondStep.title}</strong><small>{secondStep.detail}</small></div></li>
                <li class={thirdStep.done ? 'done' : ''}><span>{thirdStep.done ? '✓' : '3'}</span><div><strong>{thirdStep.title}</strong><small>{thirdStep.detail}</small></div></li>
                <li class={exported >= state.contract.target ? 'done' : ''}><span>{exported >= state.contract.target ? '✓' : '4'}</span><div><strong>Exporte {state.contract.target} {GOODS[contractGood].unit}</strong><small>{exported} / {state.contract.target} · Los camiones consolidan cargas.</small></div></li>
              </ol>
              <div class="guide-tip"><strong>Consejo</strong>Construya también maíz antes de que se agoten las 24 unidades iniciales del mercado.</div>
            </section>
          </>
        )}
      </aside>

      <section class="event-feed">
        {latestEvents.map((event) => <div class={`event-item ${event.tone}`} key={event.id}><span>D{Math.floor(event.tick / 24) + 1} · {String(event.tick % 24).padStart(2, '0')}h</span><p>{event.message}</p></div>)}
      </section>

      <footer class="status-bar">
        <span class="hover-message">{game.hoverMessage || game.notice || 'Seleccione un edificio o una orden de construcción.'}</span>
        <span class="camera-help"><strong>WASD</strong> mover · <strong>Q/E</strong> rotar · <strong>Rueda</strong> zoom · <strong>Espacio</strong> pausa</span>
      </footer>

      {state.gameOver && (
        <div class="gameover-overlay">
          <div class="gameover-card">
            <span class="section-eyebrow">Fin de la administración</span>
            <h2>El Distrito quebró</h2>
            <p>{state.gameOver.reason}</p>
            <small>La partida quedó congelada en el {formatDate(state.gameOver.tick)}. Puede cargar una partida anterior o recargar la página para empezar de nuevo.</small>
            <button onClick={() => game.loadGame()}>Cargar partida guardada</button>
          </div>
        </div>
      )}
      {game.stuckHint && (
        <div class="stuck-hint">
          <i class="fa-solid fa-lightbulb" />
          <p>{game.stuckHint}</p>
          <button onClick={() => game.dismissStuckHint()} title="Entendido">×</button>
        </div>
      )}
      {game.notice && <div class="toast">{game.notice}</div>}
      {showPopulation && <PopulationTable state={state} onClose={() => setShowPopulation(false)} />}
      {showAlmanac && <Almanac game={game} onClose={() => setShowAlmanac(false)} />}
    </div>
  );
}
