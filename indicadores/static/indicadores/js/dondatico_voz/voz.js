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
    // Prosa del hilo conversacional: además convierte los enlaces
    // markdown del chat [texto](url) en anchors clicables — si no,
    // el usuario ve los corchetes y la URL cruda.
    const prosaMd = s => {
        let h = esc(s).replace(/\[([^\]]+)\]\((https?:[^)\s]+|\/[^)\s]+)\)/g,
            '<a href="$2" target="_blank" rel="noopener" '
            + 'style="color:#0d9488;font-weight:600;">$1</a>');
        h = h.replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>');
        return `<p>${h}</p>`;
    };
    const esMovil = () => matchMedia('(max-width: 1023px)').matches;

    let modo = 'auto';
    const modoUi = CFG.modoUi === 'consulta' ? 'consulta' : 'conversacion';
    const esConv = modoUi === 'conversacion';
    let ocupado = false;       // hay consulta/voz en curso
    let vizTileMap = {};       // índice viz servidor → índice tile escena
    let audio = null;          // <audio> del TTS en curso
    let vozGen = 0;            // invalida hablar() en vuelo (teatro vs respuesta)
    let analyser = null, analyserBuf = null;

    // Selector de experiencia: cambiar de modo recarga la página — el
    // escenario 3D (noche vs atardecer) se construye al arrancar.
    const modosWrap = $('dvz-modos');
    if (modosWrap) {
        modosWrap.querySelectorAll('button').forEach(b => {
            b.classList.toggle('activo', b.dataset.modoUi === modoUi);
            b.addEventListener('click', () => {
                if (b.dataset.modoUi === modoUi) return;
                localStorage.setItem('dvz_modo_ui', b.dataset.modoUi);
                location.reload();
            });
        });
    }
    // La cara del escenario y del panel según el modo activo.
    if (esConv) {
        stage.classList.add('noche');
        panel.classList.add('hilo');
    }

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
    // Endpointer: como el resto del software de voz, nadie debe
    // recordar oprimir de nuevo — tras unos segundos de silencio el
    // STT se cierra solo (y el cierre dispara el envío en onend).
    //   - INICIO: margen amplio para empezar a hablar tras oprimir.
    //   - SILENCIO: una vez empezó, la pausa que sentencia el turno.
    const SILENCIO_MS = 2800, INICIO_MS = 6000;
    let silencioT = null, huboHabla = false;
    function armarSilencio(ms) {
        clearTimeout(silencioT);
        silencioT = setTimeout(() => {
            if (escuchando) detenerEscucha();
        }, ms);
    }
    function pulsoVoz() {
        // cualquier evidencia de habla rearma la pausa corta
        huboHabla = true;
        armarSilencio(SILENCIO_MS);
    }

    function soportaSTT() { return !!SR; }

    function nuevaRecog() {
        const r = new SR();
        r.lang = 'es-CO';
        r.interimResults = true;
        r.continuous = !esMovil();
        r.onresult = e => {
            pulsoVoz();
            let interim = '';
            for (let i = e.resultIndex; i < e.results.length; i++) {
                const frag = e.results[i][0].transcript;
                if (e.results[i].isFinal) transcripcion += frag + ' ';
                else interim += frag;
            }
            setCaption((transcripcion + interim).trim());
        };
        // speechstart/soundstart llegan antes que el primer resultado:
        // el usuario ya empezó a hablar, rearma aunque aún no haya texto
        r.onspeechstart = pulsoVoz;
        r.onsoundstart = () => { if (huboHabla) armarSilencio(SILENCIO_MS); };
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
            clearTimeout(silencioT);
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
        escuchando = true; transcripcion = ''; huboHabla = false;
        armarSilencio(INICIO_MS);   // margen para arrancar a hablar
        setCaption('Te escucho…');
        setEstado('escuchando');
    }

    function detenerEscucha() {
        clearTimeout(silencioT);
        if (recog) { try { recog.stop(); } catch (e) {} }
    }

    mic.addEventListener('click', () => {
        if (escuchando) { detenerEscucha(); return; }
        iniciarEscucha();
    });

    // API pública para el push-to-talk del mando VR (y cualquier otro
    // disparador no-DOM): un solo gesto basta — el endpointer cierra el
    // turno solo tras la pausa y dispara el envío.
    window.DDVoz = {
        iniciarEscucha: iniciarEscucha,
        detenerEscucha: detenerEscucha,
        toggle: function () {
            if (escuchando) detenerEscucha();
            else iniciarEscucha();
        },
        estaEscuchando: function () { return escuchando; },
        soportaSTT: soportaSTT,
    };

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
    // Repertorio caleño de cortesía para el teatro de espera —
    // 17 frases para que casi no se repitan en esperas largas.
    const FRASES_ESPERA = [
        // Arranque
        'Mirá ve, dame un tantico que ya estoy revolviendo los datos de la Sultana.',
        '¡De una! Ya me metí a las fuentes del SIIED, ¿oís?',
        'Esperá ve, que esto va a quedar más bueno que chontaduro con sal y limón.',
        'Ya voy, ya voy — que los datos de Cali no se dejan correr, pero yo tampoco, ve.',
        // Proceso
        'Todavía ando cacharreando en los indicadores, no me he ido a ningún lado.',
        'Aguánteme un segundito, que la respuesta viene bajando con los alisios.',
        'Estoy cruzando los números más rápido que lo que baila una caleña, ya casi.',
        'Un momentico, que la Sultana del Valle tiene muuucho dato guardado, ¿oís?',
        'Aquí sigo, puliendo la respuesta como zapato de gala pa la salsa.',
        'Los gráficos están calentando como pista de salsódromo a medianoche, ya vienen.',
        'Dele tiempo a esto, que hasta el río Cali se toma lo suyo pa bajar.',
        'Estoy montando eso con más cariño que un zapato de baile bien suelto.',
        // Ya casi
        'Ya casi, pana — esto está quedando más bonito que la Calle del Sabor un sábado en la noche.',
        'Ya te traigo la información fresquita, recién sacadita del datalake, ve.',
        'Listo pá, ya viene el tablero — más armado que comparsa de Petronio.',
        // Comodín
        'No se me mueva mi socio, que lo bueno de Cali hay que saborearlo despacio.',
        'Venga, le tengo una cosa bien aspera en camino, de esas que uno muestra orgulloso.',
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
                body: JSON.stringify({ consulta: texto, modo: modo,
                                       modo_ui: modoUi }),
            });
            data = await r.json();
        } catch (e) {
            data = { ok: false, hablar: 'No pude conectarme con el servidor.',
                     bloques: [{ tipo: 'error',
                                 contenido: 'Error de red al consultar.' }] };
        }
        _finTeatro();                        // llegó la respuesta real
        vizTileMap = {};                     // mapa de esta respuesta

        // Los tiles van al escenario 3D; la tarjeta queda compacta.
        // Si DDStage no cargó, el bloque 'tiles' se pinta en DOM como antes.
        const bloques = (data.bloques || []).slice();
        const ti = bloques.findIndex(b => b.tipo === 'tiles');
        if (ti >= 0 && window.DDStage) {
            const tb = bloques[ti];
            window.DDStage.montar(
                (tb.tiles || []).filter(t => !(t && t.error))
            ).catch(e => console.warn('[DVoz] montar tablero falló:', e));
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
            ).catch(e => console.warn('[DVoz] montar diagramas falló:', e));
            bloques.splice(di, 1);
        }
        // Modo conversación: las visualizaciones de las tools (gráfico/
        // mapa) y las tablas markdown se montan como tablero en la
        // calle; el hilo del panel solo lleva el texto y los enlaces.
        if (esConv) {
            const tilesConv = [];
            // Traducción viz→tile: los segmentos del servidor referencian
            // índices de la lista vizs, pero acá se descartan las vizs no
            // montables (sin grafico_id/indicador_id) — sin este mapa la
            // cámara enfoca el tablero equivocado cuando hay huecos.
            vizTileMap = {};
            (data.vizs || []).forEach((v, vi) => {
                if (v.tipo === 'grafico' && v.grafico_id) {
                    vizTileMap[vi] = tilesConv.length;
                    tilesConv.push({ tipo: 'grafico_chat',
                        grafico_id: v.grafico_id,
                        titulo: v.titulo || v.indicador || 'Gráfico',
                        fuente_url: v.enlaces && v.enlaces.subtema
                            ? v.enlaces.subtema.url : null });
                } else if (v.tipo === 'mapa' && v.indicador_id) {
                    vizTileMap[vi] = tilesConv.length;
                    tilesConv.push({ tipo: 'mapa_chat',
                        indicador_id: v.indicador_id,
                        titulo: v.titulo || 'Mapa',
                        fuente_url: v.enlaces && v.enlaces.subtema
                            ? v.enlaces.subtema.url : null });
                }
            });
            (data.tablas || []).forEach((t, i) => {
                tilesConv.push({ titulo: (t.headers || []).join(' · ').slice(0, 44)
                    || ('Tabla ' + (i + 1)),
                    plotly: { tabla: { headers: t.headers || [],
                        filas: (t.filas || []).map(f =>
                            (Array.isArray(f) ? f : [f]).map(c => {
                                const n = typeof c === 'string'
                                    ? Number(c.replace(/\./g, '').replace(',', '.'))
                                    : NaN;
                                // número puro → number para formato latino
                                return (typeof c === 'string' && c.trim() !== ''
                                        && isFinite(n) && /^[\d.,%$ ]+$/.test(c))
                                    ? n : c;
                            })) } } });
            });
            if (tilesConv.length && window.DDStage)
                window.DDStage.montar(tilesConv).then(n => {
                    // Los paneles se rasterizaron DESPUÉS de que el
                    // director armara su guion: se rehace para que el
                    // paneo sí cubra los gráficos recién montados.
                    if (n && window.DDPresentador
                        && window.DDPresentador.rehacerGuion)
                        window.DDPresentador.rehacerGuion();
                }).catch(e =>
                    console.warn('[DVoz] montar conversación falló:', e));
            renderTurnoHilo(texto, data, tilesConv.length);
        } else {
            renderBloques(bloques, texto);
        }

        // TTS en paralelo: los bloques ya están visibles.
        // Con segmentos → playback guiado por cues de cámara (la voz
        // manda el recorrido de los tableros); sin ellos, el guion
        // clásico de tramos encadenados.
        if (data.hablar) {
            setEstado('hablando');
            try {
                if (Array.isArray(data.segmentos) && data.segmentos.length)
                    await hablarSegmentos(data.segmentos);
                else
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

    // Síntesis por tramos: un POST por segmento, todos en paralelo.
    // La voz arranca cuando el PRIMER tramo está listo (~1 frase) en
    // vez de esperar la síntesis de todo el guion — el lag percibido
    // baja de 'todo el texto' a 'la primera frase'.
    function _ttsBuf(texto) {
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
        }).then(buf => _acelerarBuffer(buf));
    }

    // Agrupa frases cortas en tramos ~400c: pocos requests por guion
    // pero el primero sigue chiquito y sale rápido.
    function _agruparTramos(partes, maxLen) {
        const tramos = [];
        let cur = '';
        for (const p of partes) {
            if (cur && (cur + ' ' + p).length > maxLen) {
                tramos.push(cur); cur = p;
            } else {
                cur = cur ? cur + ' ' + p : p;
            }
        }
        if (cur) tramos.push(cur);
        return tramos;
    }

    function _reproducirBuf(buf, gen) {
        return new Promise(resolve => {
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
        });
    }

    function hablar(texto) {
        const gen = vozGen;
        const tramos = _agruparTramos(_partirFrases(texto), 400);
        if (!tramos.length) return Promise.resolve();
        const bufs = tramos.map(t => _ttsBuf(t));
        return bufs.reduce((cadena, pb) => cadena.then(
            () => pb.then(buf => _reproducirBuf(buf, gen))),
            Promise.resolve()
        ).catch(() => {
            if (gen !== vozGen) return;                  // teatro ya terminó
            console.info('TTS servidor no disponible — usando voz del navegador');
            return hablarNativo(texto);
        });
    }

    // Reproduce la narración por segmentos mapeados a paneles: al
    // arrancar cada segmento dispara el cue de cámara — el recorrido
    // sigue a la voz en orden y en tiempo real (los boundaries de
    // audio SON las marcas exactas; no hay estimación que derive).
    function _cuePanel(panel) {
        try {
            // El panel llega como índice de viz (servidor): se traduce
            // al índice de tile realmente montado. Si la viz no se montó
            // (tipo no soportado), el cue degrada a plano del ave.
            let tile = panel;
            if (typeof panel === 'number')
                tile = (panel in vizTileMap) ? vizTileMap[panel] : null;
            if (window.DDPresentador && window.DDPresentador.cueSegmento)
                window.DDPresentador.cueSegmento(tile);
        } catch (e) { /* la cámara no es crítica para la voz */ }
    }

    function _limpSegmentos(segmentos) {
        return (segmentos || [])
            .map(s => ({
                texto: String((s && s.texto) || '')
                    .replace(/[\[\{⟦【]\s*\d{1,2}\s*[\]\}⟧】]/g, '')
                    .trim(),
                panel: (s && typeof s.panel === 'number') ? s.panel : null,
            }))
            .filter(s => s.texto);
    }

    function hablarSegmentos(segmentos) {
        const gen = vozGen;
        const limpios = _limpSegmentos(segmentos);
        if (!limpios.length) return Promise.resolve();
        // Avisa al director que esta narración es guiada por cues —
        // suspende el guion fijo de montaje.
        try {
            if (window.DDPresentador && window.DDPresentador.armarCues)
                window.DDPresentador.armarCues();
        } catch (e) {}
        // Prefetch paralelo de todos los tramos de todos los segmentos
        // (el TTS cachea por texto — el costo marginal es mínimo).
        const segsTramos = limpios.map(s =>
            _agruparTramos(_partirFrases(s.texto), 400)
                .map(t => _ttsBuf(t)));
        let cadena = Promise.resolve();
        segsTramos.forEach((proms, si) => {
            cadena = cadena.then(() => {
                if (gen !== vozGen) return undefined;
                _cuePanel(limpios[si].panel);   // arranca el segmento
                return proms.reduce((c2, pb) => c2.then(
                    () => pb.then(buf => _reproducirBuf(buf, gen))),
                    Promise.resolve());
            });
        });
        return cadena.catch(() => {
            if (gen !== vozGen) return;
            console.info('TTS servidor no disponible — voz del navegador');
            return hablarSegmentosNativo(limpios, gen);
        });
    }

    // Fallback nativo manteniendo los cues: misma cadena por segmentos
    // con utterances — la cámara sigue sincronizada aun sin TTS server.
    function hablarSegmentosNativo(limpios, gen) {
        return new Promise(resolve => {
            if (!('speechSynthesis' in window)) return resolve();
            try { speechSynthesis.cancel(); } catch (e) {}
            const voces = speechSynthesis.getVoices()
                .filter(v => v.lang && v.lang.toLowerCase().startsWith('es'));
            const mejor = voces.find(v => v.lang.toLowerCase().startsWith('es-co'))
                || voces.find(v => /google/i.test(v.name)) || voces[0];
            nativoHablando = true;
            nativoT0 = performance.now();
            let si = 0, partes = [], pi = 0, fin = false;
            const terminar = () => {
                if (fin) return;
                fin = true;
                nativoHablando = false; nativoPulso = 0; resolve();
            };
            const siguiente = () => {
                if (fin || gen !== vozGen) return terminar();
                if (pi >= partes.length) {
                    si++;
                    if (si >= limpios.length) return terminar();
                    partes = _partirFrases(limpios[si].texto);
                    pi = 0;
                    if (!partes.length) return siguiente();
                    _cuePanel(limpios[si].panel);
                }
                const u = new SpeechSynthesisUtterance(partes[pi++]);
                u.lang = 'es-CO';
                u.rate = 1.15;
                u.pitch = 0.5;
                if (mejor) u.voice = mejor;
                u.onboundary = () => { nativoPulso = 1; };
                u.onend = () => siguiente();
                u.onerror = () => terminar();
                speechSynthesis.speak(u);
            };
            partes = _partirFrases(limpios[0].texto);
            _cuePanel(limpios[0].panel);
            if (!partes.length) return terminar();
            siguiente();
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

    // ---------------- Hilo conversacional (modo conversación) ----------------
    // A diferencia del strip de presentación (una escena reemplaza la
    // anterior), acá cada turno se apila: burbuja del usuario a la
    // derecha, respuesta del ave a la izquierda, scroll al final.
    function renderTurnoHilo(pregunta, data, nTiles) {
        if (vacio) vacio.remove();
        const turno = document.createElement('div');
        turno.style.cssText = 'display:flex;flex-direction:column;gap:.45rem;';
        const u = document.createElement('div');
        u.className = 'dvz-turno-u';
        u.textContent = pregunta;
        turno.appendChild(u);
        const a = document.createElement('div');
        a.className = 'dvz-turno-a';
        let html = '<h4><i class="fas fa-feather-pointed"></i> Don Datico</h4>'
            + '<div class="dvz-prosa">'
            + prosaMd(((data.bloques || [])
                .filter(b => b.tipo === 'texto')
                .map(b => b.contenido).join('\n\n')) || data.hablar || '')
            + '</div>';
        if (nTiles)
            html += `<span class="dvz-viznota"><i class="fas fa-table-columns"></i>
                ${nTiles === 1 ? 'Una visualización montada' : nTiles + ' visualizaciones montadas'}
                en la calle</span>`;
        const enlaces = (data.bloques || []).filter(b => b.tipo === 'enlace');
        if (enlaces.length)
            html += '<div style="margin-top:.5rem;display:flex;flex-wrap:wrap;gap:.4rem;">'
                + enlaces.map(b =>
                    `<a class="dvz-enlace" style="padding:.4rem .8rem;font-size:.76rem;"
                        href="${esc(b.url)}" target="_blank" rel="noopener">
                        <i class="fas fa-arrow-up-right-from-square"></i>
                        ${esc(b.titulo || 'Abrir')}</a>`).join('') + '</div>';
        a.innerHTML = html;
        turno.appendChild(a);
        panel.appendChild(turno);
        panel.scrollTop = panel.scrollHeight;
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
        window.DDPresentador.init(stage, CFG.glbUrl, { lutUrl: CFG.lutUrl }).catch(e => {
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
