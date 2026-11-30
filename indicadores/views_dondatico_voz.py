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


def _recortar_hablar(texto, limite=_HABLAR_MAX):
    """Dígitos → palabras y recorta a límite de oración para el TTS."""
    texto = ' '.join(str(texto or '').split())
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


def _consultar_chat(request, consulta):
    """Motor narrativo del chat (ChatService + tools del SIIED).

    Drena ``generate_response_stream`` (mismo contrato que chat_stream) y
    devuelve ((texto, enlaces), error). Guarda el historial en sesión
    para el multi-turno por voz."""
    from .views_chat import ChatService
    import re as _re
    _rx_status = _re.compile(
        r'^[🔍📊⚙️⏳🔎🛠️✅❌📈ℹ️🌐]\s*'
        r'(Consultando|Buscando|Procesando|Analizando|Generando|'
        r'Cargando|Creando|Obteniendo)')
    if not request.session.session_key:
        request.session.create()
    historial = request.session.get('dvoz_conversacion', [])
    texto, enlaces, hist_nuevo = '', [], None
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
            if chunk.get('is_complete') and chunk.get('updated_history'):
                hist_nuevo = chunk['updated_history']
    except Exception as e:
        logger.warning('[DVoz] chat: %s', e, exc_info=True)
        return None, 'No pude responder ahora. Inténtalo de nuevo.'
    # Limpieza final: quita restos de mensajes de progreso y markdown
    texto = _re.sub(
        r'[🔍📊⚙️⏳🔎🛠️✅❌📈ℹ️🌐]\s*'
        r'(?:Consultando|Buscando|Procesando|Analizando|Generando|'
        r'Cargando|Creando|Obteniendo)[^\n]*?(?:\.{3}|…)', '', texto)
    texto = texto.replace('**', '').replace('__', '').strip()
    if hist_nuevo is None:
        historial = historial + [
            {'role': 'user', 'content': consulta[:1000]},
            {'role': 'assistant', 'content': texto[:2000]}]
        hist_nuevo = historial
    request.session['dvoz_conversacion'] = hist_nuevo[-8:]
    request.session.modified = True
    if not texto:
        return None, 'No encontré respuesta para eso.'
    return (texto, enlaces), None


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
    if not hablar:
        titulos = [t.get('titulo') for t in (data.get('tiles') or [])
                   if isinstance(t, dict) and t.get('titulo')][:6]
        if titulos:
            hablar = ('Aquí tienes el tablero con ' + str(len(titulos))
                      + ' visualizaciones: ' + ', '.join(titulos) + '.')
        else:
            hablar = ('Aquí tienes el tablero que armé con los datos '
                      'del SIIED.')
    return bloques, _recortar_hablar(hablar)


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


def _organismo_mencionado(consulta):
    """Devuelve el organismo del inventario nombrado en la
    consulta (comparación normalizada), o None."""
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
    return None


def _resp_inventario(request, consulta):
    """Consulta real al inventario de OOEE: filtra por organismo si
    se nombró y devuelve una ficha por operación (las dibuja el
    presentador con la misma tarjeta de fases)."""
    qs = OperacionEstadistica.objects.filter(activo=True)
    org = _organismo_mencionado(consulta)
    if org:
        qs = qs.filter(
            Q(organismo__icontains=org) |
            Q(suborganismo__icontains=org) |
            Q(entidad_recopiladora__icontains=org) |
            Q(grupo_productor__icontains=org))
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
        n_ind = oe.indicadores.filter(activo=True).count()
        resumen = ' · '.join(x for x in (
            oe.tipo_operacion,
            oe.organismo or oe.entidad_recopiladora) if x)
        tiles.append({
            'titulo': (oe.nombre or 'Operación')[:44],
            'fase': {
                'numero': i + 1,
                'nombre': (oe.nombre or 'Operación')[:24],
                'resumen': resumen[:170],
                'etiqueta': 'Ficha',
                'ejemplo': f"{oe.periodicidad or 's/p'} · "
                           f"{n_ind} indicador(es) derivados",
            },
            'url': reverse('indicadores:operacion_detalle',
                           kwargs={'pk': oe.id}),
        })
    sujeto = f' de {org}' if org else ''
    hablar = (
        f'Oiga, encontré {total} operación'
        f'{"es" if total != 1 else ""} estadística'
        f'{"s" if total != 1 else ""}{sujeto} en el inventario. '
        'Acá le muestro las fichas — cada cuadro es una operación: '
        'tipo, organismo, periodicidad y cuántos indicadores salen '
        'de ella. El inventario completo lo tiene en el enlace.')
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
        return JsonResponse(_resp_inventario(request, consulta))
    if _es_pregunta_siied(consulta):
        return JsonResponse(_resp_siied(request))
    if _es_pregunta_operacion(consulta):
        return JsonResponse(_resp_operacion(request))

    modo = str(body.get('modo') or 'auto')
    if modo not in ('auto', 'consulta', 'tablero'):
        modo = 'auto'
    if modo == 'auto':
        modo = _detectar_modo(consulta)

    # ---------------- ruta 'tablero' (laboratorio SIIED) ----------------
    if modo == 'tablero':
        from . import views_laboratorio as lab
        data, status = _delegar(
            request, lab.laboratorio_generar, {'consulta': consulta})
        if status == 200:
            bloques, hablar = _normalizar_tablero(data)
            if bloques is not None:
                return JsonResponse(
                    {'ok': True, 'modo': 'tablero',
                     'hablar': hablar, 'bloques': bloques})
            return JsonResponse({'ok': False, 'modo': 'tablero',
                                 'hablar': hablar,
                                 'bloques': _bloque_error(hablar)})
        msg = data.get('error') or 'No pude armar el tablero.'
        return JsonResponse({'ok': False, 'modo': 'tablero',
                             'hablar': msg,
                             'bloques': _bloque_error(msg)})

    # ---------------- ruta 'consulta' (chat narrativo SIIED) ----------------
    res, err = _consultar_chat(request, consulta)
    if err:
        return JsonResponse({'ok': False, 'modo': 'consulta',
                             'hablar': err,
                             'bloques': _bloque_error(err)})
    texto, enlaces = res
    bloques = [{'tipo': 'texto', 'contenido': texto}]
    vistos = set()
    for e in enlaces[:6]:
        if e['url'] in vistos:
            continue
        vistos.add(e['url'])
        bloques.append({'tipo': 'enlace',
                        'titulo': e['titulo'], 'url': e['url']})
    return JsonResponse({'ok': True, 'modo': 'consulta',
                         'hablar': _recortar_hablar(texto),
                         'bloques': bloques})
