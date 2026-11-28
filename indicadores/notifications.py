"""
Sistema de notificaciones transaccionales via Brevo API.
"""

import logging
logger = logging.getLogger(__name__)

import requests
from django.conf import settings
from django.core.mail import send_mail
from django.core.validators import validate_email
from django.core.exceptions import ValidationError
from django.utils.html import escape
from django.utils import timezone


def _fmt_fecha(dt):
    """Fecha/hora de un datetime aware en hora local (America/Bogota)."""
    return timezone.localtime(dt).strftime('%d/%m/%Y %H:%M')


def _get_site_url():
    """Retorna la URL base del sitio para construir links absolutos."""
    site_url = getattr(settings, 'SITE_URL', '')
    if site_url:
        return site_url.rstrip('/')
    allowed = getattr(settings, 'ALLOWED_HOSTS', [])
    if allowed and allowed[0] != '*':
        return f"https://{allowed[0]}"
    return ''


def _is_valid_email(email):
    """Valida formato de email usando validador de Django."""
    if not email or not isinstance(email, str):
        return False
    try:
        validate_email(email)
        return True
    except ValidationError:
        return False


BREVO_API_URL = "https://api.brevo.com/v3/smtp/email"


def _get_api_key():
    return getattr(settings, 'BREVO_API_KEY', '')


def _sender():
    """Remitente único para TODOS los correos del sistema.

    Tanto la API de Brevo como el fallback SMTP deben declarar el mismo
    remitente: si difieren, el correo sale firmado 'via Brevo' o con la
    cuenta SMTP en vez del buzón institucional.

    Config: BREVO_SENDER_EMAIL / BREVO_SENDER_NAME (env o settings)."""
    email = getattr(settings, 'BREVO_SENDER_EMAIL',
                    getattr(settings, 'DEFAULT_FROM_EMAIL',
                            'no-reply@siied.gov.co'))
    name = getattr(settings, 'BREVO_SENDER_NAME',
                   'SIIED - Sistema Integrado de Información '
                   'Estadística Distrital')
    return {'name': name, 'email': email}


def _branded_email(html_content):
    """Envuelve el cuerpo del correo con la marca institucional:
    logo del SIIED (sin nombre) y logo de la Secretaría de Planeación
    (lleva el nombre) servidos desde /static/. Se aplica a TODOS los
    correos automáticos que salen por _send_email/_send_bulk_email."""
    site = _get_site_url()
    return f"""
<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;">
    <div style="text-align:center;padding:30px 20px 8px;">
        <img src="{site}/static/indicadores/images/unnamed.png"
             alt="SIIED — Sistema Integrado de Información Estadística Distrital"
             style="height:140px;max-width:360px;object-fit:contain;">
    </div>
    <div style="text-align:center;padding:0 20px 22px;border-bottom:4px solid #16a34a;">
        <img src="{site}/static/indicadores/images/planeaci%C3%B3n.png"
             alt="Alcaldía de Santiago de Cali — Secretaría de Planeación"
             style="height:84px;max-width:330px;object-fit:contain;">
    </div>
    {html_content}
</div>
    """


def _send_email(to_email, to_name, subject, html_content):
    """Envia un email transaccional via Brevo API.
    Retorna dict con: success (bool), status_code, message_id, error."""
    result = {'success': False, 'status_code': None, 'message_id': None, 'error': None}

    html_content = _branded_email(html_content)

    if not _is_valid_email(to_email):
        result['error'] = f"Email destinatario inválido: {to_email}"
        logger.warning(f"[NOTIF] {_send_email.__name__}: {result['error']}")
        return result

    api_key = _get_api_key()
    if not api_key:
        logger.warning(f"[NOTIF] {_send_email.__name__}: No hay API key de Brevo. Intentando send_mail de Django...")
        try:
            snd = _sender()
            send_mail(
                subject=subject,
                message='',  # plaintext vacío; Brevo solo usaba HTML
                from_email=f'{snd["name"]} <{snd["email"]}>',
                recipient_list=[to_email],
                html_message=html_content,
                fail_silently=False,
            )
            result['success'] = True
            logger.info(f"[NOTIF] Email enviado via Django send_mail a {to_email}")
        except Exception as e:
            result['error'] = f"Brevo no configurado y send_mail falló: {str(e)}"
            logger.error(f"[NOTIF] {_send_email.__name__}: {result['error']}")
        return result

    payload = {
        "sender": _sender(),
        "to": [{"email": to_email, "name": to_name}],
        "subject": subject,
        "htmlContent": html_content,
    }

    try:
        logger.info(f"[NOTIF] Enviando email individual a {to_email}: {subject}")
        resp = requests.post(
            BREVO_API_URL,
            json=payload,
            headers={
                "api-key": api_key,
                "Content-Type": "application/json",
            },
            timeout=10,
        )
        result['status_code'] = resp.status_code

        if resp.status_code == 201:
            try:
                body = resp.json()
                result['message_id'] = body.get('messageId')
            except ValueError:
                pass
            result['success'] = True
            logger.info(f"[NOTIF] Email enviado exitosamente a {to_email}. MessageId: {result['message_id']}")
        else:
            try:
                body = resp.json()
                result['error'] = f"Brevo error {resp.status_code}: {body.get('message', resp.text[:200])}"
            except ValueError:
                result['error'] = f"Brevo error {resp.status_code}: {resp.text[:200]}"
            logger.error(f"[NOTIF] {_send_email.__name__}: {result['error']}")

    except requests.exceptions.Timeout:
        result['error'] = "Timeout al conectar con Brevo API"
        logger.error(f"[NOTIF] {_send_email.__name__}: {result['error']}")
    except requests.exceptions.ConnectionError:
        result['error'] = "Error de conexión con Brevo API"
        logger.error(f"[NOTIF] {_send_email.__name__}: {result['error']}")
    except Exception as e:
        result['error'] = f"Excepción inesperada: {str(e)}"
        logger.error(f"[NOTIF] {_send_email.__name__}: {result['error']}")

    return result


def _get_admin_emails():
    """Retorna SOLO emails de administradores (staff) para notificaciones
de recolección interna que van directo al wizard (sin validación)."""
    from django.contrib.auth.models import User

    emails = set()
    admins = User.objects.filter(is_staff=True, is_active=True).exclude(email='')
    logger.info(f"[NOTIF] Buscando admins: {admins.count()} encontrados")
    for user in admins:
        if user.email:
            emails.add(user.email)
            logger.info(f"[NOTIF] Admin email: {user.email}")

    # Emails adicionales desde settings (opcional)
    extra = getattr(settings, 'BREVO_NOTIFY_EMAILS', [])
    if isinstance(extra, str):
        extra = [e.strip() for e in extra.split(',') if e.strip()]
    for e in extra:
        if e:
            emails.add(e)
            logger.info(f"[NOTIF] Email extra desde settings: {e}")

    logger.info(f"[NOTIF] Total emails admin: {len(emails)}")
    return sorted(emails)


def _get_notify_emails():
    """Retorna emails de validadores + administradores para notificaciones
del flujo de delegados que SÍ requieren validación antes del wizard."""
    from django.contrib.auth.models import User
    from .models import PerfilRecolector

    emails = set()

    # Admins (staff)
    admins = User.objects.filter(is_staff=True, is_active=True).exclude(email='')
    for user in admins:
        if user.email:
            emails.add(user.email)

    # Validadores (PerfilRecolector con rol='validador')
    validadores = PerfilRecolector.objects.filter(rol='validador', activo=True).select_related('user')
    for perfil in validadores:
        if perfil.user.email:
            emails.add(perfil.user.email)

    # Emails adicionales desde settings (opcional)
    extra = getattr(settings, 'BREVO_NOTIFY_EMAILS', [])
    if isinstance(extra, str):
        extra = [e.strip() for e in extra.split(',') if e.strip()]
    for e in extra:
        if e:
            emails.add(e)

    logger.info(f"[NOTIF] Total emails validadores+admins: {len(emails)}")
    return sorted(emails)


def _send_bulk_email(recipients, subject, html_content):
    """Envia un email a múltiples destinatarios via Brevo API.
    Retorna dict con: success (bool), status_code, message_id, error, recipients_count."""
    result = {'success': False, 'status_code': None, 'message_id': None, 'error': None, 'recipients_count': len(recipients)}

    html_content = _branded_email(html_content)

    # Filtrar emails inválidos
    valid_recipients = [(email, name) for email, name in recipients if _is_valid_email(email)]
    invalid_count = len(recipients) - len(valid_recipients)
    if invalid_count:
        logger.warning(f"[NOTIF] {_send_bulk_email.__name__}: {invalid_count} emails inválidos descartados")

    if not valid_recipients:
        result['error'] = "No hay destinatarios válidos para enviar email"
        logger.error(f"[NOTIF] {_send_bulk_email.__name__}: {result['error']}")
        return result

    api_key = _get_api_key()
    logger.info(f"[NOTIF] {_send_bulk_email.__name__}: {len(valid_recipients)} destinatarios válidos (de {len(recipients)} total)")
    logger.info(f"[NOTIF] API Key configurada: {'SÍ' if api_key else 'NO'}")

    if not api_key:
        logger.warning(f"[NOTIF] {_send_bulk_email.__name__}: No hay API key de Brevo. Intentando send_mail de Django...")
        try:
            snd = _sender()
            emails_list = [email for email, name in valid_recipients]
            send_mail(
                subject=subject,
                message='',
                from_email=f'{snd["name"]} <{snd["email"]}>',
                recipient_list=emails_list,
                html_message=html_content,
                fail_silently=False,
            )
            result['success'] = True
            result['recipients_count'] = len(emails_list)
            logger.info(f"[NOTIF] Email bulk enviado via Django send_mail a {len(emails_list)} destinatarios")
        except Exception as e:
            result['error'] = f"Brevo no configurado y send_mail falló: {str(e)}"
            logger.error(f"[NOTIF] {_send_bulk_email.__name__}: {result['error']}")
        return result

    payload = {
        "sender": _sender(),
        "to": [{"email": email, "name": name} for email, name in valid_recipients],
        "subject": subject,
        "htmlContent": html_content,
    }

    try:
        logger.info(f"[NOTIF] Enviando email bulk a Brevo API: {subject}")
        resp = requests.post(
            BREVO_API_URL,
            json=payload,
            headers={
                "api-key": api_key,
                "Content-Type": "application/json",
            },
            timeout=10,
        )
        result['status_code'] = resp.status_code

        if resp.status_code == 201:
            try:
                body = resp.json()
                result['message_id'] = body.get('messageId')
            except ValueError:
                pass
            result['success'] = True
            logger.info(f"[NOTIF] Email bulk enviado exitosamente. MessageId: {result['message_id']}")
        elif resp.status_code == 429:
            result['error'] = f"Brevo rate limit (429): demasiadas peticiones. Body: {resp.text[:200]}"
            logger.error(f"[NOTIF] {_send_bulk_email.__name__}: {result['error']}")
        elif resp.status_code == 401:
            result['error'] = f"Brevo autenticación fallida (401): verifique la API key. Body: {resp.text[:200]}"
            logger.error(f"[NOTIF] {_send_bulk_email.__name__}: {result['error']}")
        else:
            try:
                body = resp.json()
                result['error'] = f"Brevo error {resp.status_code}: {body.get('message', resp.text[:200])}"
            except ValueError:
                result['error'] = f"Brevo error {resp.status_code}: {resp.text[:200]}"
            logger.error(f"[NOTIF] {_send_bulk_email.__name__}: {result['error']}")

    except requests.exceptions.Timeout:
        result['error'] = "Timeout al conectar con Brevo API"
        logger.error(f"[NOTIF] {_send_bulk_email.__name__}: {result['error']}")
    except requests.exceptions.ConnectionError:
        result['error'] = "Error de conexión con Brevo API"
        logger.error(f"[NOTIF] {_send_bulk_email.__name__}: {result['error']}")
    except Exception as e:
        result['error'] = f"Excepción inesperada: {str(e)}"
        logger.error(f"[NOTIF] {_send_bulk_email.__name__}: {result['error']}")

    return result


def notificar_validadores_nueva_carga_serie(carga):
    """Notifica a validadores/administradores que un delegado envió una carga de serie."""
    notify_emails = _get_notify_emails()
    if not notify_emails:
        return False

    organismo = ""
    if hasattr(carga.usuario, 'perfil_recolector') and carga.usuario.perfil_recolector.organismo:
        organismo = carga.usuario.perfil_recolector.organismo.nombre

    indicador_nombre = carga.indicador.nombre if carga.indicador else "Sin indicador"
    codigo = carga.codigo_evidencia
    delegado_nombre = carga.usuario.get_full_name() or carga.usuario.username

    subject = f"[SIIED] Nueva carga de serie pendiente: {codigo}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#6366f1;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Nueva carga pendiente de validación</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Código de evidencia:</strong> {codigo}</p>
            <p><strong>Indicador:</strong> {indicador_nombre}</p>
            <p><strong>Organismo:</strong> {organismo or 'No asignado'}</p>
            <p><strong>Delegado:</strong> {delegado_nombre}</p>
            <p><strong>Fecha de envío:</strong> {_fmt_fecha(carga.fecha_carga)}</p>
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/validacion/serie/{carga.id}/"
                   style="background:#6366f1;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Revisar carga
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. Tienes cargas pendientes de revisión en el panel de validación.
            </p>
        </div>
    </div>
    """

    recipients = [(email, "Validador SIIED") for email in notify_emails]
    return _send_bulk_email(recipients, subject, html).get('success', False)


def notificar_validadores_nueva_carga_conjunto_datos(carga):
    """Notifica a validadores/administradores que un delegado envió una carga de conjunto_datos."""
    notify_emails = _get_notify_emails()
    if not notify_emails:
        return False

    organismo = ""
    if hasattr(carga.usuario, 'perfil_recolector') and carga.usuario.perfil_recolector.organismo:
        organismo = carga.usuario.perfil_recolector.organismo.nombre

    conjunto_datos_nombre = carga.conjunto_datos.nombre if carga.conjunto_datos else "Nueva conjunto_datos"
    codigo = carga.codigo_evidencia
    delegado_nombre = carga.usuario.get_full_name() or carga.usuario.username

    subject = f"[SIIED] Nueva carga de conjunto_datos pendiente: {codigo}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#6366f1;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Nueva carga pendiente de validación</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Código de evidencia:</strong> {codigo}</p>
            <p><strong>conjunto_datos:</strong> {conjunto_datos_nombre}</p>
            <p><strong>Organismo:</strong> {organismo or 'No asignado'}</p>
            <p><strong>Delegado:</strong> {delegado_nombre}</p>
            <p><strong>Fecha de envío:</strong> {_fmt_fecha(carga.fecha_carga)}</p>
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/validacion/conjunto_datos/{carga.id}/"
                   style="background:#6366f1;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Revisar carga
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. Tienes cargas pendientes de revisión en el panel de validación.
            </p>
        </div>
    </div>
    """

    recipients = [(email, "Validador SIIED") for email in notify_emails]
    return _send_bulk_email(recipients, subject, html).get('success', False)


def notificar_admins_nueva_carga_recoleccion_serie(carga):
    """Notifica a admins que el equipo de recolección subió una serie para procesar en el wizard.
    Este flujo va directo al wizard (sin validación), por eso usa _get_admin_emails()."""
    logger.info(f"[NOTIF] notificar_admins_nueva_carga_recoleccion_serie llamada para carga {carga.codigo_evidencia}")

    notify_emails = _get_admin_emails()
    if not notify_emails:
        logger.error("[NOTIF] ERROR: No hay destinatarios admin para notificar carga de recolección serie")
        return False

    indicador_nombre = carga.indicador.nombre if carga.indicador else "Sin indicador"
    codigo = carga.codigo_evidencia
    recolector_nombre = carga.usuario.get_full_name() or carga.usuario.username

    subject = f"[SIIED] Nueva serie para wizard: {codigo}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#0891b2;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Nueva carga desde recolección interna</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Código de evidencia:</strong> {codigo}</p>
            <p><strong>Indicador:</strong> {indicador_nombre}</p>
            <p><strong>Subido por:</strong> {recolector_nombre}</p>
            <p><strong>Fecha:</strong> {_fmt_fecha(carga.fecha_carga)}</p>
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/admin/wizard/"
                   style="background:#0891b2;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ir al wizard de administración
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. La carga está lista para ser procesada en el wizard.
            </p>
        </div>
    </div>
    """

    recipients = [(email, "Admin SIIED") for email in notify_emails]
    return _send_bulk_email(recipients, subject, html).get('success', False)


def notificar_admins_nueva_carga_recoleccion_conjunto_datos(carga):
    """Notifica a admins que el equipo de recolección subió conjunto_datos para procesar en el wizard.
    Este flujo va directo al wizard (sin validación), por eso usa _get_admin_emails()."""
    logger.info(f"[NOTIF] notificar_admins_nueva_carga_recoleccion_conjunto_datos llamada para carga {carga.codigo_evidencia}")

    notify_emails = _get_admin_emails()
    if not notify_emails:
        logger.error("[NOTIF] ERROR: No hay destinatarios admin para notificar carga de recolección conjunto_datos")
        return False

    conjunto_datos_nombre = carga.conjunto_datos.nombre if carga.conjunto_datos else "Nueva conjunto_datos"
    codigo = carga.codigo_evidencia
    recolector_nombre = carga.usuario.get_full_name() or carga.usuario.username

    subject = f"[SIIED] Nueva conjunto_datos para wizard: {codigo}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#0891b2;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Nueva carga desde recolección interna</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Código de evidencia:</strong> {codigo}</p>
            <p><strong>conjunto_datos:</strong> {conjunto_datos_nombre}</p>
            <p><strong>Subido por:</strong> {recolector_nombre}</p>
            <p><strong>Fecha:</strong> {_fmt_fecha(carga.fecha_carga)}</p>
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/admin/wizard/"
                   style="background:#0891b2;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ir al wizard de administración
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. La carga está lista para ser procesada en el wizard.
            </p>
        </div>
    </div>
    """

    recipients = [(email, "Admin SIIED") for email in notify_emails]
    return _send_bulk_email(recipients, subject, html)


def notificar_delegado_serie(carga, accion, observaciones=""):
    """Notifica al delegado sobre la decisión del validador en una carga de serie."""
    usuario = carga.usuario
    if not usuario.email:
        return False

    indicador_nombre = carga.indicador.nombre if carga.indicador else "Sin indicador"
    codigo = carga.codigo_evidencia

    estados = {
        'aprobado': ("aprobada", "#16a34a"),
        'rechazado': ("rechazada", "#dc2626"),
        'correcciones_solicitadas': ("devuelta con correcciones", "#d97706"),
    }
    estado_texto, color = estados.get(accion, ("actualizada", "#6b7280"))

    subject = f"[SIIED] Carga {codigo} {estado_texto}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:{color};padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Carga {estado_texto.title()}</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Código de evidencia:</strong> {codigo}</p>
            <p><strong>Indicador:</strong> {indicador_nombre}</p>
            <p><strong>Fecha de carga:</strong> {_fmt_fecha(carga.fecha_carga)}</p>
            {f'<div style="background:#fef3c7;border-left:4px solid {color};padding:12px;margin:16px 0;"><strong>Observaciones del validador:</strong><br>{observaciones}</div>' if observaciones else ''}
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/delegado/serie/{carga.id}/"
                   style="background:{color};color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ver detalle de la carga
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del Sistema Integrado de Indicadores Estadísticos Distritales (SIIED).
                Por favor no responda a este correo.
            </p>
        </div>
    </div>
    """

    return _send_email(usuario.email, usuario.get_full_name() or usuario.username, subject, html).get('success', False)


def notificar_delegado_conjunto_datos(carga, accion, observaciones=""):
    """Notifica al delegado sobre la decisión del validador en una carga de conjunto_datos."""
    usuario = carga.usuario
    if not usuario.email:
        return False

    conjunto_datos_nombre = carga.conjunto_datos.nombre if carga.conjunto_datos else "Nueva conjunto_datos"
    codigo = carga.codigo_evidencia

    estados = {
        'aprobado': ("aprobada", "#16a34a"),
        'rechazado': ("rechazada", "#dc2626"),
        'correcciones_solicitadas': ("devuelta con correcciones", "#d97706"),
    }
    estado_texto, color = estados.get(accion, ("actualizada", "#6b7280"))

    subject = f"[SIIED] Carga {codigo} {estado_texto}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:{color};padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Carga {estado_texto.title()}</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Código de evidencia:</strong> {codigo}</p>
            <p><strong>conjunto_datos:</strong> {conjunto_datos_nombre}</p>
            <p><strong>Fecha de carga:</strong> {_fmt_fecha(carga.fecha_carga)}</p>
            {f'<div style="background:#fef3c7;border-left:4px solid {color};padding:12px;margin:16px 0;"><strong>Observaciones del validador:</strong><br>{observaciones}</div>' if observaciones else ''}
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/delegado/conjunto_datos/{carga.id}/"
                   style="background:{color};color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ver detalle de la carga
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del Sistema Integrado de Indicadores Estadísticos Distritales (SIIED).
                Por favor no responda a este correo.
            </p>
        </div>
    </div>
    """

    return _send_email(usuario.email, usuario.get_full_name() or usuario.username, subject, html).get('success', False)


def notificar_recolector_correccion_solicitada(carga, observaciones=""):
    """Notifica al recolector que el admin solicita correcciones en una carga desde el wizard."""
    usuario = carga.usuario
    if not usuario or not usuario.email:
        logger.warning("[NOTIF] notificar_recolector_correccion_solicitada: usuario sin email")
        return False

    codigo = getattr(carga, 'codigo_evidencia', 'N/A')
    indicador_nombre = carga.indicador.nombre if carga.indicador else "Sin indicador"

    subject = f"[SIIED] Corrección solicitada: {codigo}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#d97706;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Corrección solicitada</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Código de evidencia:</strong> {codigo}</p>
            <p><strong>Indicador:</strong> {indicador_nombre}</p>
            <p><strong>Estado:</strong> El administrador ha revisado tu carga y solicita correcciones.</p>
            {f'<div style="background:#fef3c7;border-left:4px solid #d97706;padding:12px;margin:16px 0;"><strong>Observaciones del administrador:</strong><br>{observaciones}</div>' if observaciones else ''}
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/recoleccion/serie/{carga.id}/"
                   style="background:#d97706;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ver detalle y corregir
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. Por favor revise y corrija la carga indicada.
            </p>
        </div>
    </div>
    """

    return _send_email(
        usuario.email,
        usuario.get_full_name() or usuario.username,
        subject,
        html
    ).get('success', False)


def notificar_usuario_carga_procesada(carga):
    """Notifica al usuario (recolector/delegado) que su carga fue procesada por el wizard."""
    usuario = carga.usuario
    if not usuario or not usuario.email:
        logger.warning("[NOTIF] notificar_usuario_carga_procesada: usuario sin email")
        return False

    codigo = getattr(carga, 'codigo_evidencia', 'N/A')
    estado = getattr(carga, 'estado', 'unknown')
    es_serie = hasattr(carga, 'indicador')

    if estado in ('exitoso', 'procesado'):
        estado_texto = "procesada exitosamente"
        color = "#16a34a"
        resumen = "Tu carga fue integrada al sistema correctamente."
    elif estado == 'error':
        estado_texto = "procesada con errores"
        color = "#dc2626"
        mensaje_error = getattr(carga, 'mensaje_error', 'Error desconocido')
        resumen = f"Ocurrió un error durante el procesamiento: {mensaje_error}"
    else:
        logger.info(f"[NOTIF] Estado '{estado}' no requiere notificación de procesamiento")
        return False

    tipo = "Serie de datos" if es_serie else "Conjunto de datos"
    indicador_nombre = carga.indicador.nombre if es_serie and carga.indicador else (
        carga.conjunto_datos.nombre if not es_serie and carga.conjunto_datos else "Sin nombre"
    )
    detalle_url = f"{_get_site_url()}/{'recoleccion' if not getattr(carga, 'es_carga_delegado', True) else 'delegado'}/{'serie' if es_serie else 'conjunto_datos'}/{carga.id}/"

    subject = f"[SIIED] Carga {codigo} {estado_texto}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:{color};padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Carga {estado_texto.title()}</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Código de evidencia:</strong> {codigo}</p>
            <p><strong>Tipo:</strong> {tipo}</p>
            <p><strong>Indicador/conjunto_datos:</strong> {indicador_nombre}</p>
            <p><strong>Estado:</strong> {estado}</p>
            <p>{resumen}</p>
            <p style="margin-top:20px;">
                <a href="{detalle_url}"
                   style="background:{color};color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ver detalle de la carga
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del Sistema Integrado de Indicadores Estadísticos Distritales (SIIED).
                Por favor no responda a este correo.
            </p>
        </div>
    </div>
    """

    return _send_email(
        usuario.email,
        usuario.get_full_name() or usuario.username,
        subject,
        html
    ).get('success', False)


# =============================================================================
# NOTIFICACIONES ICED (FICED)
# =============================================================================

def notificar_validadores_nuevo_iced(formulario):
    """Notifica a validadores/administradores que un organismo envió un formulario ICED."""
    notify_emails = _get_notify_emails()
    if not notify_emails:
        logger.warning("[NOTIF] notificar_validadores_nuevo_iced: sin destinatarios")
        return False

    organismo = formulario.organismo.nombre if formulario.organismo else 'No asignado'
    delegado = formulario.usuario_diligencia
    delegado_nombre = (delegado.get_full_name() or delegado.username) if delegado else 'No registrado'
    fecha_envio = _fmt_fecha(formulario.fecha_envio) if formulario.fecha_envio else '—'

    subject = f"[SIIED] Formulario ICED {formulario.periodo} enviado: {organismo}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#6366f1;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Formulario ICED pendiente de validación</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Organismo:</strong> {organismo}</p>
            <p><strong>Periodo:</strong> {formulario.periodo}</p>
            <p><strong>Diligenciado por:</strong> {delegado_nombre}</p>
            <p><strong>Fecha de envío:</strong> {fecha_envio}</p>
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/validacion/iced/{formulario.pk}/"
                   style="background:#6366f1;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Revisar formulario ICED
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. Revise las respuestas, ejecute el cálculo
                del índice y registre su decisión en el panel de validación.
            </p>
        </div>
    </div>
    """

    recipients = [(email, "Validador SIIED") for email in notify_emails]
    return _send_bulk_email(recipients, subject, html).get('success', False)


def notificar_validador_organismo_iced(formulario):
    """Avisa al validador del organismo que un equipo técnico envió su
    formulario ICED (primer escalón: equipo → validador del organismo)."""
    from .models import PerfilRecolector
    validadores = PerfilRecolector.objects.filter(
        rol='validador_organismo', activo=True,
        organismo=formulario.organismo,
    ).select_related('user')
    recipients = [
        (p.user.email, p.user.get_full_name() or p.user.username)
        for p in validadores if p.user.email
    ]
    if not recipients:
        logger.warning(
            f"[NOTIF] notificar_validador_organismo_iced: sin validadores "
            f"para organismo {formulario.organismo_id}")
        return False

    organismo = formulario.organismo.nombre if formulario.organismo else ''
    equipo = formulario.equipo or 'general'
    delegado = formulario.usuario_diligencia
    delegado_nombre = (
        delegado.get_full_name() or delegado.username) if delegado else '—'
    fecha_envio = (_fmt_fecha(formulario.fecha_envio)
                   if formulario.fecha_envio else '—')

    subject = (f"[SIIED] ICED {formulario.periodo}: equipo {equipo} "
               f"envió su formulario — {organismo}")
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#8b5cf6;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Formulario de equipo enviado</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Organismo:</strong> {organismo}</p>
            <p><strong>Periodo:</strong> {formulario.periodo}</p>
            <p><strong>Equipo técnico:</strong> {equipo}</p>
            <p><strong>Enviado por:</strong> {delegado_nombre}</p>
            <p><strong>Fecha de envío:</strong> {fecha_envio}</p>
            <p>El formulario del equipo está listo para su revisión. Cuando
            todos los equipos hayan enviado, puede conciliar las respuestas
            y pre-validar el consolidado.</p>
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/validacion/"
                   style="background:#8b5cf6;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ir al panel de validación
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. Por favor no responda a este correo.
            </p>
        </div>
    </div>
    """
    return _send_bulk_email(recipients, subject, html).get('success', False)


def notificar_siied_iced_prevalidado(formulario):
    """Avisa a los validadores SIIED (facilitadores) que el validador del
    organismo pre-validó el consolidado — tercer escalón, queda en cola de
    validación final."""
    notify_emails = _get_notify_emails()
    if not notify_emails:
        logger.warning(
            "[NOTIF] notificar_siied_iced_prevalidado: sin destinatarios")
        return False

    organismo = formulario.organismo.nombre if formulario.organismo else ''
    prevalidador = formulario.prevalidado_por
    prevalidador_nombre = (
        prevalidador.get_full_name() or prevalidador.username
    ) if prevalidador else 'Validador del organismo'

    subject = (f"[SIIED] ICED {formulario.periodo} pre-validado: "
               f"{organismo} listo para validación final")
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#6366f1;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Consolidado pre-validado por el organismo</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Organismo:</strong> {organismo}</p>
            <p><strong>Periodo:</strong> {formulario.periodo}</p>
            <p><strong>Pre-validado por:</strong> {prevalidador_nombre}</p>
            <p>El consolidado está en la cola de validación final del
            facilitador del equipo SIIED.</p>
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/validacion/iced/{formulario.pk}/"
                   style="background:#6366f1;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Revisar consolidado
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. Por favor no responda a este correo.
            </p>
        </div>
    </div>
    """

    recipients = [(email, "Facilitador SIIED") for email in notify_emails]
    return _send_bulk_email(recipients, subject, html).get('success', False)


def notificar_organismo_iced_validado(formulario):
    """Anuncia a TODOS los correos del organismo que el facilitador SIIED
    aprobó la versión definitiva del consolidado FICED — registro de la
    información oficial para el cálculo del índice. No menciona puntaje:
    los resultados del ICED se publican con el informe del equipo SIIED."""
    destinatarios = {}  # email -> nombre (deduplicado)

    # Correo institucional del organismo
    email_org = getattr(formulario.organismo, 'email_contacto', None)
    if email_org:
        destinatarios[email_org.strip()] = (
            formulario.organismo.nombre or 'Organismo')

    # Todos los usuarios activos vinculados al organismo
    from .models import PerfilRecolector
    perfiles = PerfilRecolector.objects.filter(
        organismo=formulario.organismo, activo=True,
    ).select_related('user')
    for p in perfiles:
        if p.user.email:
            destinatarios[p.user.email.strip()] = (
                p.user.get_full_name() or p.user.username)

    # Quien diligenció el consolidado (por si no está como perfil)
    usuario = formulario.usuario_diligencia
    if usuario and usuario.email:
        destinatarios.setdefault(
            usuario.email.strip(),
            usuario.get_full_name() or usuario.username)

    if not destinatarios:
        logger.warning(
            f"[NOTIF] notificar_organismo_iced_validado: sin correos para "
            f"organismo {formulario.organismo_id}")
        return False

    organismo = formulario.organismo.nombre if formulario.organismo else ''

    subject = (f"[SIIED] ICED {formulario.periodo} — consolidado aprobado "
               f"de {organismo}")
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#16a34a;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Consolidado del FICED aprobado</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Organismo:</strong> {organismo}</p>
            <p><strong>Periodo:</strong> {formulario.periodo}</p>
            <p>El facilitador del equipo SIIED aprobó la versión definitiva
            del formulario consolidado de su organismo, que queda registrado
            como la información oficial para el cálculo del índice.</p>
            <p>Los resultados del ICED se publican con el informe de
            resultados que emite el equipo SIIED una vez finalice la
            revisión de todos los organismos.</p>
            <p style="font-size:12px;color:#6b7280;">
                El módulo público ICED se habilita cuando el equipo SIIED
                publique oficialmente los resultados; hasta entonces el
                consolidado no aparece allí.
            </p>
            <p style="margin-top:20px;">
                <a href="{_get_site_url()}/iced/modulo/"
                   style="background:#16a34a;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ir al módulo ICED
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del SIIED. Por favor no responda a este correo.
            </p>
        </div>
    </div>
    """

    recipients = [(email, nombre) for email, nombre in
                  sorted(destinatarios.items())]
    return _send_bulk_email(recipients, subject, html).get('success', False)


def notificar_delegado_iced(formulario, accion, observaciones=""):
    """Notifica al delegado la decisión del validador sobre su formulario ICED
    (accion: 'validado', 'devuelto' o 'rechazado')."""
    usuario = formulario.usuario_diligencia
    if not usuario or not usuario.email:
        logger.warning(f"[NOTIF] notificar_delegado_iced: formulario {formulario.pk} sin usuario/email")
        return False

    organismo = formulario.organismo.nombre if formulario.organismo else ''

    if accion == 'validado':
        estado_texto = "aprobado"
        color = "#16a34a"
        resumen = (
            f"El facilitador del equipo SIIED aprobó la versión definitiva "
            f"del formulario consolidado ICED {formulario.periodo} de su "
            "organismo, que queda registrado como la información oficial "
            "para el cálculo del índice. "
            "Los resultados del ICED se publican con el informe de "
            "resultados del equipo SIIED."
        )
        cta_url = f"{_get_site_url()}/iced/"
        cta_texto = "Ver el consolidado"
    elif accion == 'devuelto':
        estado_texto = "devuelto para corrección"
        color = "#d97706"
        if formulario.equipo:
            # Devuelto por el validador del organismo al equipo delegado.
            resumen = (
                f"Su formulario ICED {formulario.periodo} del equipo "
                f"{formulario.equipo} fue devuelto por el validador del "
                "organismo. Revise las observaciones, realice las "
                "correcciones indicadas y vuelva a enviarlo."
            )
            cta_url = f"{_get_site_url()}/iced/"
            cta_texto = "Retomar formulario"
        else:
            # Consolidado devuelto por el validador SIIED al validador
            # del organismo (re-conciliar y re-prevalidar).
            resumen = (
                f"El consolidado ICED {formulario.periodo} de su "
                "organismo fue devuelto por el facilitador del equipo "
                "SIIED. Revise las observaciones, corrija las "
                "respuestas conciliando de nuevo y reenvíe el "
                "consolidado pre-validado. "
                "<strong>Tiene 3 días hábiles para responder.</strong>"
            )
            cta_url = f"{_get_site_url()}/validacion/"
            cta_texto = "Ir al panel de validación"
    elif accion == 'rechazado':
        estado_texto = "rechazado"
        color = "#dc2626"
        resumen = (
            f"Su formulario ICED {formulario.periodo} fue rechazado por el facilitador del equipo SIIED. "
            "Esta decisión es definitiva: el formulario queda cerrado y no puede "
            "corregirse ni reenviarse. Ante dudas, contacte al equipo SIIED."
        )
        cta_url = f"{_get_site_url()}/iced/"
        cta_texto = "Consultar estado del formulario"
    else:
        logger.info(f"[NOTIF] notificar_delegado_iced: acción '{accion}' no notificable")
        return False

    subject = f"[SIIED] Formulario ICED {formulario.periodo} {estado_texto}"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:{color};padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Formulario ICED {estado_texto}</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p><strong>Organismo:</strong> {organismo}</p>
            <p><strong>Periodo:</strong> {formulario.periodo}</p>
            <p>{resumen}</p>
            {f'<div style="background:#fef3c7;border-left:4px solid {color};padding:12px;margin:16px 0;"><strong>Observaciones del validador:</strong><br>{observaciones}</div>' if observaciones else ''}
            <p style="margin-top:20px;">
                <a href="{cta_url}"
                   style="background:{color};color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    {cta_texto}
                </a>
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje automático del Sistema Integrado de Información Estadística Distrital (SIIED).
                Por favor no responda a este correo.
            </p>
        </div>
    </div>
    """

    return _send_email(
        usuario.email,
        usuario.get_full_name() or usuario.username,
        subject,
        html
    ).get('success', False)


def notificar_acceso_usuario(user, password_temporal):
    """Correo de credenciales de acceso al SIIED (acción del admin).

    La contraseña viaja en claro porque se genera en el momento del envío
    — la almacenada es un hash irrecuperable. El llamador debe hacer
    set_password(password_temporal) SOLO si esta función retorna True,
    para no dejar una contraseña que nadie conoce si el envío falla."""
    if not _is_valid_email(user.email):
        return False

    site = _get_site_url()
    nombre = escape(user.get_full_name() or user.username)
    subject = "[SIIED] Credenciales de acceso al sistema"

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;">
        <div style="background:#16a34a;padding:16px;border-radius:8px 8px 0 0;">
            <h2 style="color:#fff;margin:0;">Su cuenta SIIED est&aacute; lista</h2>
        </div>
        <div style="border:1px solid #e5e7eb;border-top:none;padding:20px;border-radius:0 0 8px 8px;">
            <p>Hola <strong>{nombre}</strong>,</p>
            <p>Se ha habilitado su acceso al SIIED &mdash; Sistema Integrado de
            Informaci&oacute;n Estad&iacute;stica Distrital de Santiago de Cali.
            Estas son sus credenciales:</p>
            <table style="width:100%;border-collapse:collapse;margin:16px 0;">
                <tr>
                    <td style="padding:8px 12px;background:#f0fdf4;border:1px solid #d1fae5;color:#374151;width:45%;">
                        Usuario</td>
                    <td style="padding:8px 12px;border:1px solid #d1fae5;">
                        <strong>{escape(user.username)}</strong></td>
                </tr>
                <tr>
                    <td style="padding:8px 12px;background:#f0fdf4;border:1px solid #d1fae5;color:#374151;">
                        Contrase&ntilde;a temporal</td>
                    <td style="padding:8px 12px;border:1px solid #d1fae5;">
                        <code style="font-size:15px;background:#fefce8;padding:2px 8px;border-radius:4px;">{escape(password_temporal)}</code></td>
                </tr>
            </table>
            <p style="margin-top:20px;">
                <a href="{site}/"
                   style="background:#16a34a;color:#fff;padding:10px 20px;text-decoration:none;border-radius:6px;">
                    Ingresar al SIIED
                </a>
            </p>
            <p style="color:#6b7280;font-size:13px;margin-top:16px;">
                Al ingresar por primera vez el sistema le pedir&aacute;
                cambiar esta contrase&ntilde;a temporal por una propia. Si usted no
                esperaba esta cuenta o necesita restablecer la contrase&ntilde;a,
                contacte al equipo SIIED.
            </p>
            <p style="color:#9ca3af;font-size:12px;margin-top:24px;">
                Este es un mensaje autom&aacute;tico del Sistema Integrado de
                Indicadores Estad&iacute;sticos Distritales (SIIED).
                Por favor no responda a este correo.
            </p>
        </div>
    </div>
    """

    return _send_email(user.email,
                       user.get_full_name() or user.username,
                       subject, html).get('success', False)
