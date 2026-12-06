# Informes internos de operación PTAP

## Uso y alcance

Abre **Informes** y selecciona el acueducto, la PTAP y el periodo de operación. Los atajos cubren hoy, los últimos siete días, el mes actual y el anterior. Los extremos incluyen días completos en `America/Bogota`. Las cantidades de estados corresponden a todo el periodo. El recuento de registros y mediciones incluidos corresponde a las tablas exportadas.

En el espacio autenticado, las tablas incluyen registros confirmados. Puedes incluir pendientes sin conflicto mediante una opción explícita. El documento se marca **PROVISIONAL** cuando contiene esos registros. Los conflictos y demás registros que requieren revisión se excluyen y se contabilizan. Los registros de la demostración son exclusivamente locales y se marcan **DEMO** y ficticios. Un borrador o revisión archivada no se incorpora como operación vigente.

Los resultados reflejan la última información disponible en este dispositivo. Los cambios del servidor aún sin descargar pueden quedar fuera. Los archivos son documentos internos de XIE.

## Arquitectura y formatos

El repositorio reúne catálogo, registros, mediciones y estado de sincronización en una transacción Dexie de solo lectura, acotada a la organización y planta activas. Genera un modelo común para la vista previa y los dos exportadores. La clasificación usa la versión confirmada localmente y exige ausencia de pendientes y revisión para mostrar **Sincronizado**. La exportación vuelve a leer una instantánea al pulsar el botón. El proceso conserva intactos los registros, revisiones, pendientes y cursores.

PDF usa A4 horizontal, tablas con encabezados repetidos y páginas numeradas. El **informe resumido**, predeterminado, muestra cobertura, bitácora consolidada y gráficas de hasta tres grupos con al menos tres lecturas cada uno. El eje indica el orden de operaciones y los puntos aparecen solo cuando hay lecturas. Con muchas columnas, las lecturas se detallan dentro de la fila. El **informe detallado** mantiene los UUID, las mediciones individuales y sus versiones. Los promedios visibles usan hasta dos decimales o notación científica para valores pequeños.

Excel contiene **Resumen**, **Registros**, **Mediciones**, **Estadísticas** y **Bitácora consolidada**. Esta última comparte el agrupamiento del PDF resumido y usa columnas dinámicas. Las hojas incluyen encabezados congelados y filtros. Los valores y versiones son celdas numéricas, y las lecturas ausentes quedan vacías. Las fechas son texto ISO 8601 en hora de Bogotá con zona explícita, por ejemplo `2026-12-01T00:30:12.345-05:00`.

Los mínimos, máximos y promedios se agrupan por código, etiqueta, unidad, versión histórica, producto y punto de muestreo. Las lecturas ausentes no tienen fila y el cero cuenta como lectura. Las estadísticas son descriptivas.

## Protección y disponibilidad

La generación ocurre en un Web Worker del navegador. Vite separa los recursos del exportador y Workbox precachea el worker y sus dependencias. Tras ver **Lista para usar sin conexión**, el usuario puede abrir Informes por primera vez offline y exportar los dos formatos. La prueba E2E verifica la caché real y abre los archivos descargados.

El worker se termina y el archivo preparado se descarta al abandonar el espacio, bloquearlo o cambiar de planta. La generación prepara el archivo en memoria. **Descargar archivo** inicia la descarga desde una segunda acción explícita y solo entonces crea una URL temporal, revocada tras un plazo de entrega. **Compartir archivo** aparece si el navegador admite compartir ese archivo y se ejecuta en el gesto del usuario. Antes de entregar el archivo se comprueba que el espacio siga abierto. Los archivos descargados quedan fuera del cifrado de la bóveda. Los textos de Excel se escriben como cadenas literales, incluidos los que comienzan con `=`, `+`, `-` o `@`.

## Dependencias y límites

jsPDF 4.2.1, jsPDF-AutoTable 5.0.9 y ExcelJS 4.4.0 están fijadas en el lockfile y son MIT. La versión de jsPDF incluye las correcciones publicadas para el método de salida. Se usan tablas de texto y salida binaria de jsPDF y únicamente escritura XLSX en el navegador. `npm audit --omit=dev` registró 10 avisos moderados, frente a los 4 registrados antes de este incremento. Los avisos incluyen cadenas transitivas de ExcelJS y del build PWA relacionadas con `glob`, `minimatch` y `uuid`. La aplicación genera XLSX y no ofrece carga ni procesamiento de planillas externas. Las dependencias quedan sujetas a revisión técnica. [jsPDF](https://github.com/parallax/jsPDF/releases/tag/v4.2.1) · [AutoTable](https://github.com/simonbengtsson/jsPDF-AutoTable) · [ExcelJS](https://github.com/exceljs/exceljs)

Cada consulta admite hasta 500 registros y 5.000 mediciones. El límite por campo es de 25.000 caracteres y el conjunto admite hasta 500.000 caracteres. Al superar un límite, la interfaz pide reducir el periodo o revisar el texto. La preparación inicial requiere descargar además los recursos de exportación. Los límites son preventivos y no equivalen a una medición de capacidad de la bóveda.

Las pruebas automatizadas incluyen datos ficticios, aislamiento, exclusiones, cero, unidades históricas, paginación y lectura posterior de las celdas. Los cambios de TASK-004.1 quedan pendientes de verificación física y en Production. [Lista móvil](mobile-test-checklist.md)

## Validación física inicial de TASK-004

El responsable del proyecto informó el 5 de diciembre de 2026 que generó y abrió PDF y Excel en Windows y en un iPhone, donde actualizó la PWA instalada. Comprobó PDF sin conexión, exclusión predeterminada de pendientes, recuperación offline con frase local, PDF provisional y Excel normal y provisional offline, sincronización posterior y un informe tras sincronizar. Desde Los Arrayanes, la interfaz mantuvo deshabilitadas las exportaciones y el contenido de El Frailejón permaneció aislado. Los archivos ficticios se revisaron durante la validación supervisada. El repositorio conserva este registro documental.

| Momento observado | Registros / mediciones | Estado observado |
| --- | --- | --- |
| Primera exportación | 6 / 24 | 6 sincronizados |
| PDF offline normal | 6 / 24 | 1 pendiente excluido |
| PDF provisional offline | 8 / 32 | 7 sincronizados y 1 pendiente; marca PROVISIONAL en todas las páginas |
| Excel offline normal | 8 / 32 | 1 pendiente excluido |
| Excel provisional offline | 9 / 36 | 1 pendiente incluido |
| PDF final tras sincronizar | 9 / 36 | 9 sincronizados, sin pendientes ni conflictos, 5 páginas y sin marca PROVISIONAL |

El PDF final conservó el primer registro en versión 4 y con **2,9 L/s**, resultado de la resolución previa. Las cifras son observaciones históricas de una validación funcional inicial.

### Seguimiento físico de TASK-004.1

El responsable confirmó desde un iPhone sin conexión la generación del PDF resumido, PDF detallado y Excel de cinco hojas. Los archivos conservaron **9 registros y 36 mediciones**. El resumido ocupó **3 páginas** y el detallado **4**. En ese escenario pudo regresar de los documentos sin iniciar sesión repetidamente. Las comprobaciones restantes de continuidad en iOS siguen abiertas. [BUG-002](known-issues.md#bug-002--continuidad-de-acceso-tras-abrir-un-pdf-en-ios)

## Mediciones reproducibles

Build local en Windows con Node.js 24. El tamaño mide bytes emitidos sin compresión de transporte.

| Elemento | Base `main` | TASK-004 |
| --- | ---: | ---: |
| Total `dist` | 881.575 B | 2.645.734 B |
| JavaScript principal | 825.066 B | 836.600 B |
| Recursos del worker de exportación y dependencias | — | 1.751.796 B |
| Entradas en el precaché | 11 | 19 |

El incremento del precaché es de aproximadamente 1,7 MiB. Los módulos principales de PDF y Excel pesan 419.318 y 938.490 bytes, respectivamente. La aplicación los solicita al worker según el formato elegido. Workbox descarga los recursos necesarios durante la preparación offline.

Medición local de una corrida Vitest con exportadores directos en Node.js 24, concurrente con la regresión. Incluye serialización de archivos y excluye la generación del modelo, arranque del worker, descarga y apertura del archivo.

| Registros / mediciones | PDF | Excel |
| --- | --- | --- |
| 40 / 200 | 958 ms, 16 páginas, 48.161 B | 371 ms, 19.740 B |
| 300 / 1.500 | 3.396 ms, 107 páginas, 314.693 B | 668 ms, 74.823 B |

Para repetir la medida en PowerShell, ejecuta `$env:XIE_REPORT_BENCHMARK='1'` y `npm.cmd test -- tests/operation-report.test.ts --reporter=verbose --silent=false`. Estos resultados corresponden a esa ejecución local. El consumo de memoria y los tiempos en teléfonos físicos quedan por medir.

### Comparación con TASK-004.1

En Windows y Node.js 24, `dist` pasó de **2.645.734 B** a **2.652.240 B**. Workbox mantuvo 19 recursos, de **2.566,68 KiB** a **2.573,04 KiB** de precaché. Se reutilizaron las dependencias existentes.

Con los mismos nueve registros ficticios, el PDF resumido ocupó **2 páginas** y el detallado **3**. El caso de 40 operaciones y 200 mediciones produjo un resumido de **7 páginas** en **93 ms** y Excel en **75 ms**. Con 300 operaciones y 1.500 mediciones, el resumido ocupó **37 páginas** en **384 ms** y Excel tardó **309 ms**. Son mediciones de serialización directa de una corrida local. El historial físico de TASK-004 y las mediciones de Node.js corresponden a conjuntos y condiciones distintos.
