"""API de persistencia del simulador Cali Vivo (/datico-simulacion/).

El juego corre completo en el navegador; el servidor solo guarda y
devuelve el estado serializado (GameState v1 como JSON opaco), ligado
al usuario autenticado. Sin sesión no hay endpoints: el cliente cae
al respaldo en localStorage, como antes.
"""
import json

from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.views.decorators.http import require_http_methods

from .models import SimulacionPartida

# El estado de una ciudad grande ronda los 200-400 KB; 2 MB es techo
# de seguridad contra payloads inflados, no una cota de diseño.
MAX_ESTADO_BYTES = 2 * 1024 * 1024
MAX_PARTIDAS_POR_USUARIO = 12


def _resumen(partida):
    """Ficha ligera para la lista: sin el estado pesado."""
    estado = partida.estado if isinstance(partida.estado, dict) else {}
    tick = estado.get('tick', 0)
    return {
        'id': partida.id,
        'nombre': partida.nombre,
        'actualizada': partida.actualizada.isoformat(),
        'dia': tick // 24 + 1,
        'ciudadanos': len(estado.get('citizens', [])),
        'edificios': len(estado.get('buildings', [])),
        'dinero': estado.get('money', 0),
    }


@login_required
@require_http_methods(['GET', 'POST'])
def api_partidas(request):
    if request.method == 'GET':
        partidas = SimulacionPartida.objects.filter(usuario=request.user)
        return JsonResponse([_resumen(p) for p in partidas], safe=False)

    try:
        payload = json.loads(request.body.decode('utf-8'))
    except (ValueError, UnicodeDecodeError):
        return JsonResponse({'ok': False, 'error': 'Cuerpo JSON inválido.'}, status=400)

    estado = payload.get('estado')
    if not isinstance(estado, dict) or estado.get('version') != 1:
        return JsonResponse({'ok': False, 'error': 'El estado no tiene el formato del simulador.'}, status=400)
    if len(json.dumps(estado)) > MAX_ESTADO_BYTES:
        return JsonResponse({'ok': False, 'error': 'La partida excede el tamaño permitido.'}, status=413)

    nombre = str(payload.get('nombre') or 'Partida del Distrito')[:80]
    partida_id = payload.get('id')

    if partida_id:
        # Sobrescribir una partida propia existente.
        try:
            partida = SimulacionPartida.objects.get(id=partida_id, usuario=request.user)
        except SimulacionPartida.DoesNotExist:
            return JsonResponse({'ok': False, 'error': 'La partida no existe o no es tuya.'}, status=404)
        partida.estado = estado
        partida.nombre = nombre
        partida.save()
    else:
        # Cupo por usuario: la más vieja sale cuando se llena la vitrina.
        existentes = SimulacionPartida.objects.filter(usuario=request.user)
        if existentes.count() >= MAX_PARTIDAS_POR_USUARIO:
            existentes.last().delete()
        partida = SimulacionPartida.objects.create(
            usuario=request.user, nombre=nombre, estado=estado)

    return JsonResponse({'ok': True, 'partida': _resumen(partida)})


@login_required
@require_http_methods(['GET', 'DELETE'])
def api_partida_detalle(request, partida_id):
    try:
        partida = SimulacionPartida.objects.get(id=partida_id, usuario=request.user)
    except SimulacionPartida.DoesNotExist:
        return JsonResponse({'ok': False, 'error': 'La partida no existe o no es tuya.'}, status=404)

    if request.method == 'DELETE':
        partida.delete()
        return JsonResponse({'ok': True})

    return JsonResponse({'ok': True, 'id': partida.id, 'nombre': partida.nombre, 'estado': partida.estado})
