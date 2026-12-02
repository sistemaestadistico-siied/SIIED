# indicadores/search.py
from django.db import connection
import numpy as np
import re
from .embeddings import get_embedding_service
from pgvector.django import CosineDistance


# Traducción léxico coloquial → vocabulario estadístico.
# "Niños muertos" no se parece vectorialmente a "defunciones de
# menores": expandimos la consulta antes de generar el embedding
# (los términos originales se conservan).
_SINONIMOS = [
    # infancia y mortalidad — el caso reportado
    (r'\bniñ[oa]s?\b|\bchamacos?\b|\bpelad[oa]s?\b|\bmenores?\b'
     r'|\bchinos?\b|\binfantes?\b',
     'niños menores infancia'),
    (r'\bbeb[eé]s?\b|\bnen[ée]s\b|\brecién\s*nacid[oa]s?\b',
     'neonatos infantes menores de un año'),
    (r'\bmuert[oa]s?\b|\bfallecid[oa]s?\b|\bfallecimientos?\b'
     r'|\bmurió\b|\bmurieron\b|\bmuriendo\b|\bmortandad\b',
     'defunciones mortalidad'),
    (r'\bmataron\b|\basesinad[oa]s?\b|\bhomicidios?\b|\bmuertes?\s+violentas?\b',
     'homicidios muertes violentas'),
    # demografía
    (r'\bvecinos\b|\bhabitantes\b|\bgente\b|\bpersonas?\b|\bcaleños\b',
     'población residentes'),
    (r'\bviej[oa]s?\b|\bancian[oa]s?\b|\btercera\s+edad\b|\babuelos?\b',
     'adultos mayores personas de la tercera edad'),
    (r'\bjóvenes\b|\bchicos?\b|\bpelados?\s+jóvenes\b',
     'jóvenes adolescentes juventud'),
    (r'\bnacimientos?\b|\bnacieron\b|\bnacen\b|\bnacidos?\b',
     'nacimientos nacidos vivos'),
    (r'\bembarazad[oa]s?\b|\bpreñad[oa]s?\b|\bencinta\b',
     'embarazo gestantes'),
    # economía
    (r'\bsin\s+trabajo\b|\bdesemplead[oa]s?\b|\bcesantes?\b',
     'desempleo desocupación tasa'),
    (r'\btrabajos?\b|\btrabajando\b|\bchambas?\b|\bempleos?\b',
     'empleo ocupación mercado laboral'),
    (r'\bpobres?\b|\bplata\b|\bingresos?\b|\bmiseria\b|\bhambre\b',
     'pobreza ingresos necesidades básicas insatisfechas'),
    # educación
    (r'\bcolegios?\b|\bescuelas?\b|\bestudiando\b|\bestudiantes?\b',
     'establecimientos educativos cobertura educación matrícula'),
    (r'\bdeserción\b|\bdejaron\s+de\s+estudiar\b',
     'deserción escolar'),
    # salud
    (r'\benferm[oa]s?\b|\benfermedad\w*\b|\benfermos?\b|\bcovid\b',
     'salud morbilidad enfermedad'),
    (r'\bsuicid\w+\b', 'suicidio mortalidad'),
    # seguridad
    (r'\brobos?\b|\bhurtos?\b|\brobaron\b|\bhurtaron\b',
     'hurtos criminalidad delincuencia'),
    # ambiente
    (r'\bcontaminación\b|\bcontaminad[oa]s?\b|\bpolución\b',
     'contaminación calidad del aire'),
    (r'\binundaciones?\b|\binundó\b|\bríos?\s+desbordados?\b',
     'inundaciones riesgo emergencias'),
]


def expandir_consulta_estadistica(consulta):
    """Expande una consulta coloquial con términos estadísticos antes
    de embedirla o buscarla por texto. Los términos originales se
    conservan para no perder la señal original."""
    extras = []
    for patron, expansion in _SINONIMOS:
        if re.search(patron, consulta, re.IGNORECASE):
            extras.append(expansion)
    return ' '.join([consulta] + extras) if extras else consulta


class SemanticSearch:
    def __init__(self):
        # Singleton: reutiliza el modelo ya cargado en el proceso
        self.embedding_service = get_embedding_service()
    
    def buscar_similar(self, consulta, tipo_doc=None, top_k=5, umbral=0.6, referencia_ids=None):
        """Busca documentos similares a la consulta
        
        Args:
            consulta: Texto de búsqueda
            tipo_doc: Tipo de documento (ej: 'indicador')
            top_k: Número máximo de resultados
            umbral: Umbral mínimo de similitud (0-1)
            referencia_ids: Lista de IDs de referencia para filtrar (NUEVO)
        """
        try:
            # Embedding sobre la consulta expandida: la jerga coloquial
            # se traduce a vocabulario estadístico ('niños muertos' →
            # '… defunciones mortalidad') sin perder los términos originales
            consulta_busqueda = expandir_consulta_estadistica(consulta)
            query_embedding = self.embedding_service.get_embedding(
                consulta_busqueda)
            
            # Usar el ORM de Django para la consulta
            from .models import DocumentoVector
            from django.db.models import Q
            
            # Crear la consulta base
            query = DocumentoVector.objects.annotate(
                distancia=CosineDistance('embedding', query_embedding)
            ).order_by('distancia')
            
            # Filtrar por tipo si se especifica
            if tipo_doc:
                query = query.filter(tipo=tipo_doc)
            
            # NUEVO: Filtrar por IDs de referencia si se especifica
            if referencia_ids is not None and len(referencia_ids) > 0:
                query = query.filter(referencia_id__in=referencia_ids)
            
            # Limitar resultados
            resultados_db = query[:top_k]
            
            # Formatear resultados
            resultados = []
            for doc in resultados_db:
                similitud = 1 - float(doc.distancia)
                if similitud >= umbral:
                    resultados.append({
                        'id': doc.id,
                        'tipo': doc.tipo,
                        'referencia_id': doc.referencia_id,
                        'contenido': doc.contenido[:200] + '...' if len(doc.contenido) > 200 else doc.contenido,
                        'similitud': round(similitud, 4),
                        'metadata': doc.metadata or {}
                    })
            
            return resultados
            
        except Exception as e:
            import traceback
            traceback.print_exc()
            return []

            