from unittest.mock import patch

import json

from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
from django.urls import reverse

from indicadores.models import Organismo, PerfilRecolector
from indicadores.models_iced import ICEDFormulario
from indicadores.templatetags.iced_tags import render_iced_respuesta


class RenderIcedRespuestaTests(SimpleTestCase):
    def test_texto_largo_se_muestra_completo(self):
        texto = ('Texto inicial. ' + 'palabra ' * 100 +
                 'CIERRE QUE ANTES QUEDABA FUERA DEL LÍMITE DE 300 CARACTERES.')

        html = str(render_iced_respuesta({
            'field_key': 'campo_texto_largo',
            'respuesta': texto,
        }))

        self.assertIn(texto, html)
        self.assertNotIn('…', html)

    def test_texto_libre_conserva_saltos_y_escapa_html(self):
        texto = 'Primera línea\nSegunda línea <script>alert(1)</script>'

        html = str(render_iced_respuesta({
            'field_key': 'campo_texto_libre',
            'respuesta': texto,
        }))

        self.assertIn('Primera línea\nSegunda línea', html)
        self.assertIn('&lt;script&gt;alert(1)&lt;/script&gt;', html)
        self.assertNotIn('<script>alert(1)</script>', html)
        self.assertIn('whitespace-pre-wrap', html)


class DevolverConsolidadoIcedTests(TestCase):
    """El validador SIIED debe poder enviar el consolidado a corrección."""

    def setUp(self):
        self.user = get_user_model().objects.create_user(
            username='validador_siied',
            password='x',
            is_staff=True,
        )
        self.organismo = Organismo.objects.create(
            nombre='Organismo de prueba',
            codigo='organismo-prueba',
        )
        self.formulario = ICEDFormulario.objects.create(
            organismo=self.organismo,
            periodo='2026',
            equipo='',
            estado='enviado',
            usuario_diligencia=self.user,
        )
        self.client.force_login(self.user)
        self.url_revisar = reverse(
            'indicadores:validacion_revisar_iced',
            args=[self.formulario.pk],
        )
        self.url_decidir = reverse(
            'indicadores:validacion_decidir_iced',
            args=[self.formulario.pk],
        )

    def test_boton_devolver_es_submit_real_sin_depender_de_javascript(self):
        response = self.client.get(self.url_revisar)

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'name="accion" value="devolver"')
        self.assertContains(response, 'Devolver al validador del organismo')
        self.assertNotContains(response, "decidir('devolver')")
        self.assertNotContains(response, 'id="inp-accion"')

    def test_validador_siied_devuelve_consolidado_enviado(self):
        with patch('indicadores.notifications.notificar_delegado_iced'):
            response = self.client.post(self.url_decidir, {
                'accion': 'devolver',
                'observaciones': 'Corregir la respuesta de la P6.',
            })

        self.assertRedirects(
            response, reverse('indicadores:validacion_dashboard'))
        self.formulario.refresh_from_db()
        self.assertEqual(self.formulario.estado, 'devuelto')
        self.assertEqual(
            self.formulario.observaciones_validador,
            'Corregir la respuesta de la P6.',
        )

    def test_validador_siied_puede_reenviar_observaciones_si_ya_esta_devuelto(self):
        self.formulario.estado = 'devuelto'
        self.formulario.save(update_fields=['estado'])

        with patch('indicadores.notifications.notificar_delegado_iced'):
            response = self.client.post(self.url_decidir, {
                'accion': 'devolver',
                'observaciones': 'Ampliar la observación anterior.',
            })

        self.assertRedirects(
            response, reverse('indicadores:validacion_dashboard'))
        self.formulario.refresh_from_db()
        self.assertEqual(self.formulario.estado, 'devuelto')
        self.assertEqual(
            self.formulario.observaciones_validador,
            'Ampliar la observación anterior.',
        )

    def test_devolver_sin_observaciones_no_cambia_el_estado(self):
        response = self.client.post(self.url_decidir, {
            'accion': 'devolver',
            'observaciones': '   ',
        })

        self.assertRedirects(response, self.url_revisar)
        self.formulario.refresh_from_db()
        self.assertEqual(self.formulario.estado, 'enviado')


class AccesoWizardCorreccionSiiedTests(TestCase):
    """El enlace "Revisar y corregir" del SIIED debe abrir el wizard FICED
    editable, no la vista de resultados. La ventana de diligenciamiento
    cerrada regula al organismo, no la corrección posterior del SIIED."""

    def setUp(self):
        from datetime import timedelta

        from django.utils import timezone

        from gestion.models import VentanaDiligenciamiento

        self.password = 'x'
        self.validador = get_user_model().objects.create_user(
            username='validador_wizard',
            password=self.password,
            is_staff=True,
        )
        self.organismo = Organismo.objects.create(
            nombre='Organismo wizard',
            codigo='organismo-wizard',
        )
        self.formulario = ICEDFormulario.objects.create(
            organismo=self.organismo,
            periodo='2026',
            equipo='',
            estado='prevalidado',
            usuario_diligencia=self.validador,
            respuestas_a={'identificacion-p1_nombre_organismo': 'Organismo wizard'},
        )
        hoy = timezone.localdate()
        VentanaDiligenciamiento.objects.create(
            modulo='ficed',
            referencia='2026',
            activa=True,
            fecha_apertura=hoy - timedelta(days=30),
            fecha_cierre=hoy - timedelta(days=1),
            mensaje_cerrado='La ventana está cerrada.',
        )
        self.client.force_login(self.validador)
        self.url_wizard = reverse(
            'indicadores:iced_formulario_retomar',
            args=[self.formulario.pk],
        )

    def test_revisar_y_corregir_abre_el_wizard_con_ventana_cerrada(self):
        response = self.client.get(self.url_wizard)

        self.assertEqual(response.status_code, 200)
        self.assertTemplateUsed(
            response, 'indicadores/iced/formulario_wizard.html')
        self.assertContains(response, 'iced-form')

    def test_el_enlace_de_correccion_apunta_al_wizard(self):
        response = self.client.get(reverse(
            'indicadores:validacion_revisar_iced',
            args=[self.formulario.pk],
        ))

        self.assertContains(response, self.url_wizard)

    def test_autoguardado_siied_funciona_con_ventana_cerrada(self):
        import json

        response = self.client.post(
            reverse('indicadores:iced_guardar_parcial'),
            data=json.dumps({
                'paso': 'identificacion',
                'formulario_id': self.formulario.pk,
                'respuestas': {'p1_nombre_organismo': 'Corregido por SIIED'},
            }),
            content_type='application/json',
        )

        self.assertEqual(response.status_code, 200)
        self.formulario.refresh_from_db()
        self.assertEqual(self.formulario.estado, 'prevalidado')

    def test_organismo_sigue_redirigido_a_resultado_con_ventana_cerrada(self):
        from indicadores.models import PerfilRecolector

        organismo_user = get_user_model().objects.create_user(
            username='delegado_organismo',
            password=self.password,
        )
        PerfilRecolector.objects.create(
            user=organismo_user,
            rol='recolector',
            institucion='Organismo wizard',
            organismo=self.organismo,
            subrol_ficed='',
        )
        self.client.force_login(organismo_user)

        response = self.client.get(self.url_wizard)

        self.assertRedirects(
            response,
            reverse('indicadores:iced_resultado',
                    args=[self.formulario.pk]),
        )


class AccesoWizardEquipoTecnicoTests(TestCase):
    """Un equipo técnico nunca debe caer en el template de resultados, que
    no le ofrece acciones (no ve puntajes y, en borrador, solo decía que
    aún no había calificación)."""

    def setUp(self):
        from datetime import timedelta

        from django.utils import timezone

        from gestion.models import VentanaDiligenciamiento
        from indicadores.models import PerfilRecolector

        self.organismo = Organismo.objects.create(
            nombre='Organismo equipo técnico',
            codigo='organismo-equipo-tecnico',
        )
        self.usuario = get_user_model().objects.create_user(
            username='ETPP_tecnico', password='x')
        PerfilRecolector.objects.create(
            user=self.usuario,
            rol='recolector',
            institucion='Organismo equipo técnico',
            organismo=self.organismo,
            subrol_ficed='ETPP',
        )
        self.formulario = ICEDFormulario.objects.create(
            organismo=self.organismo,
            periodo='2026',
            equipo='ETPP',
            estado='borrador',
            usuario_diligencia=self.usuario,
            respuestas_a={
                'identificacion-p1_nombre_organismo':
                    'Organismo equipo técnico',
            },
        )
        hoy = timezone.localdate()
        VentanaDiligenciamiento.objects.create(
            modulo='ficed',
            referencia='2026',
            activa=True,
            fecha_apertura=hoy - timedelta(days=30),
            fecha_cierre=hoy - timedelta(days=1),
            mensaje_cerrado='La ventana está cerrada.',
        )
        self.client.force_login(self.usuario)
        self.url_wizard = reverse(
            'indicadores:iced_formulario_retomar',
            args=[self.formulario.pk],
        )

    def test_borrador_fuera_de_ventana_va_al_hub_no_a_resultado(self):
        response = self.client.get(self.url_wizard)

        self.assertRedirects(
            response, reverse('indicadores:iced_landing'))

    def test_landing_muestra_ventana_cerrada_en_lugar_de_continuar(self):
        response = self.client.get(reverse('indicadores:iced_landing'))

        self.assertContains(response, 'Ventana cerrada')
        self.assertNotContains(
            response,
            reverse('indicadores:iced_resultado',
                    args=[self.formulario.pk]))
        self.assertNotContains(response, 'Continuar ✎')

    def test_formulario_enviado_va_a_confirmacion_no_a_resultado(self):
        self.formulario.estado = 'enviado'
        self.formulario.save(update_fields=['estado'])

        response = self.client.get(self.url_wizard)

        self.assertRedirects(
            response,
            reverse('indicadores:iced_confirmacion',
                    args=[self.formulario.pk]))

    def test_landing_de_equipo_enviado_ofrece_ver_estado(self):
        self.formulario.estado = 'enviado'
        self.formulario.save(update_fields=['estado'])

        response = self.client.get(reverse('indicadores:iced_landing'))

        self.assertContains(
            response,
            reverse('indicadores:iced_confirmacion',
                    args=[self.formulario.pk]))
        self.assertContains(response, 'Ver estado del envío')


def _persona(nombre, correo):
    return {
        'nombre_completo': nombre,
        'cargo': 'Profesional',
        'correo': correo,
        'telefono': '3000000000',
    }


class ReconsolidarIdentidadesIcedTests(TestCase):
    """El SIIED puede recuperar las personas de contacto de todos los
    subroles cuando el consolidado quedó solo con las de uno (ETOBS)."""

    def setUp(self):
        self.siied = get_user_model().objects.create_user(
            username='siied_recon',
            password='x',
            is_staff=True,
        )
        self.organismo = Organismo.objects.create(
            nombre='Organismo identidades',
            codigo='organismo-identidades',
        )
        self.consolidado = ICEDFormulario.objects.create(
            organismo=self.organismo,
            periodo='2026',
            equipo='',
            estado='prevalidado',
            usuario_diligencia=self.siied,
            respuestas_a={
                'p1_nombre_organismo': 'Organismo identidades',
                'personas_contacto_json': json.dumps(
                    [_persona('Solo ETOBS', 'etobs@x.co')]),
            },
        )
        self.etobs = ICEDFormulario.objects.create(
            organismo=self.organismo,
            periodo='2026',
            equipo='ETOBS',
            estado='enviado',
            usuario_diligencia=self.siied,
            respuestas_a={
                'identificacion-personas_contacto_json': json.dumps(
                    [_persona('Contacto ETOBS', 'etobs@x.co')]),
            },
        )
        self.etpp = ICEDFormulario.objects.create(
            organismo=self.organismo,
            periodo='2026',
            equipo='ETPP',
            estado='enviado',
            usuario_diligencia=self.siied,
            respuestas_a={
                'identificacion-personas_contacto_json': json.dumps(
                    [_persona('Contacto ETPP', 'etpp@x.co')]),
            },
        )
        self.client.force_login(self.siied)
        self.url_revisar = reverse(
            'indicadores:validacion_revisar_iced',
            args=[self.consolidado.pk])
        self.url_reconsolidar = reverse(
            'indicadores:validacion_reconsolidar_identidad_iced',
            args=[self.consolidado.pk])

    def _personas_consolidadas(self):
        self.consolidado.refresh_from_db()
        return json.loads(
            self.consolidado.respuestas_a['personas_contacto_json'])

    def test_boton_visible_para_siied_en_consolidado_prevalidado(self):
        response = self.client.get(self.url_revisar)

        self.assertContains(response, self.url_reconsolidar)
        self.assertContains(
            response, 'Re-consolidar personas de contacto')

    def test_reconsolida_personas_de_todos_los_subroles(self):
        response = self.client.post(self.url_reconsolidar)

        self.assertRedirects(response, self.url_revisar)
        correos = {p['correo'] for p in self._personas_consolidadas()}
        self.assertEqual(correos, {'etobs@x.co', 'etpp@x.co'})
        self.assertEqual(self.consolidado.estado, 'prevalidado')

    def test_no_duplica_correos_repetidos(self):
        self.etpp.respuestas_a = {
            'identificacion-personas_contacto_json': json.dumps(
                [_persona('Contacto ETOBS duplicado', 'ETOBS@x.co')]),
        }
        self.etpp.save(update_fields=['respuestas_a'])

        self.client.post(self.url_reconsolidar)

        personas = self._personas_consolidadas()
        self.assertEqual([p['correo'] for p in personas], ['etobs@x.co'])

    def test_validador_de_organismo_no_puede_reconsolidar(self):
        from indicadores.models import PerfilRecolector

        org_user = get_user_model().objects.create_user(
            username='validador_org_ident', password='x')
        PerfilRecolector.objects.create(
            user=org_user,
            rol='validador_organismo',
            institucion='Organismo identidades',
            organismo=self.organismo,
        )
        self.client.force_login(org_user)

        self.client.post(self.url_reconsolidar)

        self.assertEqual(
            [p['correo'] for p in self._personas_consolidadas()],
            ['etobs@x.co'])


class ConsolidarPersonasIcedTests(TestCase):
    """La conciliación normal fusiona las personas de todos los equipos."""

    EQUIPOS = ['ETUAG_PSP', 'ETOBS', 'ETPP', 'ETSGC', 'ETGIE', 'ETASIIED']

    def setUp(self):
        from indicadores.models import PerfilRecolector

        self.validador = get_user_model().objects.create_user(
            username='valida_org_conc', password='x')
        self.organismo = Organismo.objects.create(
            nombre='Organismo concilia',
            codigo='organismo-concilia',
        )
        PerfilRecolector.objects.create(
            user=self.validador,
            rol='validador_organismo',
            institucion='Organismo concilia',
            organismo=self.organismo,
        )
        for equipo in self.EQUIPOS:
            ICEDFormulario.objects.create(
                organismo=self.organismo,
                periodo='2026',
                equipo=equipo,
                estado='enviado',
                respuestas_a={
                    'identificacion-p1_nombre_organismo':
                        'Nombre escrito por ' + equipo,
                    'identificacion-personas_contacto_json': json.dumps(
                        [_persona('Contacto ' + equipo,
                                  equipo.lower() + '@x.co')]),
                },
            )
        self.client.force_login(self.validador)
        self.url = reverse(
            'indicadores:validacion_conciliar_iced',
            args=[self.organismo.pk, '2026'])

    def test_consolidacion_une_personas_de_todos_los_equipos(self):
        self.assertEqual(self.client.get(self.url).status_code, 200)

        response = self.client.post(self.url, {})

        consolidado = ICEDFormulario.objects.get(
            organismo=self.organismo, periodo='2026', equipo='')
        self.assertEqual(response.status_code, 302)
        personas = json.loads(
            consolidado.respuestas_a['personas_contacto_json'])
        self.assertEqual(
            {p['correo'] for p in personas},
            {e.lower() + '@x.co' for e in self.EQUIPOS})
        # P1 sale del registro oficial del organismo, no del equipo que
        # haya respondido primero.
        self.assertEqual(
            consolidado.respuestas_a['p1_nombre_organismo'],
            'Organismo concilia')


class ValidacionFinalYPublicacionIcedTests(TestCase):
    """Tras la validación final el consolidado debe seguir localizable y
    poder publicarse: antes desaparecía del dashboard."""

    def setUp(self):
        self.siied = get_user_model().objects.create_user(
            username='siied_publica',
            password='x',
            is_staff=True,
        )
        self.organismo = Organismo.objects.create(
            nombre='Organismo publicable',
            codigo='organismo-publicable',
        )
        self.formulario = ICEDFormulario.objects.create(
            organismo=self.organismo,
            periodo='2026',
            equipo='',
            estado='prevalidado',
            usuario_diligencia=self.siied,
        )
        self.client.force_login(self.siied)
        self.url_revisar = reverse(
            'indicadores:validacion_revisar_iced',
            args=[self.formulario.pk])
        self.url_decidir = reverse(
            'indicadores:validacion_decidir_iced',
            args=[self.formulario.pk])

    def test_aprobar_queda_en_la_revision_con_el_boton_publicar(self):
        response = self.client.post(
            self.url_decidir, {'accion': 'aprobar'})

        self.assertRedirects(response, self.url_revisar)
        self.formulario.refresh_from_db()
        self.assertEqual(self.formulario.estado, 'validado')
        self.assertFalse(self.formulario.publicado)

        revision = self.client.get(self.url_revisar)
        self.assertContains(revision, 'Publicar en el módulo ICED')

    def test_publicar_desde_la_revision(self):
        self.formulario.estado = 'validado'
        self.formulario.save(update_fields=['estado'])

        response = self.client.post(
            self.url_decidir, {'accion': 'publicar'})

        self.assertRedirects(
            response, reverse('indicadores:validacion_dashboard'))
        self.formulario.refresh_from_db()
        self.assertTrue(self.formulario.publicado)
        self.assertIsNotNone(self.formulario.fecha_publicacion)

    def test_dashboard_lista_los_validados_y_permite_publicar(self):
        self.formulario.estado = 'validado'
        self.formulario.save(update_fields=['estado'])

        response = self.client.get(
            reverse('indicadores:validacion_dashboard'))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'Organismo publicable')
        self.assertContains(response, 'ICED validados')
        self.assertContains(response, 'Sin publicar')
        self.assertContains(response, 'name="accion" value="publicar"')


class UsuarioDiligenciaNuloIcedTests(TestCase):
    """Un FICED cuyo usuario diligenciador fue eliminado (FK SET_NULL) no
    debe romper la revisión con 'NoneType has no attribute username'."""

    def setUp(self):
        self.siied = get_user_model().objects.create_user(
            username='siied_nulo', password='x', is_staff=True)
        self.organismo = Organismo.objects.create(
            nombre='Organismo usuario nulo', codigo='organismo-usuario-nulo')
        self.formulario = ICEDFormulario.objects.create(
            organismo=self.organismo,
            periodo='2026',
            equipo='',
            estado='prevalidado',
            usuario_diligencia=None,
        )
        self.client.force_login(self.siied)

    def test_revision_renderiza_sin_usuario_diligencia(self):
        response = self.client.get(reverse(
            'indicadores:validacion_revisar_iced',
            args=[self.formulario.pk]))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'Diligenciado por')

    def test_dashboard_renderiza_sin_usuario_diligencia(self):
        response = self.client.get(
            reverse('indicadores:validacion_dashboard'))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'Organismo usuario nulo')

    def test_producto_organismo_renderiza_sin_usuario_diligencia(self):
        response = self.client.get(reverse(
            'indicadores:validacion_producto_iced',
            args=[self.formulario.pk, 'organismo']))

        self.assertEqual(response.status_code, 200)

    def test_publicar_historico_sin_usuario_no_rompe_la_pantalla(self):
        # FICED histórico cargado desde la base: validado, sin publicar y
        # con el usuario diligenciador eliminado. Publicar no debe pasar
        # por la revisión (era donde reventaba None.username).
        self.formulario.estado = 'validado'
        self.formulario.publicado = False
        self.formulario.save(update_fields=['estado', 'publicado'])

        response = self.client.post(
            reverse('indicadores:validacion_decidir_iced',
                    args=[self.formulario.pk]),
            {'accion': 'publicar'})

        self.assertRedirects(
            response, reverse('indicadores:validacion_dashboard'))
        self.formulario.refresh_from_db()
        self.assertTrue(self.formulario.publicado)
        self.assertIsNotNone(self.formulario.fecha_publicacion)


class AccesoDelegadoFicedTests(TestCase):
    """El portal del delegado exige un equipo técnico concreto. El equipo
    SIIED, que puede diligenciar el formulario completo (subrol vacío), no
    debe quedar atrapado ahí: se le envía al hub /iced/."""

    def setUp(self):
        self.organismo = Organismo.objects.create(
            nombre='Organismo sin FICED', codigo='organismo-sin-ficed')

    def _perfil(self, username, rol='delegado', subrol='', is_staff=False):
        user = get_user_model().objects.create_user(
            username=username, password='x', is_staff=is_staff)
        PerfilRecolector.objects.create(
            user=user, rol=rol, institucion='X',
            organismo=self.organismo, subrol_ficed=subrol)
        return user

    def test_siied_con_subrol_vacio_va_al_hub_iced(self):
        user = self._perfil('siied_llena', rol='validador', is_staff=True)
        self.client.force_login(user)

        response = self.client.get(reverse('indicadores:delegado_ficed'))

        self.assertRedirects(
            response, reverse('indicadores:iced_landing'),
            fetch_redirect_response=False)

    def test_delegado_sin_equipo_sigue_viendo_el_aviso(self):
        user = self._perfil('delegado_sin_equipo')
        self.client.force_login(user)

        response = self.client.get(reverse('indicadores:delegado_ficed'))

        self.assertRedirects(
            response, reverse('indicadores:delegado_dashboard'),
            fetch_redirect_response=False)

    def test_siied_marcado_sin_ficed_no_entra(self):
        user = self._perfil(
            'siied_sin_ficed', rol='validador', subrol='SIN_FICED',
            is_staff=True)
        self.client.force_login(user)

        response = self.client.get(reverse('indicadores:delegado_ficed'))

        self.assertRedirects(
            response, reverse('indicadores:delegado_dashboard'),
            fetch_redirect_response=False)
