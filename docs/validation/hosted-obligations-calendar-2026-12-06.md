# Validación física inicial del calendario de obligaciones

Registro de las comprobaciones de TASK-008 comunicadas por el responsable del proyecto el 6 de diciembre de 2026.

## Despliegue

- PR #18, commit `7a6a8cfd62865c00bc31d4afbd80a920fbc8e030`. Ambos trabajos de CI aprobaron, incluidas 71 pruebas de Vitest. El responsable informó que Vercel Preview aprobó. [PR #18](https://github.com/mateoh04/XIE/pull/18) · [CI 47702959998](https://github.com/mateoh04/XIE/actions/runs/47702959998)
- El respaldo preventivo `XIE_pre_TASK008_20261206_163243.dump` incluyó los esquemas `public`, `xie_sync` y `xie_docs`. Se informó un tamaño de 158488 bytes, 227 entradas de catálogo y código de salida 0. La restauración completa queda sin probar.
- Se aplicó la migración `20261206001000_activities.sql` y se comunicó la coincidencia de las diez migraciones locales y remotas.

## Comprobaciones SQL alojadas

Los conteos corresponden al momento posterior a la migración y anterior a la creación de actividades.

| Entidad | Conteo |
| --- | ---: |
| Organizaciones | 2 |
| Membresías | 3 |
| Registros operativos | 11 |
| Mediciones | 46 |
| Revisiones operativas | 14 |
| Acuses | 14 |
| Parámetros | 7 |
| Operaciones retiradas | 1 |
| Cambios de configuración | 2 |
| Documentos | 1 |
| Archivos | 1 |
| Revisiones documentales | 6 |
| Actividades | 0 |
| Revisiones de actividades | 0 |

Las consultas confirmaron RLS activo en `xie_calendar.activities` y `xie_calendar.revisions`. El RPC `manage_organization_activity` pertenece a `xie_calendar_writer`, usa `SECURITY DEFINER` y admite la ejecución por `authenticated`, con denegación a `anon`. Ambos roles carecen de acceso directo al esquema y de permisos de lectura y escritura sobre sus tablas. Los conteos finales de todas las tablas después de crear las actividades quedan sin verificar.

## Validación física comunicada

El vencimiento del informe PTAP activo v6 apareció automáticamente el 31/12/2026 y se pudo abrir su documento original desde el calendario. Se crearon cuatro actividades internas ficticias.

| Actividad | Fecha límite |
| --- | --- |
| Revisar inventario de equipos | 05/12/2026 |
| Inspeccionar filtros | 06/12/2026 |
| Preparar informe mensual | 10/12/2026 |
| Reunión administrativa | 20/12/2026 |

Se observaron cinco pendientes, una vencida, una próxima a vencer y cero completadas. Frailejón 2 consultó los cinco eventos. El responsable confirmó la consulta offline en iPhone tras cerrar y reabrir XIE y desbloquear la bóveda. La navegación, los filtros y los detalles siguieron disponibles sin conexión, con la creación y la modificación deshabilitadas. También comunicó un resultado satisfactorio de aislamiento desde Los Arrayanes.

Los conteos, los permisos y la secuencia de revisiones tienen respaldo en las consultas SQL comunicadas. Las comprobaciones de interfaz y dispositivo se consignan como observaciones del responsable. El material recibido para este registro no identifica qué comprobaciones individuales tienen captura y cuáles se confirmaron solo verbalmente. Las capturas originales y el respaldo no forman parte de este informe. Las pruebas de CI se ejecutaron por separado en Supabase efímero.

## Auditoría del ciclo de vida

La actividad **Revisar inventario de equipos**, UUID `5438f87e-031f-4e64-9e39-55ec4ed777bb`, registró estos cambios el 6 de diciembre de 2026, hora de Bogotá.

| Revisión | Hora | Acción | Estado |
| --- | --- | --- | --- |
| v1 | 16:45:44 | Creación | `pending` |
| v2 | 16:56:43 | Finalización | `completed` |
| v3 | 16:56:48 | Reapertura | `pending` |
| v4 | 16:56:53 | Archivado | `archived` |
| v5 | 16:57:09 | Restauración | `pending` |

Las cinco revisiones conservaron UUID, acueducto, planta y fecha límite del 05/12/2026. Solo v2 registró fecha de finalización, `2026-12-06T21:56:43.589807+00:00`.

## Mejoras pendientes de TASK-012

- Añadir indicadores de color y texto según el estado, sin depender exclusivamente del color.
- Añadir un contador **Vence hoy**.
- Separar los botones **Hoy** y **Ver todo el mes**.
- Presentar un resumen accesible de actividades vencidas de meses anteriores.
- Mostrar versión, creación y última actualización en el detalle.
- Cambiar **Ver detalle** por **Ocultar detalle** al expandir.

## Límites de la validación

Las fechas y las actividades son ficticias y carecen de carácter normativo. Las escrituras remotas requieren conexión. Se mantienen los límites provisionales de 500 actividades por organización y 1 MiB de almacenamiento local. El calendario carece de notificaciones automáticas. La validación inicial deja fuera una auditoría exhaustiva de seguridad y pruebas con gestores reales. BUG-002 sigue abierto. [Guía del calendario](../obligations-calendar.md) · [Registro de incidencias](../known-issues.md)
