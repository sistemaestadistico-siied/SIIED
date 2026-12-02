import { useEffect, useRef, useState } from 'preact/hooks';
import { GOODS } from '../data/definitions';
import type { GameController } from '../game/GameController';
import type { GoodId } from '../sim/types';
import { buildAlmanac, employmentRate } from './almanac';
import { CALI_REAL, lecturaEspejo, medirSimulacion, TRANSFORMACION_LABEL } from './caliReal';
import { money } from './format';
import { historia } from './history';

type AlmanacTab = 'poblacion' | 'edificios' | 'economia' | 'flota' | 'espejo';

const TABS: Array<[AlmanacTab, string]> = [
  ['poblacion', 'Población'],
  ['edificios', 'Edificios'],
  ['economia', 'Economía'],
  ['espejo', 'Espejo'],
  ['flota', 'Flota'],
];

const ACTIVITY_NAMES = {
  home: 'En casa', toWork: 'Hacia el trabajo', work: 'Trabajando', toHome: 'Regresando',
};

const VEHICLE_NAMES = {
  idle: 'En depósito', toPickup: 'Va a recoger', loading: 'Cargando',
  toDelivery: 'Va a entregar', unloading: 'Descargando', returning: 'Regresa',
};

/* ── Gráficos Plotly (misma librería que usa subtema_detalle del SIIED,
      cargada en la plantilla Django antes del bundle) ── */
const PLOT_FONT = { color: '#a9b8ad', size: 9, family: "'DM Sans', system-ui, sans-serif" };
const PLOT_BASE = {
  margin: { l: 52, r: 14, t: 8, b: 32 },
  paper_bgcolor: 'rgba(0,0,0,0)',
  plot_bgcolor: 'rgba(0,0,0,0)',
  font: PLOT_FONT,
  xaxis: { gridcolor: 'rgba(255,255,255,.06)', zerolinecolor: 'rgba(255,255,255,.12)' },
  yaxis: { gridcolor: 'rgba(255,255,255,.06)', zerolinecolor: 'rgba(255,255,255,.12)' },
  showlegend: true,
  legend: { orientation: 'h', y: 1.18, font: PLOT_FONT },
  hoverlabel: { bgcolor: '#16241d', bordercolor: '#3d5347', font: PLOT_FONT },
};
const SERIES_COLORS = ['#6fb3e8', '#4ecdb0', '#e8b45e', '#e38371', '#a78bfa', '#7dc383'];

function Chart({ traces, layout = {}, height = 215 }: { traces: object[]; layout?: object; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const plotly = (window as { Plotly?: any }).Plotly;
    if (!plotly || !ref.current) return;
    plotly.react(ref.current, traces, { ...PLOT_BASE, ...layout }, { responsive: true, displaylogo: false });
    return () => { try { plotly.purge(ref.current); } catch { /* noop */ } };
  });
  return <div class="almanac-chart" ref={ref} style={{ height: `${height}px` }} />;
}

/* Selector de desagregación — mismo lenguaje que los filtros del
   subtema_detalle del SIIED (label + select encima del gráfico). */
function Desglose({ label, value, options, onChange }: {
  label: string; value: string; options: Array<[string, string]>; onChange: (v: string) => void;
}) {
  return (
    <div class="almanac-desglose">
      <label>{label}</label>
      <select value={value} onChange={(e) => onChange((e.target as HTMLSelectElement).value)}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </div>
  );
}

function NotaSinHistorico() {
  return <p class="almanac-nota">Los datos históricos se acumulan día a día de simulación; siga jugando para ver la serie.</p>;
}

function StatCard({ label, value, tone = 'normal', hint }: { label: string; value: string; tone?: 'normal' | 'positive' | 'warning'; hint?: string }) {
  return (
    <div class={`almanac-stat ${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function Almanac({ game, onClose }: { game: GameController; onClose: () => void }) {
  const [tab, setTab] = useState<AlmanacTab>('poblacion');
  const [vistaPop, setVistaPop] = useState('historico');
  const [vistaEdi, setVistaEdi] = useState('tipo');
  const [vistaEco, setVistaEco] = useState('tesoreria');
  const [vistaFlo, setVistaFlo] = useState('historico');
  const state = game.simulation.state;
  const summary = buildAlmanac(state);
  const contractGood = GOODS[summary.economy.contract.good as GoodId];
  const dias = historia.map((m) => `Día ${m.dia}`);
  const haySerie = historia.length >= 2;

  return (
    <div class="modal-backdrop" onClick={onClose}>
      <section class="almanac-modal" onClick={(event) => event.stopPropagation()}>
        <header class="modal-header almanac-header">
          <div>
            <div class="section-eyebrow">Registro oficial</div>
            <h2>Almanaque de Cali</h2>
            <p>Población, infraestructura, economía y transporte — con series y desagregaciones.</p>
          </div>
          <button class="icon-button" onClick={onClose} aria-label="Cerrar almanaque">×</button>
        </header>

        <nav class="almanac-tabs">
          {TABS.map(([id, label]) => (
            <button key={id} class={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </nav>

        {tab === 'poblacion' && (
          <div class="almanac-body">
            <div class="almanac-grid">
              <StatCard label="Ciudadanos" value={String(summary.population.total)} hint="Registros individuales simulados" />
              <StatCard label="Empleo" value={`${employmentRate(summary)} %`} tone="positive" hint={`${summary.population.employed} con empleo`} />
              <StatCard label="Desempleo" value={String(summary.population.unemployed)} tone={summary.population.unemployed > 6 ? 'warning' : 'normal'} hint="Ciudadanos sin plaza asignada" />
              <StatCard label="Alimentación" value={`${summary.population.foodSatisfaction} %`} tone={summary.population.foodSatisfaction < 70 ? 'warning' : 'positive'} hint={`Estado medio: ${summary.population.averageFood} %`} />
            </div>

            <div class="almanac-desglose-row">
              <Desglose label="Desagregación" value={vistaPop} onChange={setVistaPop}
                options={[['historico', 'Serie diaria: población y empleo'], ['rutina', 'Rutina actual por actividad'], ['alimentacion', 'Cobertura de alimentación']]} />
            </div>
            {vistaPop === 'historico' && (haySerie
              ? <Chart traces={[
                  { x: dias, y: historia.map((m) => m.poblacion), name: 'Ciudadanos', type: 'scatter', mode: 'lines', line: { color: SERIES_COLORS[0], width: 2 } },
                  { x: dias, y: historia.map((m) => m.empleados), name: 'Con empleo', type: 'scatter', mode: 'lines', line: { color: SERIES_COLORS[1], width: 2 } },
                  { x: dias, y: historia.map((m) => m.poblacion - m.empleados), name: 'Desempleados', type: 'scatter', mode: 'lines', line: { color: SERIES_COLORS[3], width: 1.5, dash: 'dot' } },
                ]} />
              : <NotaSinHistorico />)}
            {vistaPop === 'rutina' && (
              <Chart height={230} traces={[{
                type: 'pie', hole: .55,
                labels: Object.keys(summary.population.activities).map((a) => ACTIVITY_NAMES[a as keyof typeof ACTIVITY_NAMES]),
                values: Object.values(summary.population.activities),
                marker: { colors: SERIES_COLORS },
                textinfo: 'label+percent', hoverinfo: 'label+value+percent',
              }]} layout={{ showlegend: false }} />)}
            {vistaPop === 'alimentacion' && (haySerie
              ? <Chart traces={[{
                  x: dias, y: historia.map((m) => m.satisfaccion), name: 'Cobertura %',
                  type: 'scatter', mode: 'lines', fill: 'tozeroy', fillcolor: 'rgba(78,205,176,.14)',
                  line: { color: SERIES_COLORS[1], width: 2 },
                }]} layout={{ showlegend: false, yaxis: { ...PLOT_BASE.yaxis, range: [0, 105] } }} />
              : <NotaSinHistorico />)}

            <h3>Rutinas actuales</h3>
            <div class="almanac-table-wrap">
              <table class="almanac-table">
                <thead><tr><th>Actividad</th><th>Ciudadanos</th><th>Proporción</th></tr></thead>
                <tbody>
                  {Object.entries(summary.population.activities).map(([activity, count]) => (
                    <tr key={activity}>
                      <td>{ACTIVITY_NAMES[activity as keyof typeof ACTIVITY_NAMES]}</td>
                      <td><strong>{count}</strong></td>
                      <td>{Math.round((count / Math.max(1, summary.population.total)) * 100)} %</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'edificios' && (
          <div class="almanac-body">
            <div class="almanac-grid">
              <StatCard label="Edificios" value={String(summary.buildings.total)} hint="Incluye obras en curso" />
              <StatCard label="Operativos" value={String(summary.buildings.active)} tone="positive" />
              <StatCard label="En obra" value={String(summary.buildings.blueprint)} tone="warning" hint="Requieren obreros y materiales" />
              <StatCard label="Detenidos" value={String(summary.buildings.disabled)} tone={summary.buildings.disabled > 0 ? 'warning' : 'normal'} />
              <StatCard label="Empleo creado" value={`${summary.buildings.jobsFilled} / ${summary.buildings.jobsTotal}`} hint="Plazas cubiertas" />
            </div>

            <div class="almanac-desglose-row">
              <Desglose label="Desagregación" value={vistaEdi} onChange={setVistaEdi}
                options={[['tipo', 'Por tipo de edificio'], ['estado', 'Por estado de operación']]} />
            </div>
            {vistaEdi === 'tipo' && (
              summary.buildings.byType.length
                ? <Chart height={Math.max(200, summary.buildings.byType.length * 26 + 60)} traces={[{
                    type: 'bar', orientation: 'h',
                    x: summary.buildings.byType.map((b) => b.count),
                    y: summary.buildings.byType.map((b) => b.name),
                    marker: { color: SERIES_COLORS[0] },
                  }]} layout={{ showlegend: false, margin: { ...PLOT_BASE.margin, l: 130 } }} />
                : <NotaSinHistorico />)}
            {vistaEdi === 'estado' && (
              <Chart height={220} traces={[{
                type: 'bar',
                x: ['Operativos', 'En obra', 'Detenidos'],
                y: [summary.buildings.active, summary.buildings.blueprint, summary.buildings.disabled],
                marker: { color: [SERIES_COLORS[1], SERIES_COLORS[2], SERIES_COLORS[3]] },
              }]} layout={{ showlegend: false }} />)}

            <h3>Inventario por edificio</h3>
            <div class="almanac-table-wrap">
              <table class="almanac-table">
                <thead><tr><th>Mercancía</th><th>Entradas</th><th>Salidas</th><th>Reservadas</th></tr></thead>
                <tbody>
                  {summary.inventory.map((item) => (
                    <tr key={item.good}>
                      <td>{item.name}</td>
                      <td><strong>{Math.floor(item.inputs)}</strong></td>
                      <td><strong>{Math.floor(item.outputs)}</strong></td>
                      <td>{Math.floor(item.reserved)}</td>
                    </tr>
                  ))}
                  {summary.inventory.length === 0 && <tr><td colspan={4} class="empty-state">Todavía no hay mercancías almacenadas.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'economia' && (
          <div class="almanac-body">
            <div class="almanac-grid">
              <StatCard label="Tesorería" value={money(summary.economy.money)} tone={summary.economy.money < 0 ? 'warning' : 'positive'} />
              <StatCard label="Gasto diario base" value={money(summary.economy.dailyBalance)} tone={summary.economy.dailyBalance < -250 ? 'warning' : 'normal'} hint="Nómina y mantenimiento" />
              <StatCard label="Contrato" value={`${summary.economy.contract.progress} / ${summary.economy.contract.target}`} hint={`${contractGood.name} · prima ${money(summary.economy.contract.reward)}`} />
            </div>

            <div class="almanac-desglose-row">
              <Desglose label="Desagregación" value={vistaEco} onChange={setVistaEco}
                options={[['tesoreria', 'Tesorería diaria'], ['exportValor', 'Exportaciones por valor'], ['exportUnidades', 'Exportaciones por unidades'], ['contable', 'Balance por categoría']]} />
            </div>
            {vistaEco === 'tesoreria' && (haySerie
              ? <Chart traces={[{
                  x: dias, y: historia.map((m) => m.dinero), name: 'Tesorería',
                  type: 'scatter', mode: 'lines', fill: 'tozeroy', fillcolor: 'rgba(111,179,232,.12)',
                  line: { color: SERIES_COLORS[0], width: 2 },
                }]} layout={{ showlegend: false }} />
              : <NotaSinHistorico />)}
            {vistaEco === 'exportValor' && (
              summary.economy.exported.length
                ? <Chart traces={[{
                    type: 'bar',
                    x: summary.economy.exported.map((e) => e.name),
                    y: summary.economy.exported.map((e) => e.value),
                    marker: { color: SERIES_COLORS[2] },
                  }]} layout={{ showlegend: false, yaxis: { ...PLOT_BASE.yaxis, title: { text: '$' } } }} />
                : <NotaSinHistorico />)}
            {vistaEco === 'exportUnidades' && (
              summary.economy.exported.length
                ? <Chart traces={[{
                    type: 'bar',
                    x: summary.economy.exported.map((e) => e.name),
                    y: summary.economy.exported.map((e) => e.amount),
                    marker: { color: SERIES_COLORS[1] },
                  }]} layout={{ showlegend: false, yaxis: { ...PLOT_BASE.yaxis, title: { text: 'unidades' } } }} />
                : <NotaSinHistorico />)}
            {vistaEco === 'contable' && (
              summary.economy.ledger.length
                ? <Chart traces={[{
                    type: 'bar',
                    x: summary.economy.ledger.map((e) => e.category),
                    y: summary.economy.ledger.map((e) => e.amount),
                    marker: { color: summary.economy.ledger.map((e) => e.amount >= 0 ? SERIES_COLORS[1] : SERIES_COLORS[3]) },
                  }]} layout={{ showlegend: false }} />
                : <NotaSinHistorico />)}

            <div class="almanac-two-columns">
              <div>
                <h4>Exportadas</h4>
                <div class="almanac-table-wrap">
                  <table class="almanac-table">
                    <thead><tr><th>Mercancía</th><th>Cantidad</th><th>Valor</th></tr></thead>
                    <tbody>
                      {summary.economy.exported.map((item) => (
                        <tr key={item.good}><td>{item.name}</td><td><strong>{item.amount}</strong></td><td class="positive-text">{money(item.value)}</td></tr>
                      ))}
                      {summary.economy.exported.length === 0 && <tr><td colspan={3} class="empty-state">Sin exportaciones despachadas.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
              <div>
                <h4>Importadas</h4>
                <div class="almanac-table-wrap">
                  <table class="almanac-table">
                    <thead><tr><th>Mercancía</th><th>Cantidad</th></tr></thead>
                    <tbody>
                      {summary.economy.imported.map((item) => (
                        <tr key={item.good}><td>{item.name}</td><td><strong>{item.amount}</strong></td></tr>
                      ))}
                      {summary.economy.imported.length === 0 && <tr><td colspan={2} class="empty-state">Sin importaciones recibidas.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
            <h3>Registros contables</h3>
            <div class="almanac-table-wrap">
              <table class="almanac-table">
                <thead><tr><th>Categoría</th><th>Saldo</th></tr></thead>
                <tbody>
                  {summary.economy.ledger.map((entry) => (
                    <tr key={entry.category}>
                      <td>{entry.category}</td>
                      <td class={entry.amount < 0 ? 'danger-text' : 'positive-text'}>{money(entry.amount)}</td>
                    </tr>
                  ))}
                  {summary.economy.ledger.length === 0 && <tr><td colspan={2} class="empty-state">Sin movimientos registrados.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'espejo' && (() => {
          const sim = medirSimulacion(state);
          const escalones = ['crudo', 'primera', 'alta'] as const;
          return (
          <div class="almanac-body">
            <div class="almanac-grid">
              <StatCard label="Su desempleo" value={`${sim.desempleoPct} %`}
                tone={sim.desempleoPct > CALI_REAL.desempleoPct ? 'warning' : 'positive'}
                hint={`Cali real: ${CALI_REAL.desempleoPct} %`} />
              <StatCard label="Canasta exportadora" value={sim.totalExportado > 0 ? `${sim.exportaciones.alta} % valor agregado` : 'sin exportar'}
                tone={sim.exportaciones.alta > CALI_REAL.exportaciones.alta ? 'positive' : 'normal'}
                hint={`Valle real: ${CALI_REAL.exportaciones.alta} %`} />
            </div>

            <Chart height={230} traces={[
              {
                type: 'bar', name: 'Su Distrito',
                x: escalones.map((e) => TRANSFORMACION_LABEL[e]),
                y: escalones.map((e) => sim.exportaciones[e]),
                marker: { color: SERIES_COLORS[0] },
              },
              {
                type: 'bar', name: 'Valle real',
                x: escalones.map((e) => TRANSFORMACION_LABEL[e]),
                y: escalones.map((e) => CALI_REAL.exportaciones[e]),
                marker: { color: SERIES_COLORS[3] },
              },
            ]} layout={{ showlegend: true, barmode: 'group', yaxis: { title: { text: '% del valor exportado', font: PLOT_FONT }, gridcolor: 'rgba(255,255,255,.06)' } }} />

            <div class="espejo-lectura">
              <i class="fa-solid fa-scale-balanced" />
              <p>{lecturaEspejo(sim)}</p>
            </div>
            <p class="almanac-nota">Referencia real: {CALI_REAL.fuente}. Las series del Distrito son su propia simulación — el contraste es la lección.</p>
          </div>
          );
        })()}

        {tab === 'flota' && (
          <div class="almanac-body">
            <div class="almanac-grid">
              <StatCard label="Camiones" value={String(summary.fleet.total)} hint="Vehículos registrados" />
              <StatCard label="Carga en tránsito" value={String(summary.fleet.cargoUnits)} hint="Unidades a bordo" />
              <StatCard label="Red vial" value={`${summary.fleet.roadTiles} tramos`} tone="positive" hint="Doble carril" />
              <StatCard label="Camiones libres" value={String(summary.fleet.byActivity.idle)} tone={summary.fleet.byActivity.idle === 0 ? 'warning' : 'normal'} />
            </div>

            <div class="almanac-desglose-row">
              <Desglose label="Desagregación" value={vistaFlo} onChange={setVistaFlo}
                options={[['historico', 'Serie diaria: flota y carga'], ['estados', 'Estado actual de la flota']]} />
            </div>
            {vistaFlo === 'historico' && (haySerie
              ? <Chart traces={[
                  { x: dias, y: historia.map((m) => m.camiones), name: 'Camiones', type: 'scatter', mode: 'lines', line: { color: SERIES_COLORS[0], width: 2 } },
                  { x: dias, y: historia.map((m) => m.carga), name: 'Carga a bordo', type: 'scatter', mode: 'lines', line: { color: SERIES_COLORS[2], width: 2 }, yaxis: 'y2' },
                ]} layout={{ yaxis2: { overlaying: 'y', side: 'right', gridcolor: 'rgba(0,0,0,0)', zeroline: false } }} />
              : <NotaSinHistorico />)}
            {vistaFlo === 'estados' && (
              <Chart height={230} traces={[{
                type: 'pie', hole: .55,
                labels: Object.keys(summary.fleet.byActivity).map((a) => VEHICLE_NAMES[a as keyof typeof VEHICLE_NAMES]),
                values: Object.values(summary.fleet.byActivity),
                marker: { colors: SERIES_COLORS },
                textinfo: 'label+percent', hoverinfo: 'label+value+percent',
              }]} layout={{ showlegend: false }} />)}

            <h3>Estado de la flota</h3>
            <div class="almanac-table-wrap">
              <table class="almanac-table">
                <thead><tr><th>Estado</th><th>Camiones</th></tr></thead>
                <tbody>
                  {Object.entries(summary.fleet.byActivity).map(([activity, count]) => (
                    <tr key={activity}><td>{VEHICLE_NAMES[activity as keyof typeof VEHICLE_NAMES]}</td><td><strong>{count}</strong></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
