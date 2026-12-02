"""Don Datico Presentador — anfitrión de voz del congreso estadístico.

Un avatar 3D que escucha por STT (navegador) y responde con los motores
del SIIED: el chat narrativo con herramientas (``ChatService``) para
consultas y ``laboratorio_generar`` para tableros. Narra el bloque
principal por TTS mientras el panel muestra los bloques estructurados.

Contrato del endpoint ``dondatico_voz_consultar``::

    POST {consulta: str, modo: 'auto'|'consulta'|'tablero'}
    → 200 {ok, modo, hablar, bloques: […]}

``hablar`` es el texto saneado para el TTS; ``bloques`` es la lista
ordenada de piezas visuales: texto | fuentes | notas | tiles | enlace |
error.
"""
import json
import logging
import os
import re

from django.conf import settings
from django.db.models import Q
from django.http import FileResponse, Http404, JsonResponse
from django.shortcuts import render
from django.urls import reverse
from django.views.decorators.http import require_http_methods

logger = logging.getLogger(__name__)

_MAX_CONSULTA = 3000
_HABLAR_MAX = 900          # tope de caracteres narrados (latencia TTS)
_HABLAR_MAX_TABLERO = 1600  # consulta: el análisis del tablero es la pieza
                            # principal — merece el doble de aire que una
                            # respuesta de chat


# ----------------------------------------------------------------------
# Utilidades
# ----------------------------------------------------------------------

def _body_json(request):
    try:
        return json.loads(request.body.decode('utf-8'))
    except (ValueError, UnicodeDecodeError):
        return None


def _delegar(request, view_func, payload):
    """Invoca una vista existente como si llegara su propio POST JSON.

    Devuelve (data_dict, status_code). Si la vista redirige (permisos) o
    responde algo no-JSON, devuelve ({'error': …}, status)."""
    request._body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    resp = view_func(request)
    status = getattr(resp, 'status_code', 200)
    try:
        data = json.loads(resp.content)
    except Exception:
        data = {'error': f'El motor respondió de forma inesperada '
                         f'(HTTP {status}).'}
    return data, status


_UN1 = ('cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis',
        'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece',
        'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho',
        'diecinueve', 'veinte')
_VEINTI = ('veinte', 'veintiuno', 'veintidós', 'veintitrés',
           'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete',
           'veintiocho', 'veintinueve')
_DEC = ('', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta',
        'setenta', 'ochenta', 'noventa')
_CEN = ('', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos',
        'quinientos', 'seiscientos', 'setecientos', 'ochocientos',
        'novecientos')
_NUM_TOK = re.compile(
    r'\d{1,3}(?:[.,]\d{3})+(?![\d.,])'     # miles: 143.930 / 143,930
    r'|\d+[.,]\d+'                          # decimales: 5,2 / 5.2
    r'|\d+')                                 # enteros sueltos


def _a_voz(n):
    """Entero 0..999.999.999 → palabras en español (para el TTS)."""
    if n <= 20:
        return _UN1[n]
    if n < 30:
        return _VEINTI[n - 20]
    if n < 100:
        q, r = divmod(n, 10)
        return _DEC[q] + (' y ' + _UN1[r] if r else '')
    if n < 1000:
        if n == 100:
            return 'cien'
        q, r = divmod(n, 100)
        return _CEN[q] + (' ' + _a_voz(r) if r else '')
    if n < 10 ** 6:
        q, r = divmod(n, 1000)
        s = 'mil' if q == 1 else _a_voz(q) + ' mil'
        return s + (' ' + _a_voz(r) if r else '')
    if n < 10 ** 9:
        q, r = divmod(n, 10 ** 6)
        s = 'un millón' if q == 1 else _a_voz(q) + ' millones'
        return s + (' ' + _a_voz(r) if r else '')
    q, r = divmod(n, 10 ** 9)
    s = 'mil millones' if q == 1 else _a_voz(q) + ' mil millones'
    return s + (' ' + _a_voz(r) if r else '')


def _numeros_a_voz(texto):
    """Dígitos → palabras para el TTS (malo con números largos).

    '143.930 estudiantes' → 'ciento cuarenta y tres mil novecientos
    treinta estudiantes'; '5,2%' → 'cinco coma dos por ciento'.
    """
    def _tok(m):
        s = m.group(0)
        if re.fullmatch(r'\d{1,3}([.,]\d{3})+', s):
            return _a_voz(int(re.sub(r'[.,]', '', s)))
        dm = re.fullmatch(r'(\d+)[.,](\d+)', s)
        if dm:
            frac = dm.group(2)
            dec = (_a_voz(int(frac)) if len(frac) <= 3
                   else ' '.join(_UN1[int(c)] for c in frac))
            return _a_voz(int(dm.group(1))) + ' coma ' + dec
        return _a_voz(int(s))

    return _NUM_TOK.sub(_tok, texto).replace('%', ' por ciento')


_RX_MD_LINK = re.compile(r'\[([^\]]+)\]\([^)]+\)')
_RX_URL_PELADA = re.compile(r'https?://\S+|www\.\S+')


import re as _re_seg

_RX_MARCA_VIZ = _re_seg.compile(r'[\[\{⟦【]\s*(\d{1,2})\s*[\]\}⟧】]')
_RX_MARCA_VIZ_ESTRICTA = _re_seg.compile(r'⟦\s*(\d{1,2})\s*⟧')


def _segmentar_narracion(texto, vizs):
    """Parte la narración en segmentos mapeados a paneles del escenario.

    El LLM marca con ⟦N⟧ la oración donde empieza a hablar de la
    N-ésima visualización que adjuntó (1-based). Esas marcas no se
    narran ni se pintan: solo delimitan qué tramo de voz corresponde
    a qué panel, para que la cámara visite los tableros EN el orden
    y EN el momento en que la voz los describe — el desfase histórico
    era que la cámara recorría en orden de montaje con tiempos fijos.

    Fallback determinista: si el LLM no puso marcas (o las mangló),
    se busca la primera mención del título/indicador de cada viz en
    las oraciones del texto. Si ni así hay mapeo y hay vizs, se
    reparten parejo entre los segmentos — el peor caso degrada al
    comportamiento anterior en vez de romperse.

    Devuelve [{'texto': str, 'panel': int|None}] — panel es el índice
    0-based de la viz en la lista vizs.
    """
    if not texto:
        return []
    import re as re
    # Normalizar variantes de marca a la estricta y partir por oraciones
    partes = []
    # split conservando las marcas al inicio de cada fragmento
    tokens = _RX_MARCA_VIZ.split(texto)
    # tokens = [pre, '1', seg1, '2', seg2, ...] cuando hay marcas
    hay_marcas = len(tokens) > 1
    segmentos = []  # (panel|None, texto)
    if hay_marcas:
        pre = tokens[0].strip()
        if pre:
            segmentos.append([None, pre])
        i = 1
        while i + 1 <= len(tokens) - 1:
            try:
                n = int(tokens[i])
            except (TypeError, ValueError):
                n = 0
            seg_txt = (tokens[i + 1] or '').strip()
            if seg_txt:
                segmentos.append([n - 1 if n >= 1 else None, seg_txt])
            i += 2
    else:
        # Sin marcas: una sola pieza — el mapeo se intenta por oración
        segmentos = [[None, texto.strip()]]

    # Si un solo segmento gigante sin marcas (o con marcas solo al
    # inicio), conviene repartir por oraciones para granularidad de
    # la cámara — pero solo cuando hay vizs que repartir.
    if vizs and (not hay_marcas or len(segmentos) <= 1):
        oraciones = [o.strip() for o in
                     re.split(r'(?<=[.!?…])\s+', segmentos[0][1]) if o.strip()]
        if len(oraciones) > 1:
            segmentos = [[None, o] for o in oraciones]

    # Fallback por mención de título/indicador: primera oración que
    # mencione cada viz (solo si esa viz no quedó mapeada por marca)
    if vizs:
        paneles_marcados = {s[0] for s in segmentos if s[0] is not None}
        mapeo_mencion = {}
        for vi, v in enumerate(vizs):
            if vi in paneles_marcados:
                continue
            titulo = (v.get('titulo') or v.get('indicador') or '').lower()
            palabras = [w for w in re.findall(r'[a-záéíóúñ]{4,}', titulo)
                        if w not in ('para', 'sobre', 'entre', 'gráfico',
                                     'grafico', 'desde', 'hasta')]
            if not palabras:
                continue
            for si, (_, stxt) in enumerate(segmentos):
                sl = stxt.lower()
                # mención fuerte: la mayoría de palabras del título.
                # Insensible a plural: 'comunas' hace match con 'comuna'
                # — sin esto el fallback perdía menciones literales y el
                # panel caía en el reparto parejo sobre el intro genérico.
                def _hit(w):
                    if w in sl:
                        return True
                    stem = re.sub(r'(es|s)$', '', w)
                    return len(stem) >= 4 and re.search(
                        r'\b' + re.escape(stem), sl) is not None
                hits = sum(1 for w in palabras if _hit(w))
                if palabras and hits >= max(1, len(palabras) * 0.6):
                    if si not in mapeo_mencion.values():
                        mapeo_mencion[vi] = si
                    break
        for vi, si in mapeo_mencion.items():
            if segmentos[si][0] is None:
                segmentos[si][0] = vi

        # Reparto parejo de último recurso: vizs sin mención alguna
        mapeados = {s[0] for s in segmentos if s[0] is not None}
        huerfanas = [vi for vi in range(len(vizs)) if vi not in mapeados]
        if huerfanas and segmentos:
            libres = [i for i, s in enumerate(segmentos) if s[0] is None]
            # El primer tramo suele ser el intro de cortesía ('mirá ve,
            # acá traje...'): si sobran tramos libres, no desperdiciar
            # un panel en él — la cámara apertura es del ave, no de un
            # tablero que la voz todavía no presenta.
            if len(libres) > len(huerfanas) and libres and libres[0] == 0:
                libres = libres[1:]
            for vi, si in zip(huerfanas, libres):
                segmentos[si][0] = vi

    return [{'texto': stxt, 'panel': panel}
            for panel, stxt in segmentos if stxt]


def _recortar_hablar(texto, limite=_HABLAR_MAX, convertir_numeros=True):
    """Dígitos → palabras y recorta a límite de oración para el TTS.

    Los enlaces no se narran: [texto](url) queda como 'texto' y las
    URLs peladas se eliminan — el pico no debe leer direcciones.

    convertir_numeros=False preserva los dígitos: la segmentación
    voz→panel los necesita — si '⟦1⟧' se vuelve '⟦uno⟧' la marca
    deja de reconocerse y el recorrido de cámara pierde el orden
    narrado (la conversión se aplica después, por segmento)."""
    texto = ' '.join(str(texto or '').split())
    texto = _RX_MD_LINK.sub(r'\1', texto)
    texto = _RX_URL_PELADA.sub('', texto)
    texto = re.sub(r'\s{2,}', ' ', texto)
    texto = re.sub(r'\s+([.,;:!?])', r'\1', texto).strip()
    if convertir_numeros:
        texto = _numeros_a_voz(texto)
    if len(texto) <= limite:
        return texto
    corte = max(texto.rfind('.', 0, limite),
                texto.rfind('!', 0, limite),
                texto.rfind('?', 0, limite))
    return texto[:corte + 1] if corte > limite // 2 else texto[:limite]


_CONSULTA_META = ('hola', 'buenas', 'buenos dias', 'buenos días',
                  'buenas tardes', 'buenas noches', 'quien eres',
                  'quién eres', 'que eres', 'qué eres', 'como estas',
                  'cómo estás', 'gracias', 'chiste', 'adios', 'adiós',
                  'que puedes', 'qué puedes', 'ayuda')


def _quiere_tablero_nuevo(consulta):
    """'nuevo tablero' / 'desde cero' → descarta la spec previa y
    genera un tablero nuevo en vez de ajustar el que ya estaba."""
    q = _normtxt(consulta)
    return any(p in q for p in (
        'nuevo tablero', 'otro tablero', 'tablero nuevo',
        'desde cero', 'empezar de nuevo', 'empeza de nuevo',
        'empezar de cero', 'borra el tablero', 'elimina el tablero',
        'descarta el tablero'))


def _quiere_repetir(consulta):
    """'muéstramelo otra vez' / 'de nuevo' / 'esos cuadros' → repetir
    lo último mostrado, NO volver a buscar. Si el usuario pide un
    tablero nuevo explícito, no aplica (eso es otra intención)."""
    if _quiere_tablero_nuevo(consulta):
        return False
    q = _normtxt(consulta)
    return any(p in q for p in (
        'otra vez', 'de nuevo', 'repite', 'repeti', 'repetir',
        'vuelve a mostrar', 'vuelva a mostrar', 'muestra de nuevo',
        'muestrame de nuevo', 'muestramelo', 'lo mismo', 'el mismo',
        'la misma', 'ese cuadro', 'esos cuadros', 'esa grafica',
        'esas graficas', 'ese tablero', 'el anterior',
        'los anteriores', 'como antes'))


def _guardar_ultimo(request, resp):
    """Guarda la última respuesta con bloques visuales para repetirla
    literal después ('muéstralo otra vez') sin volver a consultar."""
    if resp.get('ok') and resp.get('bloques'):
        request.session['dvoz_ultimo'] = resp
        request.session.modified = True


def _detectar_modo(consulta):
    """Auto prefiere construir tableros: solo lo claramente
    conversacional/meta (saludos, ayuda, quién eres) va al chat."""
    t = consulta.lower().strip()
    if len(t.split()) <= 5 and any(k in t for k in _CONSULTA_META):
        return 'consulta'
    return 'tablero'


def _bloque_error(msg):
    return [{'tipo': 'error', 'contenido': msg}]


# ----------------------------------------------------------------------
# Motores → bloques visuales
# ----------------------------------------------------------------------

def _extraer_enlaces(payload, prof=0):
    """Recoge enlaces (rutas del SIIED) dentro de los tool_results del
    chat, para ofrecerlos como bloques 'enlace' clicables."""
    out = []
    if prof > 4:
        return out
    if isinstance(payload, dict):
        for k, v in payload.items():
            kl = str(k).lower()
            if ('url' in kl or 'enlace' in kl or 'link' in kl) and \
                    isinstance(v, str) and (v.startswith('/') or
                                            v.startswith('http')):
                out.append({'titulo': str(k).replace('_', ' '),
                            'url': v})
            elif isinstance(v, (dict, list)):
                out.extend(_extraer_enlaces(v, prof + 1))
    elif isinstance(payload, list):
        for item in payload:
            out.extend(_extraer_enlaces(item, prof + 1))
    return out


def _ids_indicadores_payload(payload, prof=0):
    """Extrae ids de indicadores de los tool_results: entradas con
    'indicador_id' o dicts de indicador (id + similitud/unidad/tema).
    Sirve para el fallback de adjunte cuando el LLM redacta como si
    hubiera mostrado el gráfico pero no invocó la tool."""
    ids = []
    if prof > 5:
        return ids
    if isinstance(payload, dict):
        if isinstance(payload.get('id'), int) and any(
                k in payload for k in ('similitud', 'unidad_medida',
                                       'tema', 'dominio')):
            ids.append(payload['id'])
        for k, v in payload.items():
            kl = str(k).lower()
            if 'indicador' in kl and isinstance(v, int):
                ids.append(v)
            elif isinstance(v, (dict, list)):
                ids.extend(_ids_indicadores_payload(v, prof + 1))
    elif isinstance(payload, list):
        for it in payload:
            ids.extend(_ids_indicadores_payload(it, prof + 1))
    return ids


_RX_INTENT_VIZ = re.compile(
    r'gr[aá]fic|mapa|visualiz|mu[ée]str|trae|ense[ñn]|\bver\b|\bveo\b', re.I)


_STOPWORDS_VIZ = frozenset(
    'el la los las un una unos unas de del por para con en y o a al '
    'me te se lo le les que cual cuales como cuantos cuantas hay '
    'traeme trae muestra muestrame ensena ensename ver veo grafico '
    'grafica graficos mapa mapas visualizacion visualiza quiero dame '
    'puedes podrias favor sobre del entre'.split())

# Sinónimos estadísticos frecuentes: lo que dice la gente → lo que
# dice la ficha del indicador.
_SINONIMOS_VIZ = {
    'genero': 'sexo', 'género': 'sexo', 'empleo': 'desempleo',
    'colegios': 'educación', 'colegio': 'educación',
}


def _acc_rx(palabra):
    """Regex insensible a tildes: poblacion → poblaci[oó]n."""
    m = {'a': '[aá]', 'e': '[eé]', 'i': '[ií]', 'o': '[oó]', 'u': '[uú]'}
    return ''.join(m.get(c, c) for c in palabra.lower())


def _palabras_contenido(consulta):
    return [w for w in re.findall(r'[a-záéíóúñü]{3,}', consulta.lower())
            if w not in _STOPWORDS_VIZ]


def _buscar_indicadores_viz(consulta, top=3):
    """Búsqueda híbrida de indicadores para el adjunte visual.

    1) Semántica (embeddings) con la consulta limpia de palabras de
       intención — 'traeme el grafico de' contamina el embedding.
    2) Si queda vacía (el vocabulario del usuario no siempre coincide
       con el de las fichas: 'genero' vs 'sexo'), icontains insensible
       a tildes sobre el nombre con la palabra de contenido más larga,
       refinando con el resto de palabras y sus sinónimos.
    """
    from .models import Indicador
    ids = []
    palabras = _palabras_contenido(consulta)
    limpia = ' '.join(palabras) or consulta
    try:
        from .search import SemanticSearch
        res = SemanticSearch().buscar_similar(
            consulta=limpia, tipo_doc='indicador', top_k=top, umbral=0.35)
        ids = [r['referencia_id'] for r in (res or [])
               if r.get('referencia_id')]
    except Exception as e:
        logger.warning('[DVoz] búsqueda semántica viz: %s', e)
    if ids:
        return ids
    if not palabras:
        return []
    # La más larga suele ser el sustantivo tema ('poblacion')
    clave = max(palabras, key=len)
    qs = Indicador.objects.filter(
        activo=True, datos__isnull=False,
        nombre__iregex=_acc_rx(clave)).distinct()
    for w in palabras:
        if w == clave:
            continue
        sin = _SINONIMOS_VIZ.get(w)
        if sin:
            qs = qs.filter(nombre__iregex=f'{_acc_rx(w)}|{_acc_rx(sin)}')
        else:
            fil = qs.filter(nombre__iregex=_acc_rx(w))
            if fil.exists():        # refina solo si no vacía el corte
                qs = fil
    ids = list(qs.values_list('id', flat=True)[:top])
    if not ids:
        # Sin cruce fino: la palabra clave sola al menos ubica el tema
        qs = Indicador.objects.filter(
            activo=True, datos__isnull=False,
            nombre__iregex=_acc_rx(clave)).distinct()
        ids = list(qs.values_list('id', flat=True)[:top])
    return ids


def _enlaces_indicador(ind):
    """URLs públicas del indicador — mismo contrato que usa la tool
    mostrar_visualizacion, para que el click del panel lleve a la
    ficha del subtema también cuando la viz la adjunta el fallback."""
    from django.urls import reverse
    enlaces = {}
    try:
        sub = ind.subtema
        if sub and sub.tema and sub.tema.dominio:
            d, t = sub.tema.dominio, sub.tema
            enlaces['subtema'] = {
                'url': reverse('indicadores:subtema_detalle',
                               args=[d.slug, t.slug, sub.slug]),
                'label': f'Ficha del indicador: {sub.nombre}',
            }
    except Exception:
        pass
    return enlaces


def _vizs_fallback(indicador_ids, consulta, max_n=2):
    """Adjunta las visualizaciones que el LLM debió pedir con la tool:
    mismo contrato de descriptor que _handle_mostrar_visualizacion
    (grafico/mapas según la intención de la consulta)."""
    from .models import Indicador, Grafico
    tipo = 'mapa' if 'mapa' in _normtxt(consulta) else 'grafico'
    out = []
    vistos = set()
    for iid in indicador_ids:
        if len(out) >= max_n or iid in vistos:
            continue
        vistos.add(iid)
        ind = Indicador.objects.filter(id=iid, activo=True).first()
        if not ind:
            continue
        enlaces = _enlaces_indicador(ind)
        if tipo == 'mapa':
            out.append({'tipo': 'mapa', 'indicador_id': ind.id,
                        'titulo': f'Distribución geográfica — {ind.nombre}',
                        'indicador': ind.nombre, 'enlaces': enlaces})
        else:
            graficos = list(Grafico.objects.filter(
                indicador=ind, activo=True).order_by('id')[:2])
            for g in graficos:
                out.append({'tipo': 'grafico', 'grafico_id': g.id,
                            'indicador_id': ind.id,
                            'titulo': g.titulo or g.nombre,
                            'indicador': ind.nombre, 'enlaces': enlaces})
    return out[:max_n]


_RX_MD_TABLA = re.compile(
    r'(?m)^[ \t]*\|.+\|[ \t]*\r?\n[ \t]*\|[ :\-|]+\|[ \t]*\r?\n'
    r'(?:[ \t]*\|.+\|[ \t]*\r?\n?)+')


def _celda_num(s):
    """'1.234,5' / '45%' / '2023' → float; None si no es número."""
    t = str(s).strip().replace('%', '').replace('$', '').strip()
    if not t or not re.search(r'\d', t):
        return None
    try:
        if re.fullmatch(r'-?\d{1,3}([.,]\d{3})+([.,]\d+)?', t):
            # formato miles latino: 1.234.567 o 1.234,5
            if ',' in t and '.' in t:
                t = t.replace('.', '').replace(',', '.')
            elif '.' in t and t.count('.') == 1 and len(t.split('.')[1]) != 3:
                pass                      # decimal con punto
            else:
                t = t.replace('.', '').replace(',', '.')
        elif ',' in t:
            t = t.replace('.', '').replace(',', '.')
        return float(t)
    except (ValueError, TypeError):
        return None


def _extraer_tablas_md(texto):
    """Saca las tablas markdown del texto del chat.

    Devuelve (texto_sin_tablas, tablas) donde cada tabla es
    {headers: [...], filas: [[celda, ...], ...]} lista para montar
    como tile de tablero. Narrar pipes por TTS es horrible — la tabla
    se ve en el escenario, no se lee."""
    tablas = []

    def _parse(m):
        lineas = [ln.strip() for ln in m.group(0).strip().splitlines()
                  if ln.strip()]
        if len(lineas) < 2:
            return '\n'
        def celdas(ln):
            return [c.strip() for c in ln.strip().strip('|').split('|')]
        headers = celdas(lineas[0])
        filas = []
        for ln in lineas[2:]:
            c = celdas(ln)
            if len(c) < len(headers):
                c += [''] * (len(headers) - len(c))
            filas.append(c[:len(headers)])
        if filas:
            tablas.append({'headers': headers, 'filas': filas})
        return '\n'

    limpio = _RX_MD_TABLA.sub(_parse, texto or '')
    limpio = re.sub(r'\n{3,}', '\n\n', limpio).strip()
    return limpio, tablas


def _consultar_chat(request, consulta, modo_ui='consulta'):
    """Motor narrativo del chat (ChatService + tools del SIIED).

    Drena ``generate_response_stream`` (mismo contrato que chat_stream) y
    devuelve ((texto, enlaces, vizs, tablas), error). Guarda el historial
    en sesión para el multi-turno por voz. En modo conversación el hilo
    es largo (20 turnos) y las visualizaciones/tablas viajan en el
    payload para montarse como tablero en el escenario."""
    from .views_chat import ChatService
    import re as _re
    _rx_status = _re.compile(
        r'^[🔍📊⚙️⏳🔎🛠️✅❌📈ℹ️🌐]\s*'
        r'(Consultando|Buscando|Procesando|Analizando|Generando|'
        r'Cargando|Creando|Obteniendo)')
    if not request.session.session_key:
        request.session.create()
    conv = modo_ui == 'conversacion'
    key_hist = 'dvoz_hilo' if conv else 'dvoz_conversacion'
    historial = request.session.get(key_hist, [])
    texto, enlaces, hist_nuevo = '', [], None
    vizs = []
    payloads = []
    try:
        service = ChatService(request=request)
        relevant_data = {}
        try:
            relevant_data = service.search_relevant_data(consulta)
        except Exception as e:
            logger.warning('[DVoz] búsqueda: %s', e)
        for chunk in service.generate_response_stream(
                consulta, relevant_data=relevant_data,
                conversation_history=historial):
            if not isinstance(chunk, dict):
                continue
            if chunk.get('type') == 'status':
                continue                      # mensajes de progreso
            contenido = chunk.get('content') or ''
            if contenido and not _rx_status.match(contenido.strip()):
                texto += contenido
            if chunk.get('tool_results'):
                enlaces.extend(_extraer_enlaces(chunk['tool_results']))
                payloads.append(chunk['tool_results'])
            if chunk.get('is_complete') and chunk.get('updated_history'):
                hist_nuevo = chunk['updated_history']
        # Gráficos/mapas adjuntados por la tool mostrar_visualizacion
        vizs = list(getattr(service, '_pending_visualizaciones', []) or [])
        # Fallback: el LLM a veces redacta "acá te adjunto el gráfico"
        # sin invocar la tool — o no invoca ninguna tool. Si la
        # consulta pedía visualización, adjuntamos nosotros la viz:
        # primero los ids de lo que las tools sí consultaron; si no
        # hubo tools, búsqueda semántica directa (determinista, no
        # depende del humor del LLM).
        if conv and not vizs and _RX_INTENT_VIZ.search(consulta):
            ids = []
            for p in payloads:
                ids.extend(_ids_indicadores_payload(p))
            if not ids:
                try:
                    ids = _buscar_indicadores_viz(consulta)
                except Exception as e:
                    logger.warning('[DVoz] viz fallback búsqueda: %s', e)
            vistos, unicos = set(), []
            for x in ids:
                if x not in vistos:
                    vistos.add(x); unicos.append(x)
            if unicos:
                vizs = _vizs_fallback(unicos, consulta)
                if vizs:
                    logger.info('[DVoz] viz fallback: %s adjunta(s) '
                                'sin tool call del LLM', len(vizs))
    except Exception as e:
        logger.warning('[DVoz] chat: %s', e, exc_info=True)
        return None, 'No pude responder ahora. Inténtalo de nuevo.'
    # Limpieza final: quita restos de mensajes de progreso y markdown
    texto = _re.sub(
        r'[🔍📊⚙️⏳🔎🛠️✅❌📈ℹ️🌐]\s*'
        r'(?:Consultando|Buscando|Procesando|Analizando|Generando|'
        r'Cargando|Creando|Obteniendo)[^\n]*?(?:\.{3}|…)', '', texto)
    # El aviso legal ("Limitaciones de la información") es para el
    # chat escrito — el presentador no lo dibuja ni lo narra.
    try:
        from .views_chat import _DISCLAIMER_IA
        texto = texto.replace(_DISCLAIMER_IA, '')
    except Exception:
        pass
    idx = texto.find('Limitaciones de la información')
    if idx > 0:
        texto = texto[:idx].rstrip(' \n-*_⚠')
    texto = texto.replace('**', '').replace('__', '').strip()
    # Las tablas markdown se sacan del texto: van al escenario como
    # tiles y no se narran (leer pipes por TTS es horrible).
    texto, tablas = _extraer_tablas_md(texto)
    if hist_nuevo is None:
        historial = historial + [
            {'role': 'user', 'content': consulta[:1000]},
            {'role': 'assistant', 'content': texto[:2000]}]
        hist_nuevo = historial
    # Conversación: hilo largo multi-turno; consulta: memoria corta.
    request.session[key_hist] = hist_nuevo[-20:] if conv else hist_nuevo[-8:]
    request.session.modified = True
    if not texto and not tablas and not vizs:
        return None, 'No encontré respuesta para eso.'
    return (texto, enlaces, vizs, tablas), None


def _normalizar_tablero(data):
    """laboratorio_generar → tiles Plotly + advertencias."""
    if not data.get('ok'):
        return None, (data.get('error')
                      or 'No pude armar un tablero con esa petición.')
    bloques = [{
        'tipo': 'tiles',
        'tablero': data.get('tablero') or {},
        'tiles': data.get('tiles') or [],
    }]
    if data.get('advertencias'):
        bloques.append({'tipo': 'advertencias',
                        'items': data['advertencias']})
    tablero = data.get('tablero') or {}
    hablar = tablero.get('analisis') or data.get('explicacion')
    if hablar:
        # El análisis del LLM a veces trae tablas markdown dentro de la
        # prosa: leer pipes por TTS es horrible y renderizarlas crudas
        # se ve roto. Se extraen de la narración y entran al escenario
        # como tiles tabla — el mismo trato que en modo conversación.
        hablar, tablas_md = _extraer_tablas_md(hablar)
        if tablas_md:
            tiles_extra = []
            for i, t in enumerate(tablas_md):
                tiles_extra.append({
                    'titulo': ' · '.join(str(h) for h in t['headers'])[:44]
                              or ('Tabla ' + str(i + 1)),
                    'plotly': {'tabla': {
                        'headers': t['headers'],
                        'filas': [[(_celda_num(c) if _celda_num(c) is not None
                                    else c) for c in fila]
                                  for fila in t['filas']],
                    }}})
            if tiles_extra:
                bloques[0]['tiles'] = (bloques[0]['tiles']
                                       or []) + tiles_extra
    if not hablar:
        titulos = [t.get('titulo') for t in (data.get('tiles') or [])
                   if isinstance(t, dict) and t.get('titulo')][:6]
        if titulos:
            hablar = ('Aquí tienes el tablero con ' + str(len(titulos))
                      + ' visualizaciones: ' + ', '.join(titulos) + '.')
        else:
            hablar = ('Aquí tienes el tablero que armé con los datos '
                      'del SIIED.')
    return bloques, _recortar_hablar(hablar, limite=_HABLAR_MAX_TABLERO)


# ----------------------------------------------------------------------
# Vistas
# ----------------------------------------------------------------------

# ----------------------------------------------------------------------
# Respuestas institucionales (pre-programadas)
# ----------------------------------------------------------------------
# Preguntas generales que no consultan datos: guion fijo + los diagramas
# del ciclo de vida del dato que ya existen en templates/taller/svg.

_DIAGRAMAS_SIIED = {
    'fuentes': 'f1_datalake_1_fuentes_calidad.svg',
    'bodega': 'f1_datalake_2_lake_bodega.svg',
    'consumo': 'f1_datalake_3_salida_consumo.svg',
}

_GUION_SIIED = (
    'Oiga, el SIIED es la plataforma estadística del Distrito: integra '
    'los datos con un fuerte componente tecnológico y está pensada pa '
    'lo que la gente necesita saber. Mirá cómo viaja el dato. Primero: '
    'inventariamos y sincronizamos con el archivo distrital las '
    'operaciones estadísticas — procesos formalizados ante el DANE '
    'que levantan información por censos o registros administrativos. '
    'De ahí salen los conjuntos de datos, formales o no, que guardamos '
    'documentados en la bodega. Y de cada conjunto sacamos indicadores '
    'con series y desagregaciones: se grafican, se descargan y se '
    'mapean cuando tienen geografía. Para consultarlos tenés la API, '
    'el servidor MCP, skills de IA, mi chat y mis tableros, este '
    'presentador, SIIED BI, el comparador y el explorador de datos; y '
    'de yapa el FICED, el Taller de Gestión de Datos, los formularios '
    'dinámicos y la gamificación del Libro 3D.'
)


from .models import OperacionEstadistica


def _normtxt(t):
    import unicodedata
    return ''.join(c for c in unicodedata.normalize(
        'NFKD', (t or '').lower()) if not unicodedata.combining(c))


def _es_consulta_inventario(consulta):
    """'qué operaciones hay', 'lista las operaciones', 'cuántas
    tiene la secretaría de X' — consulta real al inventario, no
    pregunta de concepto (esa va al guion de las fases)."""
    q = _normtxt(consulta)
    if 'operacion' not in q:
        return False
    # preguntas de concepto → guion de las 8 fases
    if any(p in q for p in ('fases', 'que es', 'que son', 'significa',
                            'consiste', 'definicion')):
        return False
    return any(p in q for p in (
        'cuales', 'cuantas', 'lista', 'listame', 'inventario',
        ' hay', 'existen', ' tiene', 'registrad', 'muestra',
        'muestrame', 'que operaciones', 'todas'))


_STOP_ORG = {'de', 'del', 'la', 'el', 'los', 'las', 'y', 'en',
             'para', 'por', 'al', 'a', 'o', 'u',
             'secretaria', 'departamento', 'oficina', 'direccion',
             'alcaldia', 'municipal', 'distrital', 'distrito',
             'general', 'unidad', 'dependencia'}


def _organismo_mencionado(consulta):
    """Devuelve el organismo del inventario nombrado en la consulta.

    1) Match del nombre completo normalizado.
    2) Match parcial: la consulta trae las palabras distintivas del
       organismo (ej. 'salud' → 'Secretaría de Salud Pública'). Gana
       el organismo con más palabras distintivas presentes.
    """
    q = _normtxt(consulta)
    orgs = (OperacionEstadistica.objects
            .filter(activo=True)
            .exclude(organismo__isnull=True)
            .exclude(organismo__exact='')
            .values_list('organismo', flat=True)
            .distinct())
    for org in orgs:
        if org and _normtxt(org) in q:
            return org
    mejor, mejor_hits = None, 0
    for org in orgs:
        if not org:
            continue
        palabras = [w for w in _normtxt(org).split()
                    if len(w) >= 4 and w not in _STOP_ORG]
        if not palabras:
            continue
        hits = sum(1 for w in palabras
                   if re.search(rf'\b{re.escape(w)}\b', q))
        # Orgs cortos: cualquier palabra distintiva basta; orgs
        # largos: exige la mitad+ para no atraer falsos positivos.
        need = 1 if len(palabras) <= 2 else max(2, len(palabras) // 2 + 1)
        if hits >= need and hits > mejor_hits:
            mejor, mejor_hits = org, hits
    return mejor


_KW_TIPO_OOEE = [
    ('censo y encuest', 'censos y encuestas por muestreo'),
    ('censo', 'censo'),
    ('encuesta', 'encuest'),
    ('registro administrativo', 'registro administrativo'),
    ('registro', 'registro'),
    ('muestreo probabil', 'muestreo probabil'),
    ('muestreo', 'muestreo'),
    ('estadistica derivada', 'estadistica deriva'),
    ('derivada', 'derivada'),
    ('estudio', 'estudio'),
]
_KW_AREA_OOEE = [
    ('econom', 'económica'),
    ('sociodemograf', 'sociodemográfica'),
    ('ambient', 'ambiental'),
]
_KW_PERIOD_OOEE = [
    ('mensual', 'mensual'), ('trimestral', 'trimestral'),
    ('semestral', 'semestral'), ('anual', 'anual'),
    ('quinquenal', 'quinquenal'), ('permanente', 'permanente'),
    ('continua', 'continua'), ('continuo', 'continuo'),
    ('bienal', 'bienal'), ('diaria', 'diaria'),
]


def _kw_hit(q, mapa):
    """Primera keyword del mapa presente en la consulta → valor
    parcial para icontains. Coincidencia por prefijo para tolerar
    variantes ('censo'/'censos', 'muestreo'/'muestreo probabilistico')."""
    for kw, val in mapa:
        if kw in q:
            return val
    return None


def _resp_inventario(request, consulta):
    """Consulta real al inventario de OOEE: filtra por organismo si
    se nombró y devuelve una ficha por operación (las dibuja el
    presentador con la misma tarjeta de fases)."""
    q = _normtxt(consulta)
    qs = OperacionEstadistica.objects.filter(activo=True)
    org = _organismo_mencionado(consulta)
    aplicados = []
    if org:
        qs = qs.filter(
            Q(organismo__icontains=org) |
            Q(suborganismo__icontains=org) |
            Q(entidad_recopiladora__icontains=org) |
            Q(grupo_productor__icontains=org))
        aplicados.append(f'organismo ~ {org}')
    tipo_kw = _kw_hit(q, _KW_TIPO_OOEE)
    if tipo_kw:
        qs = qs.filter(tipo_operacion__icontains=tipo_kw)
        aplicados.append(f'tipo ~ {tipo_kw}')
    area_kw = _kw_hit(q, _KW_AREA_OOEE)
    if area_kw:
        qs = qs.filter(area_tem__icontains=area_kw)
        aplicados.append(f'área ~ {area_kw}')
    period_kw = _kw_hit(q, _KW_PERIOD_OOEE)
    if period_kw:
        qs = qs.filter(periodicidad__icontains=period_kw)
        aplicados.append(f'periodicidad ~ {period_kw}')
    total = qs.count()
    lista = list(qs.order_by('nombre')[:8])
    if not lista:
        hay = OperacionEstadistica.objects.filter(activo=True).count()
        hablar = ('Uy, no encontré operaciones estadísticas con ese '
                  f'filtro, ve. En total hay {hay} operaciones '
                  'activas en el inventario distrital.')
        bloques = [{'tipo': 'texto', 'contenido': hablar}]
        return {'ok': True, 'modo': 'siied',
                'hablar': hablar, 'bloques': bloques}
    tiles = []
    for i, oe in enumerate(lista):
        resumen = ' · '.join(x for x in (
            oe.tipo_operacion,
            oe.organismo or oe.entidad_recopiladora) if x)
        tiles.append({
            'titulo': (oe.nombre or 'Operación')[:44],
            'fase': {
                'numero': i + 1,
                'nombre': (oe.nombre or 'Operación')[:24],
                'badge': 'Operación estadística',
                'acento': '#0e7a5f',
                'caja': '#e6f4ef',
                'resumen': resumen[:170],
                'etiqueta': 'Ficha',
                'ejemplo': f"Periodicidad: {oe.periodicidad or 'N/D'} · "
                           f"Código: {oe.codigo or 's/c'}",
            },
            'url': reverse('indicadores:operacion_detalle',
                           kwargs={'pk': oe.id}),
        })
    sujeto = f' de {org}' if org else ''
    filtros_txt = (f' (filtros: {", ".join(aplicados)})'
                   if aplicados else '')
    nombres = ', '.join((oe.nombre or '')[:42] for oe in lista[:2])
    hablar = (
        f'Oiga, encontré {total} '
        f'{"operación" if total == 1 else "operaciones"} '
        f'estadística{"s" if total != 1 else ""}{sujeto}{filtros_txt} en el '
        f'inventario. Por ejemplo: {nombres}. '
        'Acá le muestro las fichas — cada cuadro verde es una '
        'operación real con su tipo, organismo, periodicidad y '
        'código. El inventario completo lo tiene en el enlace.')
    bloques = [
        {'tipo': 'diagramas', 'items': tiles},
        {'tipo': 'texto', 'contenido': hablar},
        {'tipo': 'enlace', 'titulo': 'Ver el inventario completo',
         'url': reverse('indicadores:inventario_operaciones')},
    ]
    return {'ok': True, 'modo': 'siied',
            'hablar': hablar, 'bloques': bloques}


def _es_pregunta_siied(consulta):
    """True si la pregunta es 'qué es el SIIED' y variantes — no es
    una consulta de datos, sino institucional sobre la plataforma."""
    q = _normtxt(consulta)
    if 'siied' not in q:
        return False
    return any(p in q for p in (
        'que es', 'que significa', 'para que sirve', 'que hace',
        'como funciona', 'de que trata', 'de que se trata',
        'a que se dedica', 'que es eso',
        'hableme', 'hablame', 'cuentame', 'cuentanos',
        'explicame', 'explica', 'dime'))


def _resp_siied(request):
    """Respuesta fija: guion secuenciado + los 3 diagramas del ciclo
    de vida del dato (fuentes/calidad → bodega → salida/consumo)."""
    etapas = [
        ('Operaciones estadísticas y fuentes', 'fuentes'),
        ('La bodega de datos del SIIED', 'bodega'),
        ('Indicadores y consumo', 'consumo'),
    ]
    bloques = [{
        'tipo': 'diagramas',
        'items': [
            {'titulo': t,
             'svg': reverse('indicadores:dondatico_diagrama', args=[k]),
             'url': reverse('indicadores:dondatico_diagrama', args=[k])}
            for t, k in etapas],
    }, {'tipo': 'texto', 'contenido': _GUION_SIIED}]
    return {'ok': True, 'modo': 'siied',
            'hablar': _GUION_SIIED, 'bloques': bloques}


# ----------------------------------------------------------------------
# Operación estadística y sus 8 fases (Ley 2335 de 2023)
# ----------------------------------------------------------------------

_FASES_OPERACION = [
    {'numero': 1, 'nombre': 'Necesidades',
     'resumen': 'Qué información hace falta y para qué decisión se '
                'necesita.',
     'ejemplo': 'La Secretaría de Salud necesita saber cuántos niños '
                'tienen el esquema de vacunación completo para decidir '
                'dónde reforzar jornadas.'},
    {'numero': 2, 'nombre': 'Diseño',
     'resumen': 'Qué se va a medir, a quién y con qué método.',
     'ejemplo': 'Se decide medir vacunación en niños de 0 a 5 años, por '
                'comuna, cruzando encuesta a cuidadores con el registro '
                'del PAI.'},
    {'numero': 3, 'nombre': 'Construcción',
     'resumen': 'Formularios, instrumentos y protocolos de la '
                'medición.',
     'ejemplo': 'Se diseña el formulario digital, el manual del '
                'encuestador y un piloto en la comuna 20.'},
    {'numero': 4, 'nombre': 'Recolección',
     'resumen': 'El dato sale del campo o de los registros '
                'administrativos.',
     'ejemplo': 'Encuestadores visitan 1.200 hogares y se descarga el '
                'registro de vacunas de la red hospitalaria.'},
    {'numero': 5, 'nombre': 'Procesamiento',
     'resumen': 'Depurar, validar y consolidar lo recolectado.',
     'ejemplo': 'Se eliminan duplicados, se imputan vacíos y se cruza '
                'la encuesta con el registro administrativo.'},
    {'numero': 6, 'nombre': 'Análisis',
     'resumen': 'Calcular resultados e indicadores.',
     'ejemplo': 'Se calcula la cobertura de vacunación por comuna y se '
                'compara con la meta del POT.'},
    {'numero': 7, 'nombre': 'Difusión',
     'resumen': 'Publicarlo para la ciudadanía y la administración.',
     'ejemplo': 'El indicador entra al SIIED, al tablero de salud y al '
                'informe del Concejo.'},
    {'numero': 8, 'nombre': 'Evaluación',
     'resumen': 'Revisar qué funcionó y qué mejorar del ciclo.',
     'ejemplo': 'Se revisa el costo por encuesta y se ajusta el diseño '
                'para el próximo corte anual.'},
]

_GUION_OPERACION = (
    'Mirá, una operación estadística es un proceso organizado para '
    'producir información oficial: censos, encuestas o registros '
    'administrativos que el Distrito formaliza ante el DANE. La Ley '
    '2335 le pone ocho fases — acá te muestro un cuadro por cada una '
    'con su ejemplo. Primero, necesidades: qué información hace falta '
    'y para qué decisión. Segundo, diseño: qué se mide, a quién y '
    'cómo. Tercero, construcción: formularios, instrumentos y '
    'protocolos. Cuarto, recolección: el dato sale del campo o de los '
    'registros administrativos. Quinto, procesamiento: depurar, '
    'validar y consolidar. Sexto, análisis: calcular resultados e '
    'indicadores. Séptimo, difusión: publicarlo para la ciudadanía y '
    'la administración. Y octavo, evaluación: ver qué funcionó y qué '
    'toca mejorar pa el próximo ciclo. En el SIIED cada operación '
    'queda inventariada y sincronizada con el archivo distrital, ve.'
)


def _es_pregunta_operacion(consulta):
    """'qué es una operación estadística' / 'cuáles son sus fases' —
    pregunta institucional sobre la metodología del NES."""
    q = _normtxt(consulta)
    if 'operacion' not in q or 'estadistica' not in q:
        return False
    return any(p in q for p in (
        'que es', 'que son', 'cuales son', 'cuantas son',
        'en que consiste', 'como funciona', 'fases',
        'que significa', 'explicame', 'explica',
        'dime', 'cuentame', 'cuentanos',
        'hableme', 'hablame', 'para que sirve'))


def _resp_operacion(request):
    """Guion de las 8 fases + una ficha por fase con su ejemplo
    práctico (las dibuja el presentador en canvas)."""
    url_inv = reverse('indicadores:inventario_operaciones')
    bloques = [{
        'tipo': 'diagramas',
        'items': [{
            'titulo': f"Fase {f['numero']} · {f['nombre']}",
            'fase': f,
            'url': url_inv,
        } for f in _FASES_OPERACION],
    }, {'tipo': 'texto', 'contenido': _GUION_OPERACION}]
    return {'ok': True, 'modo': 'siied',
            'hablar': _GUION_OPERACION, 'bloques': bloques}


@require_http_methods(['GET'])
def diagrama_siied(request, nombre):
    """Sirve los SVG del ciclo de vida del dato como imagen — los usa
    el presentador como textura 3D y el click del panel los abre en
    pestaña nueva."""
    fname = _DIAGRAMAS_SIIED.get(nombre)
    if not fname:
        raise Http404('Diagrama desconocido')
    ruta = os.path.join(settings.BASE_DIR, 'indicadores', 'templates',
                        'taller', 'svg', fname)
    if not os.path.isfile(ruta):
        raise Http404('Diagrama no disponible')
    return FileResponse(open(ruta, 'rb'), content_type='image/svg+xml')


def dondatico_voz(request):
    """Página del presentador: avatar 3D + micrófono + panel de
    respuestas. Pública, como el laboratorio."""
    return render(request, 'analitica/dondatico_voz.html')


@require_http_methods(['POST'])
def dondatico_voz_consultar(request):
    """consulta → chat narrativo del SIIED; tablero → laboratorio.
    Devuelve siempre {ok, modo, hablar, bloques} normalizado."""
    body = _body_json(request) or {}
    consulta = str(body.get('consulta') or '').strip()
    if not 3 <= len(consulta) <= _MAX_CONSULTA:
        return JsonResponse(
            {'ok': False, 'hablar': 'No entendí la petición. '
                                    'Inténtala de nuevo.',
             'bloques': _bloque_error(
                 'La consulta debe tener entre 3 y '
                 f'{_MAX_CONSULTA} caracteres.')})

    # Pregunta institucional pre-programada: no es consulta de datos
    # ni tablero → guion fijo + diagramas ya elaborados.
    if _es_consulta_inventario(consulta):
        resp = _resp_inventario(request, consulta)
        _guardar_ultimo(request, resp)
        return JsonResponse(resp)
    if _es_pregunta_siied(consulta):
        resp = _resp_siied(request)
        _guardar_ultimo(request, resp)
        return JsonResponse(resp)
    if _es_pregunta_operacion(consulta):
        resp = _resp_operacion(request)
        _guardar_ultimo(request, resp)
        return JsonResponse(resp)

    # Repetición literal: 'muéstramelo otra vez' re-emite lo último
    # mostrado sin consultar de nuevo — si rebuscáramos, traería
    # indicadores distintos y rompería la experiencia.
    if _quiere_repetir(consulta):
        ultimo = request.session.get('dvoz_ultimo')
        if isinstance(ultimo, dict) and ultimo.get('bloques'):
            return JsonResponse({
                'ok': True,
                'modo': ultimo.get('modo', 'tablero'),
                'hablar': 'Claro, acá lo tenés otra vez.',
                'bloques': ultimo['bloques']})

    # modo_ui: experiencia de la interfaz. 'conversacion' (default)
    # siempre va al chat narrativo con tools — las visualizaciones y
    # tablas se montan como tablero en el escenario. 'consulta' es el
    # modo escena: paneo profundo con tiles del laboratorio.
    modo_ui = str(body.get('modo_ui') or 'conversacion')
    if modo_ui not in ('consulta', 'conversacion'):
        modo_ui = 'conversacion'

    modo = str(body.get('modo') or 'auto')
    if modo not in ('auto', 'consulta', 'tablero'):
        modo = 'auto'
    if modo_ui == 'conversacion':
        modo = 'consulta'             # conversación siempre usa el chat
    elif modo == 'auto':
        modo = _detectar_modo(consulta)

    # ---------------- ruta 'tablero' (laboratorio SIIED) ----------------
    if modo == 'tablero':
        from . import views_laboratorio as lab
        payload = {'consulta': consulta}
        # Memoria conversacional: la spec del tablero anterior viaja
        # de vuelta para que "ahora agrégale/quítale/cámbiale" ajuste
        # sobre lo montado en vez de borrar y rehacer desde cero.
        spec_prev = request.session.get('dvoz_spec')
        if isinstance(spec_prev, dict) and spec_prev.get('tiles')                 and not _quiere_tablero_nuevo(consulta):
            payload['spec_actual'] = spec_prev
        data, status = _delegar(
            request, lab.laboratorio_generar, payload)
        if status == 200:
            bloques, hablar = _normalizar_tablero(data)
            if bloques is not None:
                request.session['dvoz_spec'] = data.get('tablero') or {}
                request.session.modified = True
                resp = {'ok': True, 'modo': 'tablero',
                        'hablar': hablar, 'bloques': bloques}
                _guardar_ultimo(request, resp)
                return JsonResponse(resp)
            return JsonResponse({'ok': False, 'modo': 'tablero',
                                 'hablar': hablar,
                                 'bloques': _bloque_error(hablar)})
        msg = data.get('error') or 'No pude armar el tablero.'
        return JsonResponse({'ok': False, 'modo': 'tablero',
                             'hablar': msg,
                             'bloques': _bloque_error(msg)})

    # ---------------- ruta 'consulta' (chat narrativo SIIED) ----------------
    res, err = _consultar_chat(request, consulta, modo_ui=modo_ui)
    if err:
        return JsonResponse({'ok': False, 'modo': 'consulta',
                             'modo_ui': modo_ui,
                             'hablar': err,
                             'bloques': _bloque_error(err)})
    texto, enlaces, vizs, tablas = res
    # Las marcas ⟦N⟧ son metadatos de sincronía cámara-voz: se consumen
    # en la segmentación y nunca se pintan en el panel ni se narran.
    texto_limpio = _RX_MARCA_VIZ.sub('', texto).strip()
    texto_limpio = re.sub(r'  +', ' ', texto_limpio)
    bloques = [{'tipo': 'texto', 'contenido': texto_limpio}]
    vistos = set()
    for e in enlaces[:6]:
        if e['url'] in vistos:
            continue
        vistos.add(e['url'])
        bloques.append({'tipo': 'enlace',
                        'titulo': e['titulo'], 'url': e['url']})
    vizs_out = vizs[:6] if vizs else []
    hablar_full = _recortar_hablar(texto_limpio)
    resp = {'ok': True, 'modo': 'consulta', 'modo_ui': modo_ui,
            'hablar': hablar_full,
            'bloques': bloques}
    if vizs_out:
        resp['vizs'] = vizs_out
    if tablas:
        resp['tablas'] = tablas[:4]
    # Segmentos voz→panel: el hablar ya viene recortado a lo que el TTS
    # va a narrar; las marcas ⟦N⟧ se consumen acá (no llegan al audio).
    # El cliente encadena los segmentos y al arrancar cada uno dispara
    # el cue de cámara del panel correspondiente — el recorrido sigue
    # a la voz en orden y en tiempo, no un guion fijo de montaje.
    texto_para_seg = _recortar_hablar(texto, convertir_numeros=False)
    segmentos = _segmentar_narracion(texto_para_seg, vizs_out)
    # las marcas nunca llegan al texto narrable: se quitan primero y
    # los números se convierten a voz después — el orden importa,
    # convertir antes de quitar destruiría las marcas (⟦1⟧→⟦uno⟧)
    for s in segmentos:
        stxt = _RX_MARCA_VIZ.sub('', s['texto']).strip()
        stxt = re.sub(r'\s{2,}', ' ', stxt)
        s['texto'] = _numeros_a_voz(stxt)
    segmentos = [s for s in segmentos if s['texto']]
    if segmentos:
        resp['segmentos'] = segmentos
    _guardar_ultimo(request, resp)
    return JsonResponse(resp)
