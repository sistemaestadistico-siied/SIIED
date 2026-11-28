from django.shortcuts import render


def csrf_failure(request, reason=''):
    """
    Página amigable para el 403 de CSRF (CSRF_FAILURE_VIEW).

    Caso típico: dos pestañas abiertas, en una se cierra/inicia sesión con
    otro usuario y la cookie CSRF rota; el formulario de la pestaña vieja
    envía el token anterior → CsrfViewMiddleware aborta con 403.

    En vez de la pantalla amarilla de Django, mostramos una página clara
    que explica qué pasó y ofrece recargar (el POST NO se procesó: es
    seguro recargar, no hay doble envío).
    """
    return render(request, '403_csrf.html', {'reason': reason}, status=403)
