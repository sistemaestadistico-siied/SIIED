/* Don Datico Presentador — flujo de voz.
 * STT (Web Speech API) → POST /dondatico/voz/consultar/ → bloques en el
 * panel + TTS (POST /tts/) → audio con AnalyserNode alimentando el
 * lip-sync del presentador 3D. Sin dependencias de módulo: corre como
 * script clásico leyendo window.DD_VOZ y window.DDPresentador.
 */
(function () {
    'use strict';
    const CFG = window.DD_VOZ || {};
    const $ = id => document.getElementById(id);

    const stage = $('dvz-stage'), loading = $('dvz-loading'),
          estado = $('dvz-estado'), estadoTxt = $('dvz-estado-txt'),
          caption = $('dvz-caption'), mic = $('dvz-mic'),
          panel = $('dvz-panel'), vacio = $('dvz-vacio'),
          hint = $('dvz-hint');

    const esc = s => String(s == null ? '' : s)
        .replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const prosa = s => `<p>${esc(s).replace(/\n{2,}/g, '</p><p>')
        .replace(/\n/g, '<br>')}</p>`;
    const esMovil = () => matchMedia('(max-width: 1023px)').matches;

    let modo = 'auto';
    let ocupado = false;       // hay consulta/voz en curso
    let audio = null;          // <audio> del TTS en curso
    let vozGen = 0;            // invalida hablar() en vuelo (teatro vs respuesta)
    let analyser = null, analyserBuf = null;

    // ------------------------------------------------------------------
    // Estado del avatar + UI
    // ------------------------------------------------------------------
    const LABELS = {
        idle: 'Listo', escuchando: 'Escuchando…',
        pensando: 'Pensando…', hablando: 'Hablando…',
    };
    function setEstado(s) {
        estado.dataset.estado = s;
        estadoTxt.textContent = LABELS[s] || s;
        if (window.DDPresentador) window.DDPresentador.setState(s);
        mic.classList.toggle('escuchando', s === 'escuchando');
    }

    function setCaption(txt) { caption.textContent = txt || ''; }

    // ------------------------------------------------------------------
    // STT — Web Speech API (mismo patrón que el chat)
    // ------------------------------------------------------------------
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    let recog = null, escuchando = false, transcripcion = '';

    function soportaSTT() { return !!SR; }

    function nuevaRecog() {
        const r = new SR();
        r.lang = 'es-CO';
        r.interimResults = true;
        r.continuous = !esMovil();
        r.onresult = e => {
            let interim = '';
            for (let i = e.resultIndex; i < e.results.length; i++) {
                const frag = e.results[i][0].transcript;
                if (e.results[i].isFinal) transcripcion += frag + ' ';
                else interim += frag;
            }
            setCaption((transcripcion + interim).trim());
        };
        r.onerror = e => {
            detenerEscucha();
            if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
                avisar('El navegador bloqueó el micrófono. '
                     + 'Escribe la consulta o permite el acceso.');
            } else if (e.error !== 'aborted' && e.error !== 'no-speech') {
                avisar('No pude escuchar (' + e.error + '). Intenta de nuevo.');
            }
        };
        r.onend = () => {
            if (!escuchando) return;
            escuchando = false;
            const texto = transcripcion.trim();
            transcripcion = '';
            if (texto) consultar(texto);
            else setEstado('idle');
        };
        return r;
    }

    function iniciarEscucha() {
        if (!soportaSTT()) { avisar('Este navegador no soporta entrada de voz. Usa Chrome o Edge.'); return; }
        vozGen++;                                  // barge-in invalida lo pendiente
        if (audio) { audio.pause(); audio = null; }   // barge-in
        try { speechSynthesis.cancel(); } catch (e) {}
        nativoHablando = false; nativoPulso = 0;
        try { recog = nuevaRecog(); recog.start(); } catch (e) { return; }
        escuchando = true; transcripcion = '';
        setCaption('Te escucho…');
        setEstado('escuchando');
    }

    function detenerEscucha() {
        if (recog) { try { recog.stop(); } catch (e) {} }
    }

    mic.addEventListener('click', () => {
        if (escuchando) { detenerEscucha(); return; }
        iniciarEscucha();
    });

    // Pantalla completa del escenario
    const btnFs = $('dvz-fs');
    if (btnFs) btnFs.addEventListener('click', () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else if (stage.requestFullscreen) stage.requestFullscreen();
    });
    document.addEventListener('fullscreenchange', () => {
        const ic = btnFs && btnFs.querySelector('i');
        if (ic) {
            ic.classList.toggle('fa-expand', !document.fullscreenElement);
            ic.classList.toggle('fa-compress', !!document.fullscreenElement);
        }
        setTimeout(() => window.dispatchEvent(new Event('resize')), 80);
    });

    // Entrada por texto: input visible (fallback para navegadores sin
    // STT — visores, Firefox — o ambientes donde no se puede hablar).
    const txt = $('dvz-texto'), btnSend = $('dvz-send');
    const enviarTexto = () => {
        const t = (txt && txt.value || '').trim();
        if (!t) return;
        txt.value = '';
        consultar(t);
    };
    if (txt) txt.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); enviarTexto(); }
    });
    if (btnSend) btnSend.addEventListener('click', enviarTexto);

    // Doble clic en la caption → prompt de texto (atajo heredado)
    caption.addEventListener('dblclick', () => {
        const t = prompt('Escribe tu consulta para Don Datico:');
        if (t && t.trim()) consultar(t.trim());
    });

    // ------------------------------------------------------------------
    // Consulta → bloques + voz
    // ------------------------------------------------------------------
    // Teatro de espera: el backend tarda 15-20 s; el ave empieza a
    // hablar YA con frases genéricas (compatibles con cualquier
    // consulta) mientras el sombrero alumbra. Cuando llega la
    // respuesta se corta la cortesía y suena la respuesta real.
    const FRASES_ESPERA = [
        'Déjame revisar las fuentes del sistema, ya te traigo los datos.',
        'Estoy consultando los indicadores del distrito, dame un momento.',
        'Ya estoy cruzando la información para armarte el mejor tablero.',
        'Un segundo, estoy buscando la forma más clara de mostrártelo.',
        'Analizando tu consulta y preparando las visualizaciones.',
        'Casi listo — ya estoy montando los gráficos en el escenario.',
    ];
    let teatro = null;            // { activo } del ciclo de cortesía

    async function _teatroEspera() {
        const t = { activo: true };
        teatro = t;
        let i = Math.floor(Math.random() * FRASES_ESPERA.length);
        while (t.activo) {
            await hablar(FRASES_ESPERA[i % FRASES_ESPERA.length]);
            i++;
            if (t.activo) await new Promise(r => setTimeout(r, 900));
        }
    }

    function _finTeatro() {
        if (!teatro) return;
        teatro.activo = false;
        teatro = null;
        vozGen++;                            // frase en decode/fetch queda muda
        if (audio) { try { audio.pause(); } catch (e) {} audio = null; }
        try { speechSynthesis.cancel(); } catch (e) {}
        nativoHablando = false;
        if (window.DDPresentador && window.DDPresentador.setIdea)
            window.DDPresentador.setIdea(false);
    }

    async function consultar(texto) {
        if (ocupado) return;
        ocupado = true;
        mic.disabled = true;
        setCaption('“' + texto + '”');
        // Empieza el teatro: habla y el sombrero alumbra desde ya.
        setEstado('hablando');
        if (window.DDPresentador && window.DDPresentador.setIdea)
            window.DDPresentador.setIdea(true);
        if (window.DDStage) window.DDStage.limpiar();
        _teatroEspera().catch(() => {});     // corre en paralelo al fetch

        let data = null;
        try {
            const r = await fetch(CFG.consultarUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json',
                           'X-CSRFToken': CFG.csrf },
                body: JSON.stringify({ consulta: texto, modo: modo }),
            });
            data = await r.json();
        } catch (e) {
            data = { ok: false, hablar: 'No pude conectarme con el servidor.',
                     bloques: [{ tipo: 'error',
                                 contenido: 'Error de red al consultar.' }] };
        }
        _finTeatro();                        // llegó la respuesta real

        // Los tiles van al escenario 3D; la tarjeta queda compacta.
        // Si DDStage no cargó, el bloque 'tiles' se pinta en DOM como antes.
        const bloques = (data.bloques || []).slice();
        const ti = bloques.findIndex(b => b.tipo === 'tiles');
        if (ti >= 0 && window.DDStage) {
            const tb = bloques[ti];
            window.DDStage.montar(
                (tb.tiles || []).filter(t => !(t && t.error))
            ).catch(() => {});
            const url = tb.tablero && tb.tablero.url;
            bloques.splice(ti, 1,
                { tipo: 'texto',
                  contenido: '📊 Tablero montado en el escenario.' },
                ...(url ? [{ tipo: 'enlace', url,
                             titulo: 'Abrir en el Laboratorio' }] : []));
        }
        // Diagramas institucionales → paneles 3D con la imagen SVG.
        const di = bloques.findIndex(b => b.tipo === 'diagramas');
        if (di >= 0 && window.DDStage) {
            const db = bloques[di];
            window.DDStage.montar(
                (db.items || []).map(it => it.fases
                    ? { tipo: 'fases', titulo: it.titulo,
                        fases: it.fases, fuente_url: it.url }
                    : it.fase
                        ? { tipo: 'fase', titulo: it.titulo,
                            fase: it.fase, fuente_url: it.url }
                        : { tipo: 'diagrama', titulo: it.titulo,
                            svg: it.svg, fuente_url: it.url || it.svg })
            ).catch(() => {});
            bloques.splice(di, 1);
        }
        renderBloques(bloques, texto);

        // TTS en paralelo: los bloques ya están visibles
        if (data.hablar) {
            setEstado('hablando');
            try {
                await hablar(data.hablar);
            } catch (e) {
                console.warn('TTS falló:', e);
            }
        }
        setEstado('idle');
        setCaption('');
        ocupado = false;
        mic.disabled = false;
    }

    function avisar(msg) {
        renderBloques([{ tipo: 'error', contenido: msg }]);
        if (window.DDPresentador) setEstado('idle');
    }

    // ------------------------------------------------------------------
    // TTS + lip-sync.
    // Primera opción: /tts/ del servidor (Coqui/pico2wave) con
    // AnalyserNode → amplitud real. Si el servidor no tiene motor
    // (503), cae a speechSynthesis del navegador y el lip-sync se
    // alimenta de una envolvente sintética pulsada por los eventos
    // de palabra (onboundary).
    // ------------------------------------------------------------------
    let audioCtx = null;
    let nativoHablando = false, nativoPulso = 0, nativoT0 = 0;

    // Voz gruesa + ritmo caleño: pitch y tempo van acoplados en el
    // resampling, así que se PRE-ACELERA el audio x1.35 y luego se
    // reproduce con detune -400 cents (~4 semitonos abajo). Resultado:
    // voz grave a tempo ~1.07x — el dejo rápido de Cali.
    const PRE_ACELERA = 1.35;
    const TONO_CENTS = -400;

    function _acelerarBuffer(buf) {
        const frames = Math.ceil(buf.duration / PRE_ACELERA * buf.sampleRate);
        const off = new OfflineAudioContext(
            buf.numberOfChannels, frames, buf.sampleRate);
        const s = off.createBufferSource();
        s.buffer = buf;
        s.playbackRate.value = PRE_ACELERA;
        s.connect(off.destination);
        s.start(0);
        return off.startRendering();
    }

    function hablar(texto) {
        const gen = vozGen;
        const body = new URLSearchParams(
            { text: texto, lang: 'es', accent: 'latino' });
        return fetch(CFG.ttsUrl, {
            method: 'POST',
            headers: { 'X-CSRFToken': CFG.csrf },
            body: body,
        }).then(r => {
            if (!r.ok) throw new Error('TTS ' + r.status);
            return r.arrayBuffer();
        }).then(ab => {
            audioCtx = audioCtx ||
                new (window.AudioContext || window.webkitAudioContext)();
            return audioCtx.decodeAudioData(ab);
        }).then(buf => _acelerarBuffer(buf))
        .then(buf => new Promise(resolve => {
            if (gen !== vozGen) { resolve(); return; }   // llegó la respuesta real
            const src = audioCtx.createBufferSource();
            src.buffer = buf;
            src.detune.value = TONO_CENTS;
            try {
                analyser = audioCtx.createAnalyser();
                analyser.fftSize = 512;
                analyserBuf = new Uint8Array(analyser.frequencyBinCount);
                src.connect(analyser);
                analyser.connect(audioCtx.destination);
            } catch (e) {
                analyser = null;
                src.connect(audioCtx.destination);
            }
            // API compatible con el <audio> anterior: los llamadores
            // hacen audio.pause() para barge-in -> aquí es stop().
            audio = {
                pause() { try { src.stop(); } catch (e) {} },
            };
            const fin = () => { analyser = null; audio = null; resolve(); };
            src.onended = fin;
            src.onerror = fin;
            src.start();
        })).catch(() => {
            if (gen !== vozGen) return;                  // teatro ya terminó
            console.info('TTS servidor no disponible — usando voz del navegador');
            return hablarNativo(texto);
        });
    }

    // Parte el guion en frases respetando límites de palabra: los
    // utterances largos los pausa Chrome a media palabra.
    function _partirFrases(texto) {
        const t = String(texto || '').replace(/\s+/g, ' ').trim();
        if (!t) return [];
        const partes = [];
        for (const b of t.split(/(?<=[.!?;])\s+/)) {
            if (b.length <= 190) { partes.push(b); continue; }
            let resto = b;
            while (resto.length > 190) {
                let corte = resto.lastIndexOf(', ', 190);
                if (corte < 60) corte = resto.lastIndexOf(' ', 190);
                if (corte < 60) corte = 190;
                partes.push(resto.slice(0, corte).trim());
                resto = resto.slice(corte).trim();
            }
            if (resto) partes.push(resto);
        }
        return partes;
    }

    function hablarNativo(texto) {
        return new Promise(resolve => {
            if (!('speechSynthesis' in window)) return resolve();
            try { speechSynthesis.cancel(); } catch (e) {}
            const partes = _partirFrases(texto);
            if (!partes.length) return resolve();
            const voces = speechSynthesis.getVoices()
                .filter(v => v.lang && v.lang.toLowerCase().startsWith('es'));
            const mejor = voces.find(v => v.lang.toLowerCase().startsWith('es-co'))
                || voces.find(v => /google/i.test(v.name))
                || voces[0];
            const gen = vozGen;
            nativoHablando = true;
            nativoT0 = performance.now();
            let fin = false, i = 0;
            const terminar = () => {
                if (fin) return;
                fin = true;
                clearInterval(desbloqueo);
                nativoHablando = false; nativoPulso = 0; resolve();
            };
            const siguiente = () => {
                if (fin || gen !== vozGen) return;
                if (i >= partes.length) return terminar();
                const u = new SpeechSynthesisUtterance(partes[i++]);
                u.lang = 'es-CO';
                u.rate = 1.15;   // tempo caleño (rápido)
                u.pitch = 0.5;   // voz gruesa (0-2; default 1)
                if (mejor) u.voice = mejor;
                u.onboundary = () => { nativoPulso = 1; };
                u.onend = () => siguiente();
                u.onerror = () => terminar();
                speechSynthesis.speak(u);
            };
            siguiente();
            // Chrome congela utterances a mitad de palabra tras ~15 s:
            // pause+resume periódico lo mantiene fluyendo.
            const desbloqueo = setInterval(() => {
                try {
                    if (speechSynthesis.speaking && !speechSynthesis.paused) {
                        speechSynthesis.pause();
                        speechSynthesis.resume();
                    }
                } catch (e) {}
            }, 8000);
            // Seguro: algunos navegadores no disparan onend
            const guardia = setInterval(() => {
                if (!speechSynthesis.speaking && !speechSynthesis.pending) {
                    clearInterval(guardia);
                    terminar();
                }
            }, 400);
        });
    }

    // Fuente de amplitud para el presentador:
    // RMS real si hay analyser; envolvente sintética si habla la voz
    // nativa (speechSynthesis no expone su audio al AnalyserNode).
    function ampActual() {
        if (analyser) {
            analyser.getByteTimeDomainData(analyserBuf);
            let sum = 0;
            for (let i = 0; i < analyserBuf.length; i++) {
                const v = (analyserBuf[i] - 128) / 128;
                sum += v * v;
            }
            return Math.min(1, Math.sqrt(sum / analyserBuf.length) * 3.2);
        }
        if (nativoHablando) {
            // Ondulación de sílabas + pulso en cada palabra detectada
            nativoPulso *= .88;
            const t = performance.now() - nativoT0;
            const silabas = Math.abs(Math.sin(t * .011)) *
                            Math.abs(Math.sin(t * .0047));
            return Math.min(1, .18 + .5 * silabas + .35 * nativoPulso);
        }
        return 0;
    }

    // ------------------------------------------------------------------
    // Render de bloques
    // ------------------------------------------------------------------
    function renderBloques(bloques, pregunta) {
        if (vacio) vacio.remove();
        // Una sola tarjeta por consulta: pregunta arriba, bloques dentro.
        const card = document.createElement('div');
        card.className = 'dvz-respuesta';
        if (pregunta) {
            card.innerHTML = `<div class="dvz-respuesta-q">
                <i class="fas fa-user"></i> ${esc(pregunta)}</div>`;
        }
        const cuerpo = document.createElement('div');
        cuerpo.className = 'dvz-respuesta-cuerpo';
        bloques.forEach(b => {
            const n = renderBloque(b);
            if (n) cuerpo.appendChild(n);
        });
        if (!cuerpo.children.length)
            cuerpo.innerHTML = '<div class="dvz-error dvz-bloque">Sin contenido.</div>';
        card.appendChild(cuerpo);
        panel.prepend(card);
    }

    function renderBloque(b) {
        const div = document.createElement('div');
        div.className = 'dvz-bloque';
        switch (b.tipo) {
        case 'texto':
            div.classList.add('dvz-hablado');
            div.innerHTML = '<h4><i class="fas fa-volume-high"></i> Don Datico</h4>'
                + `<div class="dvz-prosa">${prosa(b.contenido)}</div>`;
            return div;
        case 'tabla': {
            const cols = (b.columnas || []).map(c =>
                `<th>${esc(c)}</th>`).join('');
            const filas = (b.filas || []).slice(0, 60).map(f => {
                const celdas = (Array.isArray(f) ? f : Object.values(f || {}))
                    .map(v => `<td>${esc(v)}</td>`).join('');
                return `<tr>${celdas}</tr>`;
            }).join('');
            div.innerHTML = `<h4>${esc(b.titulo || 'Resultados')}</h4>`
                + `<div class="overflow-auto" style="max-height:320px;">
                     <table class="dvz-tabla"><thead><tr>${cols}</tr></thead>
                     <tbody>${filas}</tbody></table></div>`;
            return div;
        }
        case 'fuentes':
            div.innerHTML = '<h4>Fuentes</h4>' + (b.items || []).map(f =>
                `<span class="dvz-chip">${esc(f)}</span>`).join('');
            return div;
        case 'diagramas':
            // Fallback DOM si el escenario 3D no cargó.
            div.innerHTML = (b.items || []).map(it => it.fases
                ? `<div style="margin:6px 0;"><strong>${esc(it.titulo)}</strong>
                     <div>${(it.fases || []).map((f, i) =>
                       `<span class="dvz-chip">${i + 1} · ${esc(f)}</span>`
                     ).join('')}</div></div>`
                : it.fase
                    ? `<div style="margin:6px 0;">
                         <strong>${it.fase.numero || ''} · ${esc(it.titulo)}</strong>
                         <p style="margin:2px 0;">${esc(it.fase.resumen || '')}</p>
                         <p style="margin:2px 0;"><em>${esc(it.fase.etiqueta || 'Ejemplo')}:</em>
                            ${esc(it.fase.ejemplo || '')}</p></div>`
                : `<a href="${esc(it.url || it.svg)}" target="_blank"
                    rel="noopener">
                    <img src="${esc(it.svg)}" alt="${esc(it.titulo)}"
                         class="dvz-diagrama"
                         style="width:100%;border-radius:8px;margin:6px 0;">
                    <div class="text-xs text-slate-500 mb-2">${esc(it.titulo)}</div>
                </a>`).join('');
            return div;
        case 'notas':
        case 'advertencias':
            div.innerHTML = (b.items || []).map(n =>
                `<p class="dvz-prosa text-xs text-slate-500 italic">• ${esc(n)}</p>`
            ).join('');
            return div;
        case 'enlace':
            div.innerHTML = `<a class="dvz-enlace" href="${esc(b.url)}"
                target="_blank" rel="noopener">
                <i class="fas fa-arrow-up-right-from-square"></i>
                ${esc(b.titulo || 'Abrir tablero')}</a>`;
            return div;
        case 'tiles':
            return renderTiles(b);
        case 'error':
            div.classList.add('dvz-error');
            div.innerHTML = `<i class="fas fa-triangle-exclamation mr-1"></i>${esc(b.contenido)}`;
            return div;
        default:
            return null;
        }
    }

    // ---------------- Tiles del laboratorio (Plotly lazy) ----------------
    let plotlyPromise = null;
    function loadPlotly() {
        if (window.Plotly) return Promise.resolve();
        if (plotlyPromise) return plotlyPromise;
        plotlyPromise = new Promise((res, rej) => {
            const s = document.createElement('script');
            s.src = CFG.plotlyUrl;
            s.onload = res; s.onerror = rej;
            document.head.appendChild(s);
        });
        return plotlyPromise;
    }

    function renderTiles(b) {
        const wrap = document.createElement('div');
        wrap.className = 'dvz-bloque';
        const titulo = (b.tablero && (b.tablero.titulo || b.tablero.titulo_tablero)) || 'Tablero';
        const grid = document.createElement('div');
        grid.className = 'dvz-tiles';
        wrap.innerHTML = `<h4><i class="fas fa-table-columns"></i> ${esc(titulo)}</h4>`;
        wrap.appendChild(grid);
        (b.tiles || []).forEach(tile => {
            const card = tarjetaTile(tile);
            grid.appendChild(card);
        });
        return wrap;
    }

    function tarjetaTile(tile) {
        const card = document.createElement('div');
        card.className = 'dvz-tile';
        if (tile.tamano === 'amplio' || tile.tipo === 'texto')
            card.classList.add('dvz-tile-amplio');
        const fuente = tile.fuente_url
            ? `<a href="${esc(tile.fuente_url)}" target="_blank" rel="noopener"
                  class="dvz-tile-fuente"><i class="fas fa-link"></i> fuente</a>` : '';
        card.innerHTML = `
            <div class="dvz-tile-head">
                <span class="truncate">${esc(tile.titulo) || 'Tile'}</span>${fuente}
            </div>
            ${tile.insight ? `<div class="tile-insight">${esc(tile.insight)}</div>` : ''}
            <div class="tile-body" style="min-height:${esMovil() ? 180 : 240}px;"></div>`;
        renderTileBody(tile, card.querySelector('.tile-body'));
        return card;
    }

    function renderTileBody(tile, body) {
        if (tile.tipo === 'texto') {
            body.style.minHeight = 'auto';
            body.innerHTML = `<div class="dvz-prosa px-4 py-3">${prosa(tile.texto)}</div>`;
            return;
        }
        if (tile.error) {
            body.innerHTML = `<p class="text-xs text-red-600 p-4">
                <i class="fas fa-exclamation-triangle"></i> ${esc(tile.error)}</p>`;
            return;
        }
        if (tile.plotly && tile.plotly.kpi) {
            const k = tile.plotly.kpi;
            body.classList.add('dvz-kpi');
            body.innerHTML = `
                <div class="kpi-valor">${Number(k.valor).toLocaleString('es-CO', { maximumFractionDigits: 2 })}</div>
                <div class="kpi-unidad">${esc(k.unidad || '')}</div>
                ${k.nota ? `<div class="text-[10px] text-slate-400 mt-1">${esc(k.nota)}</div>` : ''}`;
            return;
        }
        if (tile.plotly && tile.plotly.tabla) {
            const t = tile.plotly.tabla;
            const filas = (t.filas || []).map(f =>
                `<tr><td>${esc(f[0])}</td><td class="text-right font-medium">${Number(f[1]).toLocaleString('es-CO', { maximumFractionDigits: 2 })}</td></tr>`).join('');
            body.innerHTML = `<div class="p-2 overflow-auto" style="max-height:260px;">
                <table class="dvz-tabla"><thead><tr>
                    <th>${esc(t.headers[0])}</th><th class="text-right">${esc(t.headers[1])}</th>
                </tr></thead><tbody>${filas}</tbody></table></div>`;
            return;
        }
        if (tile.viz && tile.viz.tipo === 'mapa') {
            const plotDiv = document.createElement('div');
            plotDiv.style.cssText = `width:100%;height:${esMovil() ? 200 : 300}px;`;
            body.appendChild(plotDiv);
            renderMapa(tile.viz, plotDiv);
            return;
        }
        if (tile.plotly && tile.plotly.data) {
            const plotDiv = document.createElement('div');
            plotDiv.style.cssText = `width:100%;height:${esMovil() ? 200 : (tile.tamano === 'amplio' ? 300 : 240)}px;`;
            body.appendChild(plotDiv);
            loadPlotly().then(() => {
                const layout = Object.assign({ autosize: true }, tile.plotly.layout || {});
                if (esMovil()) layout.margin = { t: 10, b: 60, l: 44, r: 10 };
                Plotly.newPlot(plotDiv, tile.plotly.data, layout,
                    { responsive: true, displaylogo: false,
                      displayModeBar: !esMovil(), scrollZoom: false });
            }).catch(() => {
                body.innerHTML = '<p class="text-xs text-red-500 p-4">No cargó el gráfico.</p>';
            });
            return;
        }
        body.innerHTML = '<p class="text-xs text-slate-400 p-4">Tile sin contenido.</p>';
    }

    async function renderMapa(viz, plotDiv) {
        try {
            await loadPlotly();
            const urlValores = CFG.urlValoresGeo.replace('/0/', `/${viz.indicador_id}/`);
            const urlGeo = CFG.urlGeojson.replace('/0/', `/${viz.indicador_id}/`);
            const [datosGeo, geojson] = await Promise.all([
                fetch(urlValores).then(r => r.json()),
                fetch(urlGeo).then(r => r.json()),
            ]);
            if (!geojson.features || !geojson.features.length)
                throw new Error('Sin geometrías');
            if (!datosGeo.valores || !datosGeo.valores.length)
                throw new Error('Sin datos geográficos');
            geojson.features.forEach(f => {
                if (!f.id && f.properties && f.properties.codigo)
                    f.id = f.properties.codigo;
            });
            const locations = [], z = [], text = [];
            geojson.features.forEach(feature => {
                const codigo = feature.properties.codigo;
                const capaId = feature.properties.capa_id;
                let item = datosGeo.valores.find(v => v.codigo === codigo);
                if (!item && capaId)
                    item = datosGeo.valores.find(v => v.capa_id === capaId);
                const valor = item ? item.valor : null;
                if (valor !== null && valor !== undefined) {
                    locations.push(codigo);
                    z.push(valor);
                    text.push(`${item.nombre_capa || 'Sin datos'}: ${Number(valor).toLocaleString('es-CO')}<br>${feature.properties.nombre}`);
                }
            });
            if (!locations.length) throw new Error('Sin coincidencias');
            Plotly.newPlot(plotDiv, [{
                type: 'choropleth', locationmode: 'geojson-id',
                geojson: geojson, locations: locations, z: z, text: text,
                colorscale: window.SIIED_COLORSCALE,
                showscale: true, colorbar: { title: 'Valor', thickness: 12, len: .7 },
                hovertemplate: '<b>%{text}</b><br>Valor: %{z}<extra></extra>',
                marker: { line: { color: 'white', width: 2 } },
            }], {
                autosize: true, margin: { t: 5, b: 5, l: 5, r: 5 },
                geo: { fitbounds: 'locations', visible: false },
            }, { responsive: true, displaylogo: false,
                 displayModeBar: false, scrollZoom: !esMovil() });
        } catch (e) {
            plotDiv.innerHTML = `<p class="text-xs text-red-500 p-4">${esc(e.message)}</p>`;
        }
    }

    // ------------------------------------------------------------------
    // Arranque
    // ------------------------------------------------------------------
    function arrancar() {
        if (!soportaSTT()) {
            hint.innerHTML = 'Este navegador no reconoce voz — haz doble clic en la '
                + 'línea de texto para escribir la consulta (usa Chrome o Edge para hablar).';
        }
        window.DDPresentador.setAmplitudeSource(ampActual);
        const t0 = Date.now();
        const esperar = setInterval(() => {
            if (window.DDPresentador.listo()) {
                clearInterval(esperar);
                loading.style.display = 'none';
                mic.disabled = false;
                setEstado('idle');
            } else if (Date.now() - t0 > 20000) {
                clearInterval(esperar);
                loading.innerHTML = '<i class="fas fa-triangle-exclamation"></i>'
                    + '<span>No cargó el modelo 3D — la consulta por voz sigue disponible.</span>';
                mic.disabled = false;
            }
        }, 150);
        window.DDPresentador.init(stage, CFG.glbUrl).catch(e => {
            console.warn('Escena 3D:', e);
            loading.innerHTML = '<i class="fas fa-triangle-exclamation"></i>'
                + '<span>No cargó el modelo 3D — la consulta por voz sigue disponible.</span>';
            mic.disabled = false;
        });
    }

    if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', arrancar);
    else arrancar();
})();
