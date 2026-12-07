# Validación física inicial de Orientación

TASK-009 se implementó y desplegó tras la fusión del PR #20. La versión validada corresponde al commit `ea2c596e3fdd1fbfb08adbaf5fa064ecdcf4a2ff`. Los dos trabajos de CI aprobaron para ese commit. [PR #20](https://github.com/mateoh04/XIE/pull/20) · [GitHub Actions 47729487654](https://github.com/mateoh04/XIE/actions/runs/47729487654)

## Comprobaciones comunicadas

El responsable del proyecto comunicó un resultado satisfactorio en las ocho comprobaciones de la validación física inicial del 6 de diciembre de 2026.

| Comprobación | Resultado comunicado |
| --- | --- |
| Biblioteca | Consulta de las guías disponibles. |
| Búsqueda | Consulta de guías mediante términos de búsqueda. |
| Filtros | Filtrado de la biblioteca por categoría. |
| Diagnóstico | Uso del diagnóstico orientativo. |
| Fuentes | Consulta de las referencias de las guías. |
| Integración documental | Acceso a Documentos desde Orientación. |
| Preparación manual de actividades | Apertura y uso del flujo de preparación de una actividad. |
| Consulta y restricciones offline en iPhone | Consulta de Orientación sin conexión y funcionamiento de las restricciones aplicables al flujo de actividades. |

## Mejora visual pendiente de TASK-012

En iPhone, las casillas se superponen con la numeración de los pasos de preparación y se desalinean cuando el texto ocupa varias líneas. La incidencia es visual y el responsable no comunicó fallos funcionales.

La propuesta para TASK-012 es usar una fila por paso, con casilla, numeración y texto alineados, y un contador de progreso temporal.

## Alcance y limitaciones

El catálogo tiene carácter orientativo. La vigencia y aplicabilidad de sus referencias deben comprobarse antes de usarlas para una decisión. Las actividades se preparan manualmente, con una fecha introducida y confirmada por el usuario. Esta validación inicial recoge las comprobaciones comunicadas por el responsable y queda pendiente la validación con gestores reales. BUG-002 sigue abierto. [Alcance del catálogo](../administrative-guidance.md) · [Incidencias](../known-issues.md)
