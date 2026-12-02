# Backfill: copia el nombre del FK de catálogo al nuevo campo de texto
# libre (equipo_responsable_texto / operacion_texto) cuando esté vacío,
# para que la ficha muestre el mismo valor antes y después del cambio.

from django.db import migrations


def backfill_textos(apps, schema_editor):
    Indicador = apps.get_model('indicadores', 'Indicador')
    for ind in Indicador.objects.all():
        campos = []
        if ind.equipo_responsable_id and not ind.equipo_responsable_texto:
            ind.equipo_responsable_texto = ind.equipo_responsable.nombre
            campos.append('equipo_responsable_texto')
        if ind.operacion_id and not ind.operacion_texto:
            ind.operacion_texto = ind.operacion.nombre
            campos.append('operacion_texto')
        if campos:
            ind.save(update_fields=campos)


def noop(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('indicadores', '0152_indicador_equipo_responsable_texto_and_more'),
    ]

    operations = [
        migrations.RunPython(backfill_textos, noop),
    ]
