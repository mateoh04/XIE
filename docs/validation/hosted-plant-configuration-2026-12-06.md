# Validación alojada de la configuración PTAP

El responsable comunicó la siguiente validación física inicial en PC e iPhone el 6 de diciembre de 2026.

| Comprobación comunicada | Resultado |
| --- | --- |
| Despliegue | Coincidieron las ocho migraciones locales y remotas. Se hizo un respaldo preventivo de los esquemas de aplicación. |
| Datos iniciales | Se conservaron 9 registros, 36 mediciones, 12 revisiones y 12 acuses. |
| Acceso | Se verificaron los permisos RPC y la ausencia de acceso directo de usuarios ordinarios al esquema privado. Solo Frailejón 1 tenía permiso de edición. |
| Configuración y consulta | Frailejón 1 creó Temperatura del agua. Frailejón 2 recibió el catálogo en iPhone y quedó sin permiso de edición. |
| Recuperación | Se registraron 18 °C offline. Desde PC se cambió la unidad a °F. Se detectó el conflicto y se recuperó manualmente con una lectura de 64,4 °F. El historial local conservó la intención original. |
| Conteos finales | 10 registros, 41 mediciones, 13 revisiones, 13 acuses, 1 operación retirada y 2 cambios de configuración. |
| Informes | Se exportaron PDF resumido, PDF detallado y Excel. |

La verificación automatizada de TASK-005.2 cubrió el retiro concurrente, las políticas de acceso, los RPC y la regresión autenticada en Supabase efímero. Fue una ejecución distinta de las pruebas físicas comunicadas. [GitHub Actions de TASK-005.2](https://github.com/mateoh04/XIE/actions/runs/47603379150)

Siguen pendientes de prueba física una interrupción después del retiro remoto, la recuperación de cadenas con múltiples pendientes y cambios de obligatoriedad. BUG-002 sigue abierto para las condiciones de continuidad de acceso en iOS que aún no se han probado. [Registro de incidencias](../known-issues.md)
