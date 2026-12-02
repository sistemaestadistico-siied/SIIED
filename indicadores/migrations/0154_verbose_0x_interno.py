# AlterField verbose_name: quita el prefijo numérico "0.x" de los campos
# de identificación (la numeración MSD queda solo en help_text, interna).

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('indicadores', '0153_backfill_equipo_operacion_texto'),
    ]

    operations = [
        migrations.AlterField(
            model_name='indicador',
            name='codigo_indicador',
            field=models.CharField(blank=True, help_text='Código único del indicador (ej: ICET_SAL_DEM_MOR_02)', max_length=100, null=True, verbose_name='Código del Indicador'),
        ),
        migrations.AlterField(
            model_name='indicador',
            name='grupo_indicador',
            field=models.CharField(blank=True, help_text='Grupo al que pertenece (ICET/SIIET)', max_length=50, null=True, verbose_name='Grupo Indicador'),
        ),
        migrations.AlterField(
            model_name='indicador',
            name='nombre',
            field=models.CharField(help_text='Nombre del indicador (2.1 MSD)', max_length=255, verbose_name='Nombre del Indicador'),
        ),
        migrations.AlterField(
            model_name='indicador',
            name='sigla',
            field=models.CharField(blank=True, help_text='Sigla o acrónimo del indicador (ej: TMM5)', max_length=50, null=True, verbose_name='Sigla'),
        ),
    ]
