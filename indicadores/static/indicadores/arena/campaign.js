/* CAMPAÑA · LA OPERACIÓN ESTADÍSTICA
 * Un solo caso de principio a fin: «¿Cómo llegan a estudiar los jóvenes
 * de Cali?». Las 8 etapas del ciclo son 8 misiones encadenadas: lo que
 * se hace mal en una etapa se paga en las siguientes (calidad acumulada)
 * y vuelve como hallazgo en la Evaluación.
 * Cada etapa declara: pregunta guía, briefing, la idea que enseña y el
 * cierre que se muestra al terminar. */

export const CASO = {
    titulo: 'Operación Ruta Joven',
    pregunta: '¿Cómo llegan a estudiar los jóvenes de Cali?',
    rol: 'Tu rol: oficial de la Oficina de Operaciones Estadísticas del SIIED.',
    intro: 'La Alcaldía quiere mejorar el transporte para estudiantes de 14 a 19 años, pero nadie sabe con certeza cómo se mueven. Te toca producir ese dato, de la primera pregunta al informe final.',
};

export const ETAPAS = [
    {
        id: 'deteccion', mapa: 'barrio', mision: 'deteccion', icon: '📡',
        etapa: 'Detección de necesidades',
        pregunta: '¿Qué hace falta saber de verdad?',
        lore: 'La Alcaldía encargó medir cómo llegan a estudiar los jóvenes de Cali. Antes de diseñar nada hay que escuchar el barrio: cada actor pide algo distinto y no todo es una necesidad de información — hay peticiones ya resueltas y opiniones disfrazadas de datos.',
        encargo: 'Recorre el barrio y escucha a cada actor (mantén E). Para cada uno decide con 1 o 2 si pide un dato nuevo, algo que ya existe o solo una opinión.',
        aprende: 'Una operación nace de una necesidad real. Antes de producir un dato se revisa si ya existe.',
        nota: 'Mantén E para escuchar a cada actor. Luego responde con 1 o 2.',
        cierre: 'Descartaste lo que ya existía y lo que era opinión. Quedó una necesidad clara: cómo llegan a estudiar los jóvenes.',
    },
    {
        id: 'diseno', mapa: 'arena', mision: 'diseno', icon: '📐',
        etapa: 'Diseño',
        pregunta: '¿Cómo se mide sin hacer trampa?',
        lore: 'Aprobada la necesidad, toca diseñar la medición: universo, muestra, preguntas y periodicidad. Sobre la mesa hay dos propuestas por pieza; una sirve y la otra introduce un sesgo silencioso que contaminaría toda la operación.',
        encargo: 'Lleva a la mesa de diseño solo la propuesta correcta de cada pieza. Lee la etiqueta antes de recogerla: la sesgada despierta SESGO.',
        aprende: 'El sesgo se cuela en el diseño: a quién preguntas y cómo preguntas decide qué respuesta obtienes.',
        nota: 'Lee la etiqueta de cada pieza antes de recogerla. La equivocada despierta SESGO.',
        cierre: 'Tu diseño define universo, muestra, pregunta, variable y periodicidad. Cada pieza sesgada que dejaste pasar seguirá contigo.',
    },
    {
        id: 'construccion', mapa: 'torres', mision: 'construccion', icon: '🛠️',
        etapa: 'Construcción',
        pregunta: '¿Funciona antes de salir a la calle?',
        lore: 'Con el diseño aprobado se construye el instrumento: el aplicativo de captura. Nadie sale a terreno con un instrumento sin probar — un piloto barato hoy evita miles de encuestas rotas mañana.',
        encargo: 'Activa las torres en orden: monta el aplicativo, corre la prueba piloto, corrige las fallas y capacita al equipo de campo.',
        aprende: 'Todo instrumento se prueba en pequeño antes de usarlo en grande. La prueba piloto encuentra los errores cuando aún son baratos.',
        nota: 'El orden importa: aplicativo, piloto, correcciones, capacitación.',
        cierre: 'El piloto destapó preguntas confusas y saltos rotos. Corregidos a tiempo, no dañarán miles de encuestas.',
    },
    {
        id: 'recoleccion', mapa: 'barrio', mision: 'recoleccion', icon: '🧾',
        etapa: 'Recolección',
        pregunta: '¿A quién le pregunto?',
        lore: 'El sorteo ya definió la muestra: solo las casas marcadas en azul responden por todos. En la noche del barrio aparecen encuestas fáciles fuera de muestra; cada atajo que tomes representa de más a unos y borra a otros.',
        encargo: 'Encuesta solo las casas AZULES; donde no abren, insiste con E. Evita las NARANJAS: son atajos que restan calidad a la operación.',
        aprende: 'Preguntarle al que queda cerca es más fácil pero sesga el resultado. La muestra se respeta, y la no respuesta se insiste.',
        nota: 'AZUL = muestra. NARANJA = atajo fuera de muestra (resta calidad). Donde no abren, mantén E.',
        cierre: 'Cubriste la muestra sorteada. Cada atajo que tomaste representó de más a un grupo y de menos a otro.',
    },
    {
        id: 'procesamiento', mapa: 'pila', mision: 'procesamiento', icon: '⚙️',
        etapa: 'Procesamiento',
        pregunta: '¿Qué se limpia y qué se respeta?',
        lore: 'Las encuestas llegaron con ruido: campos vacíos, duplicados y formatos rotos. Depurar es reparar errores, nunca borrar respuestas incómodas — algunos casos raros, como quien viaja dos horas para estudiar, son verdad.',
        encargo: 'Escanea los registros ROJOS para normalizarlos. No toques los VERDES y decide con criterio cada caso AMARILLO atípico.',
        aprende: 'Depurar es corregir errores, no borrar lo que incomoda. Un dato raro puede ser verdadero.',
        nota: 'ROJO = error, se escanea. VERDE = válido, no se toca. AMARILLO = atípico, decide.',
        cierre: 'La base quedó limpia sin perder a los casos raros pero reales, como quien viaja dos horas para estudiar.',
    },
    {
        id: 'analisis', mapa: 'pila', mision: 'analisis', icon: '📊',
        etapa: 'Análisis',
        pregunta: '¿Qué dicen los datos y qué no dicen?',
        lore: 'La base limpia por fin responde la pregunta: ¿cómo llegan a estudiar? Cada respuesta cuenta un modo de transporte, y solo el orden correcto de los datos revela la gráfica que el Distrito espera.',
        encargo: 'Clasifica cada respuesta en la torre de su color hasta levantar la gráfica completa, y responde las lecturas finales con cuidado.',
        aprende: 'Analizar es ordenar datos hasta que respondan la pregunta, sin concluir más de lo que muestran.',
        nota: 'Una respuesta a la vez, a la torre de su color. Al final hay preguntas de lectura.',
        cierre: 'Construiste la gráfica con tus manos y la leíste sin exagerar: los datos describen, no explican solos el porqué.',
    },
    {
        id: 'difusion', mapa: 'barrio', mision: 'difusion', icon: '📰',
        etapa: 'Difusión',
        pregunta: '¿Cómo se cuenta y a quién?',
        lore: 'El informe está listo, pero un dato que no llega no existe. Cada canal —prensa, técnico y comunidad— pide un producto distinto, mientras la desinformación corre para adelantarse al dato real.',
        encargo: 'En cada canal elige el producto adecuado con 1 o 2, y escanea los FAKE-NEWS antes de que se propaguen.',
        aprende: 'Un dato que no se entiende o no llega a tiempo no sirve. Y nunca se publica quién respondió.',
        nota: 'En cada canal eliges el producto con 1 o 2. Los FAKE-NEWS se escanean.',
        cierre: 'Publicaste un producto para cada público y protegiste la identidad de quienes respondieron.',
    },
    {
        id: 'evaluacion', mapa: 'arena', mision: 'evaluacion', icon: '🔍',
        etapa: 'Evaluación',
        pregunta: '¿Qué haríamos mejor la próxima vez?',
        lore: 'Terminada la operación, la revisión externa examina todo el ciclo. Cada error que dejaste pasar en las etapas vuelve aquí como hallazgo: se reconocen, no se esconden.',
        encargo: 'Resuelve cada hallazgo que reaparezca y arma el plan de mejora para la próxima medición de Ruta Joven.',
        aprende: 'Evaluar no es castigar: es encontrar qué mejorar. El ciclo termina donde empieza el siguiente.',
        nota: 'Entre menos errores acumulaste, menos hallazgos enfrentas.',
        cierre: 'Cerraste el ciclo con un plan de mejora. La próxima medición de Ruta Joven empezará mejor que esta.',
    },
];
