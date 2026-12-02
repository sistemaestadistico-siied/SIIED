import { render } from 'preact';
import { App } from './ui/App';
import { GameController } from './game/GameController';
import { initHistoria } from './ui/history';
import './style.css';

const root = document.getElementById('app');
if (!root) throw new Error('No se encontró la raíz de la aplicación.');

const world = document.createElement('div');
world.className = 'world-host';
root.appendChild(world);

const game = new GameController(world);
initHistoria(game);
const ui = document.createElement('div');
root.appendChild(ui);
render(<App game={game} />, ui);

if (import.meta.hot) import.meta.hot.dispose(() => game.dispose());
