/**
 * ICED Widgets — Motor genérico de widgets interactivos para campos JSON del FICED.
 *
 * Cómo funciona:
 *  - Busca elementos <div data-iced-widget="TIPO" data-config='{...}' data-target="nombre_campo">
 *  - Renderiza la UI según el tipo y sincroniza cambios al <input type="hidden" name="nombre_campo">
 *
 * Tipos soportados:
 *   - checkbox-tabla        : { codigo: {seleccion: bool, detalle: str} }
 *   - tabla-simple          : [ {col1: str, col2: str, ...} ]
 *   - tabla-compleja        : igual a tabla-simple pero columnas pueden ser bool/fecha
 *   - desplegables-multiples: [ "val1", "val2", ... ]  (hasta N selectores con lista de opciones)
 *   - matriz-satisfaccion   : { indicador: {nivel: str, urls: [str]} }
 *   - opciones-con-detalle  : { codigo: {seleccion: bool, cual: str} }
 */

(function() {
    'use strict';

    // ================================================================
    // Helpers
    // ================================================================

    function getHidden(targetName) {
        return document.querySelector(
            'input[type="hidden"][name="' + targetName + '"]' +
            ', input[type="hidden"][name$="-' + targetName + '"]'
        );
    }

    function writeJson(targetName, data) {
        const hidden = getHidden(targetName);
        if (!hidden) return;
        hidden.value = JSON.stringify(data);
        hidden.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function readJson(targetName, fallback) {
        const hidden = getHidden(targetName);
        if (!hidden || !hidden.value) return fallback;
        try {
            return JSON.parse(hidden.value);
        } catch (e) {
            return fallback;
        }
    }

    function el(tag, attrs, children) {
        const e = document.createElement(tag);
        Object.entries(attrs || {}).forEach(([k, v]) => {
            if (k === 'class') e.className = v;
            else if (k === 'style') e.style.cssText = v;
            else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
            else if (v !== null && v !== undefined) e.setAttribute(k, v);
        });
        (children || []).forEach(c => {
            if (c === null || c === undefined) return;
            e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
        });
        return e;
    }

    // Valida formato de URL; admite varias separadas por coma y URLs sin
    // esquema (www.ejemplo.com): es como los usuarios copian los enlaces.
    function esUrlValida(v) {
        return v.split(',').every(p => {
            p = p.trim();
            if (!p) return true;
            try {
                const probe = p.includes('://') ? p : 'https://' + p;
                const u = new URL(probe);
                return (u.protocol === 'http:' || u.protocol === 'https:')
                    && u.hostname.includes('.');
            } catch (e) {
                return false;
            }
        });
    }

    // Adjunta feedback visual de URL inválida a un input; devuelve el span de error
    function attachUrlValidation(input) {
        const err = el('span', {
            style: 'display: none; color: #dc2626; font-size: 0.75rem;'
        }, ['Ingrese una URL válida (ej: https://sitio.gov.co/pagina)']);
        input.addEventListener('input', () => {
            const v = input.value.trim();
            const ok = !v || esUrlValida(v);
            input.style.borderColor = ok ? '' : '#dc2626';
            err.style.display = ok ? 'none' : 'block';
        });
        return err;
    }

    // Campo URL múltiple: una pila de inputs URL + botón '+' para añadir.
    // Persiste como string único separado por ';' (compatible con datos
    // guardados de un solo enlace). get() lee el string, set(str) lo escribe.
    // Expone .value/.disabled vía defineProperty para que el código de
    // filas fijas y control_bloqueo lo trate como un input normal.
    function campoUrlMulti(get, set, placeholder) {
        const wrap = el('div', { class: 'iced-multiurl' });
        wrap._esMultiUrl = true;

        const join = () =>
            [...wrap.querySelectorAll('input')].map(i => i.value.trim())
                .filter(Boolean).join('; ');

        const btnMas = el('button', {
            type: 'button',
            style: 'border:1px dashed #94a3b8; background:#f8fafc; color:#2563eb; border-radius:8px; font-size:0.75rem; font-weight:600; padding:2px 10px; cursor:pointer;'
        }, ['+ Agregar URL']);

        const addRow = (valor) => {
            const rowEl = el('div', { style: 'display:flex; gap:6px; align-items:flex-start; margin-bottom:4px;' });
            const inpWrap = el('div', { style: 'flex:1; min-width:0;' });
            const inp = el('input', {
                type: 'url', class: 'iced-widget-input',
                placeholder: placeholder || 'https://...', style: 'width:100%;'
            });
            inp.value = valor || '';
            inp.addEventListener('input', () => set(join()));
            inpWrap.appendChild(inp);
            inpWrap.appendChild(attachUrlValidation(inp));
            const btnX = el('button', {
                type: 'button', title: 'Quitar URL',
                style: 'border:none; background:none; color:#dc2626; font-size:1.1rem; line-height:1; padding:4px 2px; cursor:pointer;'
            }, ['×']);
            btnX.addEventListener('click', () => { rowEl.remove(); set(join()); });
            rowEl.appendChild(inpWrap);
            rowEl.appendChild(btnX);
            wrap.insertBefore(rowEl, btnMas);
            return inp;
        };

        btnMas.addEventListener('click', () => addRow('').focus());
        wrap.appendChild(btnMas);

        const rebuild = () => {
            wrap.querySelectorAll('div').forEach(d => d.remove());
            const partes = String(get() || '').split(';').map(p => p.trim()).filter(Boolean);
            if (!partes.length) partes.push('');
            partes.forEach(addRow);
        };
        rebuild();

        let deshab = false;
        Object.defineProperty(wrap, 'value', {
            get: () => join(),
            set: v => { set(String(v || '')); rebuild(); },
        });
        Object.defineProperty(wrap, 'disabled', {
            get: () => deshab,
            set: v => {
                deshab = !!v;
                wrap.querySelectorAll('input').forEach(i => { i.disabled = deshab; });
                btnMas.disabled = deshab;
                btnMas.style.opacity = deshab ? '0.4' : '1';
            },
        });
        return wrap;
    }

    // Igual que campoUrlMulti pero para texto plano (tipo 'texto-multi'):
    // varias entradas por opción con botón '+' (ej. documentos de P8/P9);
    // se guarda un solo string unido por '; ' (compatible con backend).
    function campoTextoMulti(get, set, placeholder, btnLabel) {
        const wrap = el('div', { class: 'iced-multiurl' });
        wrap._esMultiUrl = true;

        const join = () =>
            [...wrap.querySelectorAll('input')].map(i => i.value.trim())
                .filter(Boolean).join('; ');

        const btnMas = el('button', {
            type: 'button',
            style: 'border:1px dashed #94a3b8; background:#f8fafc; color:#2563eb; border-radius:8px; font-size:0.75rem; font-weight:600; padding:2px 10px; cursor:pointer;'
        }, [btnLabel || '+ Agregar']);

        const addRow = (valor) => {
            const rowEl = el('div', { style: 'display:flex; gap:6px; align-items:flex-start; margin-bottom:4px;' });
            const inp = el('input', {
                type: 'text', class: 'iced-widget-input',
                placeholder: placeholder || '', style: 'flex:1; min-width:0;'
            });
            inp.value = valor || '';
            inp.addEventListener('input', () => set(join()));
            const btnX = el('button', {
                type: 'button', title: 'Quitar',
                style: 'border:none; background:none; color:#dc2626; font-size:1.1rem; line-height:1; padding:4px 2px; cursor:pointer;'
            }, ['×']);
            btnX.addEventListener('click', () => { rowEl.remove(); set(join()); });
            rowEl.appendChild(inp);
            rowEl.appendChild(btnX);
            wrap.insertBefore(rowEl, btnMas);
            return inp;
        };

        btnMas.addEventListener('click', () => addRow('').focus());
        wrap.appendChild(btnMas);

        const rebuild = () => {
            wrap.querySelectorAll('div').forEach(d => d.remove());
            const partes = String(get() || '').split(';').map(p => p.trim()).filter(Boolean);
            if (!partes.length) partes.push('');
            partes.forEach(addRow);
        };
        rebuild();

        let deshab = false;
        Object.defineProperty(wrap, 'disabled', {
            get: () => deshab,
            set: v => {
                deshab = !!v;
                wrap.querySelectorAll('input').forEach(i => { i.disabled = deshab; });
                btnMas.disabled = deshab;
                btnMas.style.opacity = deshab ? '0.4' : '1';
            },
        });
        return wrap;
    }

    // Evita que la rueda del mouse cambie el valor de inputs numéricos enfocados
    // (ej: porcentajes de P21). Al hacer wheel sobre un input[type=number] se
    // desenfoca, así el valor no cambia y la página sigue desplazándose.
    function preventNumberScroll() {
        const form = document.getElementById('iced-form');
        if (!form || form.dataset.wheelGuard === '1') return;
        form.dataset.wheelGuard = '1';
        form.addEventListener('wheel', function(e) {
            const t = e.target;
            if (t && t.tagName === 'INPUT' && t.type === 'number') {
                t.blur();
            }
        }, { passive: true });
    }

    // Evita que Enter envíe el formulario accidentalmente (avance/retroceso de paso).
    // Se permite Enter en textarea (salto de línea) y en botones/enlaces (activación).
    function preventEnterSubmit() {
        const form = document.getElementById('iced-form');
        if (!form || form.dataset.enterGuard === '1') return;
        form.dataset.enterGuard = '1';
        form.addEventListener('keydown', function(e) {
            if (e.key !== 'Enter') return;
            const t = e.target;
            if (!t || !t.tagName) return;
            if (t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON' || t.tagName === 'A') return;
            if (t.tagName === 'INPUT' && (t.type === 'submit' || t.type === 'button')) return;
            e.preventDefault();
        });
    }

    // ================================================================
    // Widget: checkbox-tabla
    // ================================================================
    // config: { 
    //   opciones: [{codigo, texto, columnas: [{name, label, tipo}]}], 
    //   exclusiva?: "codigo",
    //   con_detalle?: ["codigo1", "codigo2"] - solo estas opciones tienen input editable
    // }

    function renderCheckboxTabla(container, config, targetName) {
        let data = readJson(targetName, {});
        // Formato previo (tabla-simple / importador): [{herramienta,
        // documento_seccion}] → dict {herramienta: {seleccion:true,
        // documento:'…; …'}} para no perder respuestas ya guardadas.
        if (Array.isArray(data)) {
            const conv = {};
            data.forEach(it => {
                const h = it && it.herramienta;
                if (!h) return;
                const doc = it.documento || it.documento_seccion || '';
                if (!conv[h]) conv[h] = { seleccion: true };
                conv[h].documento = [conv[h].documento, doc]
                    .filter(Boolean).join('; ');
            });
            data = conv;
            writeJson(targetName, conv);
        }
        const opciones = config.opciones || [];
        const exclusiva = config.exclusiva;
        const conDetalle = config.con_detalle; // Array de códigos que tienen input
        const columnas = config.columnas || [{ name: 'detalle', label: 'Detalle', tipo: 'texto' }];

        container.innerHTML = '';
        const table = el('table', { class: 'iced-widget-table' });

        // Header
        const thead = el('thead', {}, [
            el('tr', {}, [
                el('th', { style: 'width: 45px;' }, ['']),
                el('th', {}, ['Opción']),
                ...columnas.map(c => el('th', {}, [c.label]))
            ])
        ]);
        table.appendChild(thead);

        // Body
        const tbody = el('tbody');
        opciones.forEach(opt => {
            const row = data[opt.codigo] || { seleccion: false };
            const tr = el('tr', { 'data-codigo': opt.codigo });

            // Checkbox
            const cb = el('input', {
                type: 'checkbox',
                class: 'iced-widget-checkbox',
                'data-codigo': opt.codigo,
            });
            cb.checked = !!row.seleccion;
            cb.addEventListener('change', () => {
                const current = readJson(targetName, {});
                if (!current[opt.codigo]) current[opt.codigo] = {};
                current[opt.codigo].seleccion = cb.checked;

                // Manejar exclusiva (ej: "ninguna" limpia las demás)
                if (exclusiva && cb.checked && opt.codigo === exclusiva) {
                    opciones.forEach(o => {
                        if (o.codigo !== exclusiva) {
                            if (current[o.codigo]) {
                                current[o.codigo].seleccion = false;
                                // Limpiar detalles de columnas
                                columnas.forEach(col => { delete current[o.codigo][col.name]; });
                            }
                        }
                    });
                } else if (exclusiva && cb.checked && opt.codigo !== exclusiva) {
                    if (current[exclusiva]) {
                        current[exclusiva].seleccion = false;
                        columnas.forEach(col => { delete current[exclusiva][col.name]; });
                    }
                }

                // Si se desmarca una opción, limpiar sus detalles
                if (!cb.checked) {
                    columnas.forEach(col => { delete current[opt.codigo][col.name]; });
                }

                writeJson(targetName, current);
                renderCheckboxTabla(container, config, targetName);
            });

            tr.appendChild(el('td', {}, [cb]));
            tr.appendChild(el('td', { class: 'iced-widget-opt-label' }, [opt.texto]));

            // Columnas de detalle: solo para opciones en con_detalle (o todas si no se especifica)
            // La opción exclusiva (ej: 'No se incluyen') nunca tiene campos de texto
            const tieneDetalle = conDetalle ? conDetalle.includes(opt.codigo) : true;
            if (opt.codigo === exclusiva || !tieneDetalle) {
                // Celda vacía o mensaje para opción exclusiva o sin detalle
                columnas.forEach(() => {
                    tr.appendChild(el('td', { 
                        style: 'background: #f3f4f6; color: #9ca3af; font-style: italic; font-size: 0.85rem;'
                    }, ['—']));
                });
            } else {
                // Columnas de detalle (solo editable si está seleccionada)
                columnas.forEach(col => {
                    let tdChildren;
                    if (col.tipo === 'url') {
                        // Multi-URL: botón '+' para añadir más enlaces; se guarda
                        // un solo string separado por ';' (compatible con backend)
                        const multi = campoUrlMulti(
                            () => (readJson(targetName, {})[opt.codigo] || {})[col.name] || '',
                            v => {
                                const current = readJson(targetName, {});
                                if (!current[opt.codigo]) current[opt.codigo] = {};
                                current[opt.codigo][col.name] = v;
                                writeJson(targetName, current);
                            },
                            col.placeholder);
                        multi.disabled = !row.seleccion;
                        tdChildren = [multi];
                    } else if (col.tipo === 'texto-multi') {
                        // Multi-texto: botón '+' para añadir más entradas
                        // (documentos de P8/P9); un solo string con '; '.
                        const multi = campoTextoMulti(
                            () => (readJson(targetName, {})[opt.codigo] || {})[col.name] || '',
                            v => {
                                const current = readJson(targetName, {});
                                if (!current[opt.codigo]) current[opt.codigo] = {};
                                current[opt.codigo][col.name] = v;
                                writeJson(targetName, current);
                            },
                            col.placeholder, col.boton);
                        multi.disabled = !row.seleccion;
                        tdChildren = [multi];
                    } else {
                        const input = el('input', {
                            type: 'text',
                            class: 'iced-widget-input',
                            placeholder: col.placeholder || '',
                            disabled: row.seleccion ? null : 'disabled',
                        });
                        input.value = row[col.name] || '';
                        input.addEventListener('input', () => {
                            const current = readJson(targetName, {});
                            if (!current[opt.codigo]) current[opt.codigo] = {};
                            current[opt.codigo][col.name] = input.value;
                            writeJson(targetName, current);
                        });
                        tdChildren = [input];
                    }
                    tr.appendChild(el('td', {}, tdChildren));
                });
            }

            tbody.appendChild(tr);
        });
        table.appendChild(tbody);

        // Envolver tabla en contenedor con scroll horizontal para tablas anchas
        const wrapper = el('div', { class: 'iced-widget-table-wrapper' });
        wrapper.appendChild(table);
        container.appendChild(wrapper);
    }

    // ================================================================
    // Widget: tabla-simple (filas dinámicas)
    // ================================================================
    // config: { columnas: [{name, label, tipo}], min_filas, max_filas }

    function renderTablaSimple(container, config, targetName) {
        const columnas = config.columnas || [];
        const minFilas = config.min_filas || 1;
        const maxFilas = config.max_filas || 20;
        // Reglas opcionales: config.control_bloqueo = {campo, valor, excluir[], campos[], valor_bloqueado}
        // o lista de reglas. Cuando fila[campo] === valor se deshabilitan los inputs
        // objetivo (todos menos excluir, o solo los listados en campos). Si la regla
        // define valor_bloqueado (p.ej. 'na'), se escribe en el JSON al bloquear y se
        // limpia al desbloquear.
        const controlBloqueo = config.control_bloqueo || null;
        const reglasBloqueo = controlBloqueo
            ? (Array.isArray(controlBloqueo) ? controlBloqueo : [controlBloqueo])
            : [];
        // Regla opcional: si config.autollenado = {campo_origen, campo_destino, mapa{}},
        // al cambiar campo_origen se rellena campo_destino con mapa[valor].
        const autollenado = config.autollenado || null;
        // Filas precargadas desde el backend (p.ej. OOEE del organismo en P23):
        // se insertan al inicio si el usuario aún no guardó filas. Las primeras
        // `filas_bloqueadas` no se pueden eliminar y sus `fila_fija_campos`
        // quedan deshabilitados (el delegado solo marca Sí/No).
        const filasIniciales = Array.isArray(config.filas_iniciales) ? config.filas_iniciales : [];
        const filasBloqueadas = config.filas_bloqueadas || 0;
        const filaFijaCampos = config.fila_fija_campos || [];
        let filas = readJson(targetName, null);
        const sinDatos = !Array.isArray(filas) || !filas.length;  // '{}' legacy o vacío
        filas = sinDatos ? [] : filas;
        if (sinDatos && filasIniciales.length) {
            filas = filasIniciales.map(f => ({ ...f }));
            writeJson(targetName, filas);  // persistir precarga
        }
        // min_filas solo rellena cuando no hay datos previos: si el usuario ya
        // guardó menos filas que las OOEE precargadas, no inyectar vacías.
        if (sinDatos) {
            while (filas.length < minFilas) {
                filas.push({});
            }
        }

        function sync() {
            writeJson(targetName, filas);
        }

        function render() {
            container.innerHTML = '';
            const table = el('table', { class: 'iced-widget-table' });

            // Ancho mínimo por tipo de columna: evita el truncado en tablas
            // anchas (p. ej. P23 con ~10 columnas); el wrapper aplica scroll-x.
            const COL_MIN_WIDTH = {
                'booleano': '115px',
                'fecha': '150px',
                'numero': '110px',
                'texto': '170px',
                'textarea': '210px',
                'select': '220px',
                'organismo': '210px',
                'url': '230px',
            };

            // Header
            const thead = el('thead', {}, [
                el('tr', {}, [
                    el('th', { style: 'width: 40px; min-width: 40px;' }, ['#']),
                    ...columnas.map(c => el('th', {
                        style: 'min-width: ' + (COL_MIN_WIDTH[c.tipo] || '150px') + ';'
                    }, [
                        c.label,
                        c.requerido ? el('span', { style: 'color:#dc2626; margin-left:2px;' }, ['*']) : ''
                    ])),
                    el('th', { style: 'width: 50px; min-width: 50px;' }, [''])
                ])
            ]);
            table.appendChild(thead);

            // Body
            const tbody = el('tbody');
            filas.forEach((fila, i) => {
                const tr = el('tr');
                tr.appendChild(el('td', { class: 'iced-widget-num' }, [String(i + 1)]));

                const inputsFila = {};
                const esFilaFija = i < filasBloqueadas;
                columnas.forEach(col => {
                    let input;
                    if (col.tipo === 'booleano') {
                        input = el('select', { class: 'iced-widget-input' }, [
                            el('option', { value: '' }, ['—']),
                            el('option', { value: 'si' }, ['Sí']),
                            el('option', { value: 'no' }, ['No']),
                            // NA solo si la tabla lo habilita (config.opcion_na,
                            // p.ej. P23) y la columna no lo excluye (col.sin_na)
                            ...(config.opcion_na && !col.sin_na
                                ? [el('option', { value: 'na' }, ['NA'])] : []),
                        ]);
                        input.value = fila[col.name] || '';
                    } else if (col.tipo === 'fecha') {
                        input = el('input', { type: 'date', class: 'iced-widget-input' });
                        input.value = fila[col.name] || '';
                    } else if (col.tipo === 'organismo') {
                        // Select con los organismos activos (window.ORGANISMOS).
                        // col.excluir: nombres que no aplican en esta pregunta.
                        // col.permitir_otro: añade 'Otro' y un input '¿Cuál?' cuyo
                        // valor se guarda en fila[col.campo_otro || col.name + '_otro'].
                        // Conserva valores guardados que ya no estén en la lista.
                        const OTRO = 'Otro';
                        const campoOtro = col.campo_otro || (col.name + '_otro');
                        const excluir = (col.excluir || []).map(s => String(s).toUpperCase());
                        const valorGuardado = fila[col.name] || '';
                        const listaOrg = (window.ORGANISMOS || [])
                            .filter(n => excluir.indexOf(String(n).toUpperCase()) === -1);
                        if (valorGuardado && valorGuardado !== OTRO && !listaOrg.includes(valorGuardado)) {
                            listaOrg.push(valorGuardado);
                        }
                        input = el('select', { class: 'iced-widget-input' }, [
                            el('option', { value: '' }, ['—']),
                            ...listaOrg.map(nombre =>
                                el('option', { value: nombre }, [nombre])
                            ),
                            ...(col.permitir_otro ? [el('option', { value: OTRO }, ['Otro (especifique)'])] : [])
                        ]);
                        input.value = valorGuardado;
                        if (col.permitir_otro) {
                            const inputOtro = el('input', {
                                type: 'text', class: 'iced-widget-input',
                                placeholder: '¿Cuál?',
                                style: 'margin-top:4px;' + (valorGuardado === OTRO ? '' : 'display:none;'),
                            });
                            inputOtro.value = fila[campoOtro] || '';
                            inputOtro.addEventListener('input', () => {
                                filas[i][campoOtro] = inputOtro.value;
                                sync();
                            });
                            input.addEventListener('change', () => {
                                const esOtro = input.value === OTRO;
                                inputOtro.style.display = esOtro ? '' : 'none';
                                if (!esOtro && filas[i][campoOtro]) {
                                    delete filas[i][campoOtro];
                                    inputOtro.value = '';
                                }
                                sync();
                            });
                            // Se adjunta a la celda junto al select (ver tdChildren).
                            input._extraCelda = inputOtro;
                        }
                    } else if (col.tipo === 'select' && Array.isArray(col.opciones)) {
                        input = el('select', { class: 'iced-widget-input' }, [
                            el('option', { value: '' }, ['—']),
                            ...col.opciones.map(o =>
                                el('option', { value: typeof o === 'string' ? o : o.valor }, [typeof o === 'string' ? o : o.texto])
                            )
                        ]);
                        input.value = fila[col.name] || '';
                        // campo_derivado: guarda el texto de la opción tras el '|'
                        // (p. ej. P30 → descripcion del lineamiento desde el código MOP)
                        if (col.campo_derivado) {
                            const derivar = () => {
                                const opt = col.opciones.find(o =>
                                    (typeof o === 'string' ? o : o.valor) === input.value);
                                const txt = opt ? (typeof opt === 'string' ? opt : opt.texto) : '';
                                const partes = txt.split('|');
                                filas[i][col.campo_derivado] = partes.length > 1
                                    ? partes.slice(1).join('|').trim()
                                    : (input.value ? txt.trim() : '');
                            };
                            input.addEventListener('change', () => { derivar(); sync(); });
                            if (fila[col.name] && !fila[col.campo_derivado]) derivar();
                        }
                    } else if (col.tipo === 'textarea') {
                        input = el('textarea', {
                            class: 'iced-widget-input',
                            placeholder: col.placeholder || '',
                            rows: col.rows || 3,
                            style: 'resize: vertical; min-height: 60px;'
                        });
                        input.value = fila[col.name] || '';
                    } else if (col.tipo === 'url') {
                        // Multi-URL: '+' para añadir enlaces; el wrapper expone
                        // .value/.disabled para funcionar con filas fijas y control_bloqueo
                        input = campoUrlMulti(
                            () => filas[i][col.name] || '',
                            v => { filas[i][col.name] = v; sync(); },
                            col.placeholder);
                    } else {
                        input = el('input', {
                            type: 'text',
                            class: 'iced-widget-input',
                            placeholder: col.placeholder || '',
                        });
                        input.value = fila[col.name] || '';
                    }

                    if (!input._esMultiUrl) {
                        input.addEventListener('input', () => {
                            filas[i][col.name] = input.value;
                            sync();
                        });
                        input.addEventListener('change', () => {
                            filas[i][col.name] = input.value;
                            sync();
                        });
                    }

                    // Filas fijas: ciertos campos van deshabilitados
                    if (esFilaFija && filaFijaCampos.indexOf(col.name) !== -1) {
                        input.disabled = true;
                    }
                    inputsFila[col.name] = input;
                    const tdChildren = [input];
                    if (input._extraCelda) tdChildren.push(input._extraCelda);
                    if (col.tipo === 'url' && !input._esMultiUrl) tdChildren.push(attachUrlValidation(input));
                    tr.appendChild(el('td', {}, tdChildren));
                });

                // control_bloqueo: para cada regla, si el campo de control vale `valor`,
                // deshabilitar los inputs objetivo. Si la regla define valor_bloqueado,
                // se escribe en esos campos al bloquear y se limpia al desbloquear.
                if (reglasBloqueo.length) {
                    const aplicarReglas = () => {
                        // 1) Recolectar campos bloqueados y el valor que les corresponde
                        const bloqueadoPor = {};
                        reglasBloqueo.forEach(regla => {
                            const ctrl = inputsFila[regla.campo];
                            if (!ctrl) return;
                            // inverso: la regla aplica cuando el control NO
                            // vale `valor` — columna que solo se habilita con
                            // un valor concreto (p.ej. P23 razón no vigente).
                            const aplica = regla.inverso
                                ? ctrl.value !== regla.valor
                                : ctrl.value === regla.valor;
                            if (!aplica) return;
                            const excluir = regla.excluir || [];
                            columnas.forEach(c => {
                                if (excluir.indexOf(c.name) !== -1) return;
                                if (regla.campos && regla.campos.indexOf(c.name) === -1) return;
                                bloqueadoPor[c.name] = regla.valor_bloqueado;
                            });
                        });
                        // 2) Aplicar estado y valores
                        columnas.forEach(c => {
                            const inp = inputsFila[c.name];
                            if (!inp) return;
                            if (Object.prototype.hasOwnProperty.call(bloqueadoPor, c.name)) {
                                inp.disabled = true;
                                const vb = bloqueadoPor[c.name];
                                if (vb !== undefined && inp.value !== vb) {
                                    inp.value = vb;
                                    filas[i][c.name] = vb;
                                }
                            } else {
                                inp.disabled = false;
                                // Limpiar valor auto-seteado por reglas que ya no aplican
                                reglasBloqueo.forEach(regla => {
                                    const vb = regla.valor_bloqueado;
                                    if (vb === undefined) return;
                                    const esObjetivo = (regla.excluir || []).indexOf(c.name) === -1
                                        && (!regla.campos || regla.campos.indexOf(c.name) !== -1);
                                    if (esObjetivo && filas[i][c.name] === vb) {
                                        filas[i][c.name] = '';
                                        inp.value = '';
                                    }
                                });
                            }
                        });
                        sync();
                    };
                    reglasBloqueo.forEach(regla => {
                        const ctrl = inputsFila[regla.campo];
                        if (ctrl) ctrl.addEventListener('change', aplicarReglas);
                    });
                    aplicarReglas();
                }

                // autollenado: al cambiar campo_origen, rellenar campo_destino con mapa[valor]
                if (autollenado && inputsFila[autollenado.campo_origen] && inputsFila[autollenado.campo_destino]) {
                    const origen = inputsFila[autollenado.campo_origen];
                    const destino = inputsFila[autollenado.campo_destino];
                    origen.addEventListener('change', () => {
                        const val = autollenado.mapa[origen.value];
                        if (val !== undefined) {
                            destino.value = val;
                            filas[i][autollenado.campo_destino] = val;
                            sync();
                        }
                    });
                }

                // Botón eliminar
                const btnDel = el('button', {
                    type: 'button',
                    class: 'iced-widget-btn-del',
                    title: 'Eliminar fila',
                }, ['✕']);
                if (esFilaFija) {
                    btnDel.disabled = true;
                    btnDel.style.opacity = '0.3';
                    btnDel.title = 'Esta fila viene del inventario y no se puede eliminar';
                }
                btnDel.addEventListener('click', () => {
                    if (filas.length <= minFilas || i < filasBloqueadas) return;
                    filas.splice(i, 1);
                    sync();
                    render();
                });
                tr.appendChild(el('td', {}, [btnDel]));
                tbody.appendChild(tr);
            });
            table.appendChild(tbody);

            // Envolver tabla en contenedor con scroll horizontal para tablas anchas
            const wrapper = el('div', { class: 'iced-widget-table-wrapper' });
            wrapper.appendChild(table);
            container.appendChild(wrapper);

            // Botón agregar
            if (filas.length < maxFilas) {
                const btnAdd = el('button', {
                    type: 'button',
                    class: 'iced-widget-btn-add',
                }, ['+ Agregar fila']);
                btnAdd.addEventListener('click', () => {
                    filas.push({});
                    sync();
                    render();
                });
                container.appendChild(btnAdd);
            }
        }

        sync();
        render();
    }

    // ================================================================
    // Widget: desplegables-multiples
    // ================================================================
    // config: { cantidad: N, opciones: ["..."], permitir_otro: bool }

    function renderDesplegablesMultiples(container, config, targetName) {
        const cantidad = config.cantidad || 3;
        const opciones = config.opciones || [];
        const permitirOtro = !!config.permitir_otro;

        let valores = readJson(targetName, null) || [];
        if (!Array.isArray(valores)) valores = [];  // datos legacy: '{}' de borrador oculto
        while (valores.length < cantidad) valores.push({ valor: '', otro: '' });

        function sync() {
            writeJson(targetName, valores);
        }

        function render() {
            container.innerHTML = '';
            for (let i = 0; i < cantidad; i++) {
                const v = valores[i] || { valor: '', otro: '' };
                const wrapper = el('div', { class: 'iced-widget-select-row' });
                wrapper.appendChild(el('label', { class: 'iced-widget-select-label' }, ['#' + (i + 1)]));

                // Opciones ya usadas en otros desplegables (evitar duplicados)
                const usados = new Set(valores.map((v, idx) => idx !== i && v.valor ? v.valor : '').filter(Boolean));
                const select = el('select', { class: 'iced-widget-input' }, [
                    el('option', { value: '' }, ['— Seleccione —']),
                    ...opciones.map(o => {
                        const yaUsado = usados.has(o) && v.valor !== o;
                        return el('option', { value: o, disabled: yaUsado ? 'disabled' : null, style: yaUsado ? 'color: #9ca3af;' : '' }, [o + (yaUsado ? ' (ya seleccionado)' : '')]);
                    }),
                    permitirOtro ? el('option', { value: '__otro__' }, ['Otro (especificar)']) : null,
                ]);
                select.value = v.valor || '';
                select.addEventListener('change', () => {
                    valores[i].valor = select.value;
                    sync();
                    render();
                });
                wrapper.appendChild(select);

                if (v.valor === '__otro__') {
                    const otro = el('input', {
                        type: 'text',
                        class: 'iced-widget-input',
                        placeholder: 'Especifique'
                    });
                    otro.value = v.otro || '';
                    otro.addEventListener('input', () => {
                        valores[i].otro = otro.value;
                        sync();
                    });
                    wrapper.appendChild(otro);
                }

                container.appendChild(wrapper);
            }
        }

        sync();
        render();
    }

    // ================================================================
    // Widget: matriz-satisfaccion
    // ================================================================
    // config: { indicadores: [...], niveles: [...], urls: N }

    function renderMatrizSatisfaccion(container, config, targetName) {
        const indicadores = config.indicadores || [];
        const niveles = config.niveles || [];
        const urlsCount = config.urls || 2;

        let data = readJson(targetName, null) || { matriz: {}, urls: [] };
        if (Array.isArray(data)) data = { matriz: {}, urls: [] };  // legacy '[]'
        if (!data.matriz) data.matriz = {};
        if (!data.urls) data.urls = [];
        while (data.urls.length < urlsCount) data.urls.push('');

        function sync() {
            writeJson(targetName, data);
        }

        container.innerHTML = '';

        // Contenedor scrollable para la tabla matriz
        const scrollWrapper = el('div', { 
            style: 'overflow-x: auto; -webkit-overflow-scrolling: touch; margin-bottom: 1rem;'
        });

        // Tabla matriz
        const table = el('table', { 
            class: 'iced-widget-table',
            style: 'min-width: 800px;'  // Ancho mínimo para forzar scroll en pantallas pequeñas
        });
        const thead = el('thead', {}, [
            el('tr', {}, [
                el('th', { style: 'min-width: 300px;' }, ['Indicador']),
                ...niveles.map(n => el('th', { style: 'text-align: center; font-size: 0.75rem; min-width: 120px;' }, [n]))
            ])
        ]);
        table.appendChild(thead);

        const tbody = el('tbody');
        indicadores.forEach((ind, i) => {
            const tr = el('tr');
            tr.appendChild(el('td', { class: 'iced-widget-opt-label', style: 'min-width: 300px;' }, [ind]));
            niveles.forEach(nivel => {
                const td = el('td', { style: 'text-align: center; min-width: 120px;' });
                const radio = el('input', {
                    type: 'radio',
                    name: targetName + '_radio_' + i,
                    value: nivel,
                });
                radio.checked = (data.matriz[ind] === nivel);
                radio.addEventListener('change', () => {
                    data.matriz[ind] = nivel;
                    sync();
                });
                td.appendChild(radio);
                tr.appendChild(td);
            });
            tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        scrollWrapper.appendChild(table);
        container.appendChild(scrollWrapper);

        // URLs de evidencia: dinámicas — mínimo `urlsCount` filas y
        // botón '+ Agregar URL' para anexar más (data.urls sigue array).
        const urlSection = el('div', { class: 'iced-widget-urls' });
        urlSection.appendChild(el('label', { class: 'iced-widget-section-label' }, ['URLs de evidencia *']));

        const syncUrls = () => {
            data.urls = [...urlSection.querySelectorAll('input[type="url"]')]
                .map(i => i.value);
            sync();
        };

        const btnMasUrl = el('button', {
            type: 'button',
            style: 'border:1px dashed #94a3b8; background:#f8fafc; color:#2563eb; border-radius:8px; font-size:0.75rem; font-weight:600; padding:2px 10px; cursor:pointer;'
        }, ['+ Agregar URL']);

        const addUrlRow = (valor) => {
            const rowEl = el('div', { style: 'display:flex; gap:6px; align-items:flex-start; margin-bottom:4px;' });
            const inpWrap = el('div', { style: 'flex:1; min-width:0;' });
            const n = urlSection.querySelectorAll('input[type="url"]').length + 1;
            const inp = el('input', {
                type: 'url', class: 'iced-widget-input',
                placeholder: 'URL ' + n, style: 'width:100%;'
            });
            inp.value = valor || '';
            inp.addEventListener('input', syncUrls);
            inpWrap.appendChild(inp);
            inpWrap.appendChild(attachUrlValidation(inp));
            const btnX = el('button', {
                type: 'button', title: 'Quitar URL',
                style: 'border:none; background:none; color:#dc2626; font-size:1.1rem; line-height:1; padding:4px 2px; cursor:pointer;'
            }, ['×']);
            btnX.addEventListener('click', () => { rowEl.remove(); syncUrls(); });
            rowEl.appendChild(inpWrap);
            rowEl.appendChild(btnX);
            urlSection.insertBefore(rowEl, btnMasUrl);
            return inp;
        };
        btnMasUrl.addEventListener('click', () => addUrlRow('').focus());

        // El botón debe estar en urlSection ANTES de crear filas: addUrlRow
        // inserta cada fila antes de él (insertBefore exige que sea hijo).
        urlSection.appendChild(btnMasUrl);
        data.urls.forEach(addUrlRow);  // ya está paddeado a urlsCount
        container.appendChild(urlSection);

        sync();
    }

    // ================================================================
    // Widget: opciones-con-detalle
    // ================================================================
    // config: { opciones: [{codigo, texto, label_cual}], exclusiva?: "codigo" }

    function renderOpcionesDetalle(container, config, targetName) {
        const data = readJson(targetName, {});
        const opciones = config.opciones || [];
        const exclusiva = config.exclusiva;

        container.innerHTML = '';
        opciones.forEach(opt => {
            const row = data[opt.codigo] || { seleccion: false, cual: '' };
            const wrapper = el('div', { class: 'iced-widget-option-row' });

            const cb = el('input', { type: 'checkbox' });
            cb.checked = !!row.seleccion;
            // Texto en <span>: un text-node suelto dentro de un label flex
            // se vuelve flex-item anónimo y Safari lo encoge/recorta.
            const label = el('label', { class: 'iced-widget-opt-label-inline' }, [cb, el('span', {}, [opt.texto])]);

            cb.addEventListener('change', () => {
                const current = readJson(targetName, {});
                if (!current[opt.codigo]) current[opt.codigo] = {};
                current[opt.codigo].seleccion = cb.checked;

                if (exclusiva && cb.checked && opt.codigo === exclusiva) {
                    opciones.forEach(o => {
                        if (o.codigo !== exclusiva && current[o.codigo]) current[o.codigo].seleccion = false;
                    });
                } else if (exclusiva && cb.checked && opt.codigo !== exclusiva) {
                    if (current[exclusiva]) current[exclusiva].seleccion = false;
                }

                writeJson(targetName, current);
                renderOpcionesDetalle(container, config, targetName);
            });

            wrapper.appendChild(label);

            if (row.seleccion && opt.label_cual) {
                const inp = el('input', {
                    type: 'text',
                    class: 'iced-widget-input',
                    placeholder: opt.label_cual,
                });
                inp.value = row.cual || '';
                inp.addEventListener('input', () => {
                    const current = readJson(targetName, {});
                    if (!current[opt.codigo]) current[opt.codigo] = {};
                    current[opt.codigo].cual = inp.value;
                    writeJson(targetName, current);
                });
                wrapper.appendChild(inp);
            }

            container.appendChild(wrapper);
        });
    }

    // ================================================================
    // Widget: rrhh-tabla (P19)
    // ================================================================
    // config: { min_filas, max_filas, categorias_nombrado, categorias_contratista, niveles_formacion, etapas }

    function renderRRHHTabla(container, config, targetName) {
        const minFilas = config.min_filas || 0;
        const maxFilas = config.max_filas || 100;
        const catNombrado = config.categorias_nombrado || [];
        const catContratista = config.categorias_contratista || [];
        const niveles = config.niveles_formacion || [];
        const etapas = config.etapas || [];

        let filas = readJson(targetName, null) || [];
        if (!Array.isArray(filas)) filas = [];  // datos legacy: '{}' de borrador oculto
        while (filas.length < minFilas) filas.push({});

        function newRow() {
            return {
                nombre_completo: '',
                correo: '',
                telefono: '',
                grupo: '',
                anios_experiencia: '',
                inicio_participacion: '',
                tipo_vinculacion: 'contratista',
                categoria_cargo: '',
                nivel_formacion: '',
                etapas_proceso: [],
                funciones_estadisticas: '',
            };
        }

        function sync() { writeJson(targetName, filas); }

        function render() {
            container.innerHTML = '';
            container.appendChild(el('div', {
                class: 'iced-widget-section-label',
                style: 'margin-bottom: 0.5rem;'
            }, ['PERSONAS VINCULADAS A PRODUCCIÓN ESTADÍSTICA (' + filas.length + ')']));

            if (filas.length === 0) {
                container.appendChild(el('p', {
                    style: 'color: var(--iced-muted, #64748b); font-size: 0.85rem; padding: 1rem; text-align: center;'
                }, ['No se ha registrado personal. Use el botón "Agregar persona" para iniciar.']));
            }

            filas.forEach((fila, i) => {
                const card = el('div', { class: 'iced-rrhh-card' });

                // Header con número y botón eliminar
                const header = el('div', { class: 'iced-rrhh-card-header' }, [
                    el('span', { class: 'iced-rrhh-num' }, ['Persona #' + (i + 1)]),
                ]);
                const btnDel = el('button', {
                    type: 'button',
                    class: 'iced-widget-btn-del',
                    title: 'Eliminar persona',
                }, ['✕']);
                btnDel.addEventListener('click', () => {
                    filas.splice(i, 1);
                    sync();
                    render();
                });
                header.appendChild(btnDel);
                card.appendChild(header);

                // Grid de campos
                const grid = el('div', { class: 'iced-rrhh-grid' });

                // Campo helper
                function addField(label, input, wide) {
                    const w = el('div', { class: wide ? 'iced-rrhh-field wide' : 'iced-rrhh-field' }, [
                        el('label', { class: 'iced-widget-select-label' }, [label]),
                        input,
                    ]);
                    grid.appendChild(w);
                }

                // Nombre completo
                const inpNombre = el('input', { type: 'text', class: 'iced-widget-input', placeholder: 'Nombre completo' });
                inpNombre.value = fila.nombre_completo || '';
                inpNombre.addEventListener('input', () => { filas[i].nombre_completo = inpNombre.value; sync(); });
                addField('Nombre completo *', inpNombre, true);

                // Correo
                const inpCorreo = el('input', { type: 'email', class: 'iced-widget-input', placeholder: 'correo@cali.gov.co' });
                inpCorreo.value = fila.correo || '';
                const errCorreo = el('span', { style: 'display: none; color: #dc2626; font-size: 0.75rem;' }, ['Correo inválido']);
                inpCorreo.addEventListener('input', () => {
                    filas[i].correo = inpCorreo.value;
                    const v = inpCorreo.value.trim();
                    const ok = !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
                    inpCorreo.style.borderColor = ok ? '' : '#dc2626';
                    errCorreo.style.display = ok ? 'none' : 'block';
                    sync();
                });
                addField('Correo electrónico', el('div', {}, [inpCorreo, errCorreo]));

                // Teléfono
                const inpTel = el('input', { type: 'tel', inputmode: 'tel', class: 'iced-widget-input', placeholder: '3001234567 o +573001234567', maxlength: '13', title: 'Máximo 10 dígitos, o 12 con prefijo +' });
                inpTel.value = fila.telefono || '';
                const errTel = el('span', {
                    style: 'display: none; color: #dc2626; font-size: 0.75rem;'
                }, ['Máximo 10 dígitos, o 12 con prefijo "+"']);
                inpTel.addEventListener('input', () => {
                    let limpio = inpTel.value.replace(/[^0-9+]/g, '').replace(/(?!^)\+/g, '');
                    const conMas = limpio.startsWith('+');
                    const digitos = limpio.replace(/\D/g, '');
                    const maxDig = conMas ? 12 : 10;
                    let excede = false;
                    if (digitos.length > maxDig) {
                        limpio = (conMas ? '+' : '') + digitos.slice(0, maxDig);
                        excede = true;
                    }
                    if (inpTel.value !== limpio) {
                        inpTel.value = limpio;
                    }
                    errTel.style.display = excede ? 'block' : 'none';
                    inpTel.style.borderColor = excede ? '#dc2626' : '';
                    filas[i].telefono = inpTel.value;
                    sync();
                });
                addField('Teléfono', el('div', {}, [inpTel, errTel]));

                // Grupo
                const inpGrupo = el('input', { type: 'text', class: 'iced-widget-input', placeholder: 'Grupo / área' });
                inpGrupo.value = fila.grupo || '';
                inpGrupo.addEventListener('input', () => { filas[i].grupo = inpGrupo.value; sync(); });
                addField('Grupo al que pertenece', inpGrupo);

                // Años experiencia
                const inpAnios = el('input', { type: 'number', min: '0', max: '80', class: 'iced-widget-input' });
                inpAnios.value = fila.anios_experiencia || '';
                inpAnios.addEventListener('input', () => { filas[i].anios_experiencia = inpAnios.value; sync(); });
                addField('Años de experiencia profesional', inpAnios);

                // Inicio de participación (mm/aaaa)
                const inpInicio = el('input', { type: 'text', inputmode: 'numeric', class: 'iced-widget-input', placeholder: 'MM/AAAA', maxlength: '7' });
                inpInicio.value = fila.inicio_participacion || '';
                const errInicio = el('span', {
                    style: 'display: none; color: #dc2626; font-size: 0.75rem;'
                }, ['Formato MM/AAAA con mes entre 01 y 12 (ej: 03/2024)']);
                inpInicio.addEventListener('input', () => {
                    // Solo dígitos, auto-insertar '/'
                    let v = inpInicio.value.replace(/\D/g, '').slice(0, 6);
                    if (v.length > 2) v = v.slice(0, 2) + '/' + v.slice(2);
                    if (inpInicio.value !== v) inpInicio.value = v;
                    // Validar mes 01-12 solo cuando está completo
                    const mes = parseInt(v.slice(0, 2), 10);
                    const invalido = v.length === 7 && !(mes >= 1 && mes <= 12);
                    errInicio.style.display = invalido ? 'block' : 'none';
                    inpInicio.style.borderColor = invalido ? '#dc2626' : '';
                    filas[i].inicio_participacion = inpInicio.value;
                    sync();
                });
                addField('Inicio de participación en el proceso de producción estadística en el organismo (mm/aaaa)', el('div', {}, [inpInicio, errInicio]));

                // Tipo vinculación
                const selTipo = el('select', { class: 'iced-widget-input' }, [
                    el('option', { value: 'nombrado' }, ['Nombrado']),
                    el('option', { value: 'contratista' }, ['Contratista']),
                ]);
                selTipo.value = fila.tipo_vinculacion || 'contratista';
                selTipo.addEventListener('change', () => {
                    filas[i].tipo_vinculacion = selTipo.value;
                    filas[i].categoria_cargo = '';  // reset al cambiar tipo
                    sync();
                    render();
                });
                addField('Tipo de vinculación', selTipo);

                // Categoría de cargo (depende del tipo)
                const cats = filas[i].tipo_vinculacion === 'nombrado' ? catNombrado : catContratista;
                const selCat = el('select', { class: 'iced-widget-input' }, [
                    el('option', { value: '' }, ['—']),
                    ...cats.map(c => el('option', { value: c.valor }, [c.texto])),
                ]);
                selCat.value = fila.categoria_cargo || '';
                selCat.addEventListener('change', () => { filas[i].categoria_cargo = selCat.value; sync(); });
                addField('Categoría del cargo', selCat);

                // Nivel formación
                const selNivel = el('select', { class: 'iced-widget-input' }, [
                    el('option', { value: '' }, ['—']),
                    ...niveles.map(n => el('option', { value: n.valor }, [n.texto])),
                ]);
                selNivel.value = fila.nivel_formacion || '';
                selNivel.addEventListener('change', () => { filas[i].nivel_formacion = selNivel.value; sync(); });
                addField('Nivel de formación académica', selNivel);

                // Funciones estadísticas (desplegable Sí/No)
                // Guarda 'si'/'no'. Lee respuestas legacy guardadas como booleano.
                const selFunc = el('select', { class: 'iced-widget-input' }, [
                    el('option', { value: '' }, ['—']),
                    el('option', { value: 'si' }, ['Sí']),
                    el('option', { value: 'no' }, ['No']),
                ]);
                const funcVal = fila.funciones_estadisticas;
                selFunc.value = (funcVal === 'si' || funcVal === true) ? 'si'
                    : (funcVal === 'no' || funcVal === false) ? 'no' : '';
                selFunc.addEventListener('change', () => { filas[i].funciones_estadisticas = selFunc.value; sync(); });
                addField('¿Dentro de funciones/actividades contractuales, se describe de manera específica la realización de actividades de producción o gestión de la información estadística?', selFunc, true);

                // Etapas del proceso (multi-checkbox)
                const etapasWrap = el('div', { class: 'iced-rrhh-etapas' });
                const etapasSeleccionadas = Array.isArray(fila.etapas_proceso) ? fila.etapas_proceso : [];
                etapas.forEach(et => {
                    const cb = el('input', { type: 'checkbox', value: et.valor });
                    cb.checked = etapasSeleccionadas.includes(et.valor);
                    // Texto en <span>: un text-node suelto dentro de un label
                    // flex se vuelve flex-item anónimo y Safari lo encoge/
                    // recorta; el span le da caja propia y permite ajuste.
                    const lbl = el('label', { class: 'iced-rrhh-etapa-chip' },
                        [cb, el('span', {}, [et.texto])]);
                    // :has() no existe en Safari <15.4: clase .checked espejo
                    lbl.classList.toggle('checked', cb.checked);
                    cb.addEventListener('change', () => {
                        lbl.classList.toggle('checked', cb.checked);
                        const current = filas[i].etapas_proceso || [];
                        if (cb.checked && !current.includes(et.valor)) {
                            current.push(et.valor);
                        } else if (!cb.checked) {
                            const idx = current.indexOf(et.valor);
                            if (idx >= 0) current.splice(idx, 1);
                        }
                        filas[i].etapas_proceso = current;
                        sync();
                    });
                    etapasWrap.appendChild(lbl);
                });
                addField('Etapa del proceso en el que participa', etapasWrap, true);

                card.appendChild(grid);
                container.appendChild(card);
            });

            // Botón agregar
            if (filas.length < maxFilas) {
                const btnAdd = el('button', {
                    type: 'button',
                    class: 'iced-widget-btn-add',
                }, ['+ Agregar persona']);
                btnAdd.addEventListener('click', () => {
                    filas.push(newRow());
                    sync();
                    render();
                });
                container.appendChild(btnAdd);
            }
        }

        sync();
        render();
    }

    // ================================================================
    // Widget: personas-contacto-inline
    // ================================================================
    // Maneja múltiples personas de contacto (módulo A: P2-P5)
    // Estructura: [{ nombre_completo, tipo_vinculacion, cargo, correo, telefono }]

    function renderPersonasContactoInline(container, config, targetName) {
        const data = readJson(targetName, []);
        const filas = Array.isArray(data) ? data : [];  // datos legacy: '{}' de borrador oculto
        const minFilas = config.min || 1;
        const catNombrado = config.categorias_nombrado || [];
        const catContratista = config.categorias_contratista || [];
        // Sin límite máximo - permite agregar tantas personas como necesite

        function newRow() {
            return { nombre_completo: '', tipo_vinculacion: 'nombrado', cargo: '', correo: '', telefono: '' };
        }

        function sync() {
            writeJson(targetName, filas);
        }

        function render() {
            container.innerHTML = '';

            // Header informativo
            const header = el('div', { 
                class: 'iced-widget-subtitle',
                style: 'margin-bottom: 1rem; color: #64748b; font-size: 0.9rem;'
            }, [
                'Registre al menos una persona de contacto. Puede agregar tantas como necesite. ',
                el('span', { style: 'color: #dc2626;' }, ['* Campos requeridos'])
            ]);
            container.appendChild(header);

            // Contador
            const contador = el('div', { 
                style: 'margin-bottom: 1rem; font-size: 0.85rem; color: #64748b;' 
            }, [
                'Personas registradas: ',
                el('strong', {}, [String(filas.length)])
            ]);
            container.appendChild(contador);

            // Lista de personas
            filas.forEach((fila, i) => {
                const card = el('div', { 
                    class: 'iced-rrhh-card',
                    style: 'margin-bottom: 1rem; padding: 1rem; border: 1px solid #e2e8f0; border-radius: 0.5rem; background: #fff;'
                });

                // Header de la tarjeta con número y botón eliminar
                const cardHeader = el('div', { 
                    style: 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; padding-bottom: 0.5rem; border-bottom: 1px solid #e2e8f0;'
                });
                
                const numero = el('span', { 
                    style: 'font-weight: 600; color: #000866;'
                }, ['Persona #' + (i + 1)]);
                
                // Botón eliminar (solo si hay más del mínimo)
                if (filas.length > minFilas) {
                    const btnEliminar = el('button', {
                        type: 'button',
                        style: 'background: #fee2e2; color: #dc2626; border: none; padding: 0.35rem 0.75rem; border-radius: 0.25rem; font-size: 0.8rem; cursor: pointer;'
                    }, ['Eliminar']);
                    btnEliminar.addEventListener('click', () => {
                        filas.splice(i, 1);
                        sync();
                        render();
                    });
                    cardHeader.appendChild(numero);
                    cardHeader.appendChild(btnEliminar);
                } else {
                    cardHeader.appendChild(numero);
                }
                
                card.appendChild(cardHeader);

                // Grid de campos
                const grid = el('div', { 
                    style: 'display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 1rem;'
                });

                // Nombre completo
                const grpNombre = el('div', { style: 'display: flex; flex-direction: column; gap: 0.35rem;' });
                grpNombre.appendChild(el('label', { style: 'font-size: 0.85rem; font-weight: 500;' }, ['Nombre completo *']));
                const inpNombre = el('input', {
                    type: 'text',
                    class: 'iced-widget-input',
                    placeholder: 'Nombre completo',
                    value: fila.nombre_completo || ''
                });
                inpNombre.addEventListener('input', () => {
                    filas[i].nombre_completo = inpNombre.value;
                    sync();
                });
                grpNombre.appendChild(inpNombre);
                grid.appendChild(grpNombre);

                // Tipo de vinculación
                const grpTipo = el('div', { style: 'display: flex; flex-direction: column; gap: 0.35rem;' });
                grpTipo.appendChild(el('label', { style: 'font-size: 0.85rem; font-weight: 500;' }, ['Tipo de vinculación *']));
                const selTipo = el('select', { class: 'iced-widget-input' }, [
                    el('option', { value: 'nombrado' }, ['Nombrado']),
                    el('option', { value: 'contratista' }, ['Contratista']),
                ]);
                selTipo.value = fila.tipo_vinculacion || 'nombrado';
                selTipo.addEventListener('change', () => {
                    filas[i].tipo_vinculacion = selTipo.value;
                    filas[i].cargo = '';  // reset cargo al cambiar tipo
                    sync();
                    render();
                });
                grpTipo.appendChild(selTipo);
                grid.appendChild(grpTipo);

                // Cargo (depende del tipo de vinculación)
                const grpCargo = el('div', { style: 'display: flex; flex-direction: column; gap: 0.35rem;' });
                grpCargo.appendChild(el('label', { style: 'font-size: 0.85rem; font-weight: 500;' }, ['Cargo *']));
                const cats = filas[i].tipo_vinculacion === 'nombrado' ? catNombrado : catContratista;
                const selCargo = el('select', { class: 'iced-widget-input', required: true }, [
                    el('option', { value: '' }, ['— Seleccione —']),
                    ...cats.map(c => el('option', { value: c.valor }, [c.texto])),
                ]);
                selCargo.value = fila.cargo || '';
                selCargo.addEventListener('change', () => {
                    filas[i].cargo = selCargo.value;
                    sync();
                });
                grpCargo.appendChild(selCargo);
                grid.appendChild(grpCargo);

                // Correo
                const grpCorreo = el('div', { style: 'display: flex; flex-direction: column; gap: 0.35rem;' });
                grpCorreo.appendChild(el('label', { style: 'font-size: 0.85rem; font-weight: 500;' }, ['Correo electrónico *']));
                const inpCorreo = el('input', {
                    type: 'email',
                    class: 'iced-widget-input',
                    placeholder: 'correo@cali.gov.co',
                    value: fila.correo || ''
                });
                const errCorreo = el('span', {
                    style: 'display: none; color: #dc2626; font-size: 0.75rem;'
                }, ['Ingrese un correo electrónico válido (ej: nombre@dominio.com)']);
                inpCorreo.addEventListener('input', () => {
                    filas[i].correo = inpCorreo.value;
                    const v = inpCorreo.value.trim();
                    const ok = !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
                    inpCorreo.style.borderColor = ok ? '' : '#dc2626';
                    errCorreo.style.display = ok ? 'none' : 'block';
                    sync();
                });
                grpCorreo.appendChild(inpCorreo);
                grpCorreo.appendChild(errCorreo);
                grid.appendChild(grpCorreo);

                // Teléfono
                const grpTel = el('div', { style: 'display: flex; flex-direction: column; gap: 0.35rem;' });
                grpTel.appendChild(el('label', { style: 'font-size: 0.85rem; font-weight: 500;' }, ['Teléfono']));
                const inpTel = el('input', {
                    type: 'tel',
                    inputmode: 'tel',
                    class: 'iced-widget-input',
                    placeholder: 'Ej: 3001234567 o +573001234567',
                    maxlength: '13',
                    title: 'Máximo 10 dígitos, o 12 dígitos con prefijo internacional (+)',
                    value: fila.telefono || ''
                });
                const errTel = el('span', {
                    style: 'display: none; color: #dc2626; font-size: 0.75rem;'
                }, ['Máximo 10 dígitos, o 12 con prefijo "+"']);
                inpTel.addEventListener('input', () => {
                    // Solo dígitos y un '+' inicial
                    let limpio = inpTel.value.replace(/[^0-9+]/g, '').replace(/(?!^)\+/g, '');
                    const conMas = limpio.startsWith('+');
                    const digitos = limpio.replace(/\D/g, '');
                    const maxDig = conMas ? 12 : 10;
                    let excede = false;
                    if (digitos.length > maxDig) {
                        limpio = (conMas ? '+' : '') + digitos.slice(0, maxDig);
                        excede = true;
                    }
                    if (inpTel.value !== limpio) {
                        inpTel.value = limpio;
                    }
                    errTel.style.display = excede ? 'block' : 'none';
                    inpTel.style.borderColor = excede ? '#dc2626' : '';
                    filas[i].telefono = inpTel.value;
                    sync();
                });
                grpTel.appendChild(inpTel);
                grpTel.appendChild(errTel);
                grid.appendChild(grpTel);

                card.appendChild(grid);
                container.appendChild(card);
            });

            // Botón agregar (sin límite máximo)
            const btnAdd = el('button', {
                type: 'button',
                class: 'iced-widget-btn-add',
                style: 'margin-top: 0.5rem;'
            }, ['+ Agregar otra persona']);
            btnAdd.addEventListener('click', () => {
                filas.push(newRow());
                sync();
                render();
            });
            container.appendChild(btnAdd);

            // Mensaje de validación si es necesario
            if (filas.length < minFilas) {
                const alert = el('div', {
                    style: 'margin-top: 1rem; padding: 0.75rem; background: #fef3c7; color: #92400e; border-radius: 0.375rem; font-size: 0.85rem;'
                }, [
                    '⚠️ Debe registrar al menos ' + minFilas + ' persona' + (minFilas > 1 ? 's' : '') + ' de contacto.'
                ]);
                container.appendChild(alert);
            }
        }

        sync();
        render();
    }

    // ================================================================
    // Widget: estructura-mop
    // ================================================================
    // Maneja MacroProceso → Proceso → Subproceso → Procedimientos (P7)
    // Datos de prueba hasta tener API real

    function renderEstructuraMOP(container, config, targetName) {
        // Estructura MOP real inyectada por el backend (views_iced.get_context_data).
        // Estructura: {macroprocesos: [], procesos: {macro: []},
        //   subprocesos: {proceso: []}, procedimientos: {subproceso: []},
        //   procedimientos_directos: {proceso: []}}
        // 'procedimientos_directos' cubre los procesos del MOP que no tienen
        // subprocesos y solo tienen procedimientos.
        const datosMOP = window.MOP_DATA || {
            macroprocesos: [], procesos: {}, subprocesos: {},
            procedimientos: {}, procedimientos_directos: {}
        };

        let data = readJson(targetName, []);
        if (!Array.isArray(data)) data = [];  // datos legacy: '{}' de borrador oculto
        let filas = Array.isArray(data) ? data : [];
        const minFilas = config.min || 1;

        // Asegurar mínimo de filas al inicializar
        while (filas.length < minFilas) {
            filas.push({ macroproceso_id: '', proceso_id: '', subproceso_id: '', procedimientos: [] });
        }

        function newRow() {
            return { macroproceso_id: '', proceso_id: '', subproceso_id: '', procedimientos: [] };
        }

        function sync() {
            writeJson(targetName, filas);
        }

        function render() {
            container.innerHTML = '';
            console.log('[MOP] Renderizando, filas:', JSON.parse(JSON.stringify(filas)));

            // Header informativo
            const header = el('div', { 
                class: 'iced-widget-subtitle',
                style: 'margin-bottom: 1rem; color: #64748b; font-size: 0.9rem;'
            }, [
                'Por favor, seleccione a continuación según la relación con el MOP. ',
                el('span', { style: 'color: #dc2626;' }, ['* Campos requeridos'])
            ]);
            container.appendChild(header);

            // Lista de bloques de subprocesos
            filas.forEach((fila, i) => {
                console.log(`[MOP] Renderizando fila ${i}:`, fila);
                const card = el('div', { 
                    class: 'iced-mop-card',
                    style: 'margin-bottom: 1.5rem; padding: 1.25rem; border: 1px solid #e2e8f0; border-radius: 0.5rem; background: #fff;'
                });

                // Header del bloque
                const cardHeader = el('div', { 
                    style: 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; padding-bottom: 0.5rem; border-bottom: 1px solid #e2e8f0;'
                });
                
                const numero = el('span', { 
                    style: 'font-weight: 600; color: #000866; font-size: 1rem;'
                }, ['Registro MOP #' + (i + 1)]);
                
                // Botón eliminar
                if (filas.length > minFilas) {
                    const btnEliminar = el('button', {
                        type: 'button',
                        style: 'background: #fee2e2; color: #dc2626; border: none; padding: 0.35rem 0.75rem; border-radius: 0.25rem; font-size: 0.8rem; cursor: pointer;'
                    }, ['Eliminar']);
                    btnEliminar.addEventListener('click', () => {
                        filas.splice(i, 1);
                        sync();
                        render();
                    });
                    cardHeader.appendChild(numero);
                    cardHeader.appendChild(btnEliminar);
                } else {
                    cardHeader.appendChild(numero);
                }
                card.appendChild(cardHeader);

                // Grid de selects
                const grid = el('div', { 
                    style: 'display: grid; grid-template-columns: 1fr 120px; gap: 1rem; margin-bottom: 1rem;'
                });

                // Select MacroProceso
                const grpMacro = el('div', { style: 'display: flex; flex-direction: column; gap: 0.35rem; grid-column: 1 / -1;' });
                grpMacro.appendChild(el('label', { style: 'font-size: 0.85rem; font-weight: 500;' }, ['MacroProceso *']));
                const selMacro = el('select', {
                    class: 'iced-widget-input',
                    style: 'width: 100%; padding: 0.5rem; border: 1px solid #d1d5db; border-radius: 0.375rem;'
                });
                selMacro.appendChild(el('option', {value: ''}, ['Seleccione...']));
                datosMOP.macroprocesos.forEach(mp => {
                    const opt = el('option', {value: mp.id}, [mp.codigo + ' - ' + mp.nombre]);
                    if (fila.macroproceso_id === mp.id) opt.selected = true;
                    selMacro.appendChild(opt);
                });
                selMacro.addEventListener('change', () => {
                    console.log(`[MOP] === MacroProceso cambiado en fila ${i}, valor: "${selMacro.value}"`);
                    filas[i].macroproceso_id = selMacro.value;
                    filas[i].proceso_id = '';
                    filas[i].subproceso_id = '';
                    filas[i].procedimientos = [];
                    console.log(`[MOP] Estado actualizado:`, JSON.parse(JSON.stringify(filas[i])));
                    sync();
                    render();
                    console.log(`[MOP] === Render completado`);
                });
                grpMacro.appendChild(selMacro);
                grid.appendChild(grpMacro);

                // Select Proceso (dependiente)
                const grpProceso = el('div', { style: 'display: flex; flex-direction: column; gap: 0.35rem; grid-column: 1 / -1;' });
                grpProceso.appendChild(el('label', { style: 'font-size: 0.85rem; font-weight: 500;' }, ['Proceso *']));
                const tieneMacro = !!fila.macroproceso_id;
                const procesosDisponibles = tieneMacro ? datosMOP.procesos[fila.macroproceso_id] : null;
                console.log(`[MOP] Fila ${i} - Proceso: disabled=${!tieneMacro}, macroproceso_id=${fila.macroproceso_id}, procesos disponibles=`, procesosDisponibles ? procesosDisponibles.length : 0);
                const selProceso = el('select', {
                    class: 'iced-widget-input',
                    style: 'width: 100%; padding: 0.5rem; border: 1px solid #d1d5db; border-radius: 0.375rem;' + (tieneMacro ? '' : ' background: #f3f4f6;')
                });
                if (!tieneMacro) selProceso.disabled = true;
                selProceso.appendChild(el('option', {value: ''}, ['Seleccione...']));
                if (procesosDisponibles && procesosDisponibles.length > 0) {
                    procesosDisponibles.forEach(p => {
                        const opt = el('option', {value: p.id}, [p.codigo + ' - ' + p.nombre]);
                        if (fila.proceso_id === p.id) opt.selected = true;
                        selProceso.appendChild(opt);
                    });
                }
                selProceso.addEventListener('change', () => {
                    console.log(`[MOP] === Proceso cambiado en fila ${i}, valor: "${selProceso.value}"`);
                    filas[i].proceso_id = selProceso.value;
                    filas[i].subproceso_id = '';
                    filas[i].procedimientos = [];
                    console.log(`[MOP] Estado actualizado:`, JSON.parse(JSON.stringify(filas[i])));
                    sync();
                    render();
                    console.log(`[MOP] === Render completado`);
                });
                grpProceso.appendChild(selProceso);
                grid.appendChild(grpProceso);

                // Select Subproceso (dependiente)
                // En el MOP real hay procesos sin subprocesos (solo procedimientos
                // directos): en ese caso el select queda deshabilitado como N/A y
                // los procedimientos se cargan por proceso.
                const tieneProceso = !!fila.proceso_id;
                const subprocesosDisponibles = tieneProceso
                    ? (datosMOP.subprocesos[fila.proceso_id] || [])
                    : [];
                const procesoTieneSubprocesos = subprocesosDisponibles.length > 0;
                const subprocesoNoAplica = tieneProceso && !procesoTieneSubprocesos;
                // Procedimientos que cuelgan directo del proceso (sin
                // subproceso). Un proceso puede tener AMBOS: subprocesos
                // y procedimientos directos — la opcion centinela permite
                // elegirlos aunque el proceso tenga subprocesos.
                const SIN_SUBPROCESO = 'SIN_SUBPROCESO';
                const procedimientosDirectos = tieneProceso
                    ? (datosMOP.procedimientos_directos[fila.proceso_id] || [])
                    : [];
                const esDirecto = fila.subproceso_id === SIN_SUBPROCESO;

                const grpSub = el('div', { style: 'display: flex; flex-direction: column; gap: 0.35rem; grid-column: 1 / -1;' });
                grpSub.appendChild(el('label', { style: 'font-size: 0.85rem; font-weight: 500;' }, [
                    subprocesoNoAplica ? 'Subproceso (el proceso no tiene subprocesos)' : 'Subproceso *'
                ]));

                const selSubproceso = el('select', {
                    class: 'iced-widget-input',
                    style: 'padding: 0.5rem; border: 1px solid #d1d5db; border-radius: 0.375rem;' + (tieneProceso && !subprocesoNoAplica ? '' : ' background: #f3f4f6;')
                });
                if (!tieneProceso || subprocesoNoAplica) selSubproceso.disabled = true;
                selSubproceso.appendChild(el('option', {value: ''}, [subprocesoNoAplica ? 'No aplica' : 'Seleccione...']));
                subprocesosDisponibles.forEach(sp => {
                    const opt = el('option', {value: sp.id}, [sp.codigo + ' - ' + sp.nombre]);
                    if (fila.subproceso_id === sp.id) opt.selected = true;
                    selSubproceso.appendChild(opt);
                });
                // Opcion centinela: el proceso tiene procedimientos directos
                // ademas de subprocesos — sin esta entrada serian inalcanzables.
                if (procedimientosDirectos.length > 0) {
                    const opt = el('option', {value: SIN_SUBPROCESO}, ['— Sin subproceso (procedimiento directo del proceso)']);
                    if (esDirecto) opt.selected = true;
                    selSubproceso.appendChild(opt);
                }
                selSubproceso.addEventListener('change', () => {
                    console.log(`[MOP] === Subproceso cambiado en fila ${i}, valor: "${selSubproceso.value}"`);
                    filas[i].subproceso_id = selSubproceso.value;
                    filas[i].procedimientos = [];
                    console.log(`[MOP] Estado actualizado:`, JSON.parse(JSON.stringify(filas[i])));
                    sync();
                    render();
                    console.log(`[MOP] === Render completado`);
                });

                // Row: select + código
                const subRow = el('div', { style: 'display: grid; grid-template-columns: 1fr 120px; gap: 1rem;' });
                subRow.appendChild(selSubproceso);

                // Código de subproceso (display)
                const codSub = fila.subproceso_id ? fila.subproceso_id : '#N/A';
                subRow.appendChild(el('input', {
                    type: 'text',
                    disabled: true,
                    value: codSub,
                    class: 'iced-widget-input',
                    style: 'padding: 0.5rem; border: 1px solid #e5e7eb; border-radius: 0.375rem; background: #f3f4f6; text-align: center;'
                }));
                grpSub.appendChild(subRow);
                grid.appendChild(grpSub);
                card.appendChild(grid);

                // Sección de procedimientos:
                // - con subproceso: procedimientos del subproceso elegido
                // - sin subprocesos en el proceso: procedimientos directos del proceso
                // Fuente de procedimientos:
                // - 'SIN_SUBPROCESO' elegido o proceso sin subprocesos: directos
                // - subproceso elegido: los de ese subproceso
                // - proceso con subprocesos y directos sin elegir subproceso:
                //   mostrar los directos de inmediato (visibles sin mas clics)
                const fuenteProcedimientos = esDirecto
                    ? procedimientosDirectos
                    : (procesoTieneSubprocesos
                        ? (fila.subproceso_id
                            ? datosMOP.procedimientos[fila.subproceso_id]
                            : (procedimientosDirectos.length ? procedimientosDirectos : null))
                        : (tieneProceso ? (procedimientosDirectos.length ? procedimientosDirectos : null) : null));
                const mostrarProcedimientos = esDirecto
                    ? true
                    : (procesoTieneSubprocesos
                        ? (!!fila.subproceso_id || procedimientosDirectos.length > 0)
                        : tieneProceso);

                if (mostrarProcedimientos) {
                    if (fuenteProcedimientos && fuenteProcedimientos.length > 0) {
                    const procSection = el('div', {
                        style: 'margin-top: 1rem; padding-top: 1rem; border-top: 1px solid #e2e8f0;'
                    });
                    procSection.appendChild(el('label', { 
                        style: 'font-size: 0.85rem; font-weight: 500; display: block; margin-bottom: 0.5rem;'
                    }, ['Procedimientos']));

                    // Lista de procedimientos seleccionados
                    fila.procedimientos.forEach((proc, pi) => {
                        const procRow = el('div', {
                            style: 'display: grid; grid-template-columns: 1fr 120px 40px; gap: 0.5rem; margin-bottom: 0.5rem;'
                        });
                        
                        const selProc = el('select', {
                            class: 'iced-widget-input',
                            style: 'padding: 0.5rem; border: 1px solid #d1d5db; border-radius: 0.375rem;'
                        });
                        selProc.appendChild(el('option', {value: ''}, ['Seleccione...']));
                        fuenteProcedimientos.forEach(p => {
                            const opt = el('option', {value: p.id}, [p.codigo + ' - ' + p.nombre]);
                            if (proc === p.id) opt.selected = true;
                            selProc.appendChild(opt);
                        });
                        selProc.addEventListener('change', () => {
                            filas[i].procedimientos[pi] = selProc.value;
                            // Proceso con subprocesos pero se eligio un
                            // procedimiento directo: registrar la opcion
                            // centinela para guardar datos consistentes.
                            if (selProc.value && procesoTieneSubprocesos && !filas[i].subproceso_id) {
                                filas[i].subproceso_id = SIN_SUBPROCESO;
                                sync();
                                render();
                                return;
                            }
                            sync();
                        });
                        procRow.appendChild(selProc);
                        
                        // Código procedimiento
                        procRow.appendChild(el('input', {
                            type: 'text',
                            disabled: true,
                            value: proc || '#N/A',
                            class: 'iced-widget-input',
                            style: 'padding: 0.5rem; border: 1px solid #e5e7eb; border-radius: 0.375rem; background: #f3f4f6; text-align: center;'
                        }));
                        
                        // Botón eliminar procedimiento
                        const btnDelProc = el('button', {
                            type: 'button',
                            style: 'background: #fee2e2; color: #dc2626; border: none; border-radius: 0.25rem; cursor: pointer;'
                        }, ['×']);
                        btnDelProc.addEventListener('click', () => {
                            filas[i].procedimientos.splice(pi, 1);
                            sync();
                            render();
                        });
                        procRow.appendChild(btnDelProc);
                        
                        procSection.appendChild(procRow);
                    });

                    // Botón agregar procedimiento
                    const btnAddProc = el('button', {
                        type: 'button',
                        style: 'background: #e0f2fe; color: #0284c7; border: none; padding: 0.35rem 0.75rem; border-radius: 0.25rem; font-size: 0.8rem; cursor: pointer; margin-top: 0.5rem;'
                    }, ['+ Agregar procedimiento']);
                    btnAddProc.addEventListener('click', () => {
                        filas[i].procedimientos.push('');
                        sync();
                        render();
                    });
                    procSection.appendChild(btnAddProc);

                    card.appendChild(procSection);
                    } else {
                        // Nivel seleccionado pero sin procedimientos registrados
                        const noProcMsg = el('div', {
                            style: 'margin-top: 1rem; padding: 0.75rem; background: #f1f5f9; border-radius: 0.375rem; font-size: 0.85rem; color: #64748b;'
                        }, [procesoTieneSubprocesos
                            ? 'No hay procedimientos disponibles para este subproceso.'
                            : 'No hay procedimientos disponibles para este proceso.']);
                        card.appendChild(noProcMsg);
                    }
                }

                container.appendChild(card);
            });

            // Botón agregar subproceso
            const btnAdd = el('button', {
                type: 'button',
                class: 'iced-widget-btn-add',
                style: 'margin-top: 0.5rem; padding: 0.75rem 1.5rem; font-size: 0.95rem;'
            }, ['+ Agregar registro']);
            btnAdd.addEventListener('click', () => {
                filas.push(newRow());
                sync();
                render();
            });
            container.appendChild(btnAdd);

            // Mensaje de validación si es necesario
            if (filas.length < minFilas) {
                const alert = el('div', {
                    style: 'margin-top: 1rem; padding: 0.75rem; background: #fef3c7; color: #92400e; border-radius: 0.375rem; font-size: 0.85rem;'
                }, [
                    '⚠️ Debe registrar al menos ' + minFilas + ' registro' + (minFilas > 1 ? 's' : '') + '.'
                ]);
                container.appendChild(alert);
            }
        }

        sync();
        render();
    }

    // ================================================================
    // Auto-init
    // ================================================================

    function initWidgets() {
        document.querySelectorAll('[data-iced-widget]').forEach(container => {
            // Siempre reinicializar widgets en contenedores recién visibles
            container.dataset.icedInit = '1';

            const tipo = container.dataset.icedWidget;
            const target = container.dataset.target;
            let config = {};
            try {
                config = JSON.parse(container.dataset.config || '{}');
            } catch (e) {
                console.error('ICED widget config inválido:', e);
                return;
            }

            // Un widget que falle no debe impedir inicializar los demás
            try {
                switch (tipo) {
                    case 'checkbox-tabla':
                        renderCheckboxTabla(container, config, target);
                        break;
                    case 'tabla-simple':
                    case 'tabla-compleja':
                        renderTablaSimple(container, config, target);
                        break;
                    case 'desplegables-multiples':
                        renderDesplegablesMultiples(container, config, target);
                        break;
                    case 'matriz-satisfaccion':
                        renderMatrizSatisfaccion(container, config, target);
                        break;
                    case 'opciones-con-detalle':
                        renderOpcionesDetalle(container, config, target);
                        break;
                    case 'rrhh-tabla':
                        renderRRHHTabla(container, config, target);
                        break;
                    case 'personas-contacto-inline':
                        renderPersonasContactoInline(container, config, target);
                        break;
                    case 'estructura-mop':
                        renderEstructuraMOP(container, config, target);
                        break;
                    default:
                        console.warn('ICED widget desconocido:', tipo);
                }
            } catch (e) {
                console.error('ICED widget falló al renderizar:', tipo, target, e);
            }
        });
    }

    // Función para agregar listeners de sincronización a campos JSON
    function addSyncListeners() {
        document.querySelectorAll('input[type="hidden"].iced-json-field').forEach(function(field) {
            if (field.dataset.syncListener === '1') return; // Ya tiene listener
            field.dataset.syncListener = '1';
            field.addEventListener('sync', function() {
                // Forzar que el widget se renderice nuevamente para sincronizar
                const container = document.querySelector('[data-target="' + field.name + '"], [data-target$="-' + field.name + '"], [data-target*="' + field.name + '"]');
                if (container) {
                    // Disparar evento de cambio para forzar sincronización
                    field.dispatchEvent(new Event('change', { bubbles: true }));
                }
            });
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function() {
            initWidgets();
            addSyncListeners();
            preventEnterSubmit();
            preventNumberScroll();
        });
    } else {
        initWidgets();
        addSyncListeners();
        preventEnterSubmit();
        preventNumberScroll();
    }

    // Expose for manual reinit
    window.ICEDWidgets = { init: initWidgets };

    // Listen for custom event to init widgets on conditional fields
    window.addEventListener('initWidgets', function(e) {
        console.log('[ICEDWidgets] Evento initWidgets recibido, re-inicializando...');
        // Small delay to ensure DOM is updated
        setTimeout(function() {
            initWidgets();
            addSyncListeners();
        }, 50);
    });
})();
