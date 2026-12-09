from django.test import TestCase
from django.urls import reverse

from indicadores.forms_editorial import CategoriaInfraestructuraForm
from indicadores.models import (
    AreaInfraestructura,
    CategoriaInfraestructura,
    DocumentoInfraestructura,
    GrupoDocumento,
    SubcategoriaInfraestructura,
)


class InfraestructuraNavegacionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.area = AreaInfraestructura.objects.create(
            nombre='Normas y estándares',
            slug='normas-estandares',
            descripcion='Descripción del área normativa.',
        )
        cls.categoria = CategoriaInfraestructura.objects.create(
            area=cls.area,
            nombre='Marco normativo',
            slug='marco-normativo',
            descripcion='Descripción de la categoría normativa.',
        )
        cls.subcategoria = SubcategoriaInfraestructura.objects.create(
            categoria=cls.categoria,
            nombre='Lineamientos',
            slug='lineamientos',
            descripcion='Descripción de la subcategoría de lineamientos.',
        )
        cls.grupo = GrupoDocumento.objects.create(
            subcategoria=cls.subcategoria,
            nombre='Guías vigentes',
            slug='guias-vigentes',
            descripcion='Descripción del grupo de guías.',
        )
        cls.documento = DocumentoInfraestructura.objects.create(
            grupo_documento=cls.grupo,
            nombre='Guía estadística',
            slug='guia-estadistica',
            descripcion='Descripción de la guía estadística.',
            contenido='<p>Contenido de prueba.</p>',
            estado='publicado',
        )

    def test_area_muestra_descripciones_de_sus_categorias(self):
        response = self.client.get(reverse(
            'indicadores:infraestructura_area',
            args=[self.area.slug],
        ))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, self.area.descripcion)
        self.assertContains(response, self.categoria.nombre)
        self.assertContains(response, self.categoria.descripcion)

    def test_categoria_muestra_su_descripcion_y_subcategorias(self):
        response = self.client.get(reverse(
            'indicadores:infraestructura_categoria',
            args=[self.area.slug, self.categoria.slug],
        ))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, self.categoria.descripcion)
        self.assertContains(response, self.subcategoria.nombre)
        self.assertContains(response, self.subcategoria.descripcion)

    def test_subcategoria_muestra_su_descripcion_y_grupos(self):
        response = self.client.get(reverse(
            'indicadores:infraestructura_subcategoria',
            args=[self.area.slug, self.categoria.slug, self.subcategoria.slug],
        ))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, self.subcategoria.descripcion)
        self.assertContains(response, self.grupo.nombre)
        self.assertContains(response, self.grupo.descripcion)

    def test_grupo_muestra_su_descripcion_y_documentos(self):
        response = self.client.get(reverse(
            'indicadores:infraestructura_grupo',
            args=[
                self.area.slug,
                self.categoria.slug,
                self.subcategoria.slug,
                self.grupo.slug,
            ],
        ))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, self.grupo.descripcion)
        self.assertContains(response, self.documento.nombre)
        self.assertContains(response, self.documento.descripcion)

    def test_descripcion_guardada_en_editorial_aparece_en_categoria(self):
        descripcion = 'Descripción actualizada desde Editorial.'
        form = CategoriaInfraestructuraForm(
            data={
                'area': self.area.pk,
                'nombre': self.categoria.nombre,
                'slug': self.categoria.slug,
                'descripcion': descripcion,
                'icono': '',
                'imagen_url': '',
                'orden': 0,
                'activo': True,
            },
            instance=self.categoria,
        )

        self.assertTrue(form.is_valid(), form.errors)
        form.save()
        response = self.client.get(reverse(
            'indicadores:infraestructura_categoria',
            args=[self.area.slug, self.categoria.slug],
        ))

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, descripcion)
