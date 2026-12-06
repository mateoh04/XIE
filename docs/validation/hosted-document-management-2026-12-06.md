# Validación inicial de la gestión documental alojada

El responsable del proyecto comunicó las comprobaciones de despliegue, SQL y uso físico del 6 de diciembre de 2026. Las ejecuciones de CI corresponden a un entorno efímero separado.

## Despliegue

| Entrega | Commit | Evidencia automatizada |
| --- | --- | --- |
| Gestión documental, PR #15 | `838a9091a517b6ab4422e960dfb465b89bc82e20` | Ambos trabajos aprobados. [PR #15](https://github.com/mateoh04/XIE/pull/15) · [CI 47680096144](https://github.com/mateoh04/XIE/actions/runs/47680096144) |
| Corrección de BUG-003, PR #16 | `9fc287bf947405c4265bf999741a7f6228399fc9` | Ambos trabajos aprobados. [PR #16](https://github.com/mateoh04/XIE/pull/16) · [CI 47684253830](https://github.com/mateoh04/XIE/actions/runs/47684253830) |

Se informó la creación del respaldo preventivo `XIE_pre_TASK007_20261206_124753.dump`, de 122403 bytes y 194 entradas de catálogo, con código de salida 0. La restauración completa del respaldo queda sin probar. La migración `20261206000900_documents.sql` se aplicó satisfactoriamente y se comunicó la coincidencia de las nueve migraciones locales y remotas.

## Comprobaciones SQL alojadas

Los conteos se tomaron después de la migración y antes de la primera carga documental.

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
| Documentos | 0 |
| Archivos documentales | 0 |
| Revisiones documentales | 0 |

Se informó RLS activo en las tres tablas de `xie_docs`. El RPC `manage_organization_document` pertenece a `xie_document_writer`, se ejecuta con `SECURITY DEFINER` y permite ejecución a `authenticated`, con denegación a `anon`. Ambos roles carecen de acceso directo al esquema y de permisos directos de lectura y escritura sobre las tres tablas privadas.

Las pruebas de aislamiento mediante RPC, incluidas las denegaciones y las comprobaciones entre organizaciones, corrieron con cuentas ficticias en Supabase efímero. Son evidencia automatizada distinta de las comprobaciones SQL de permisos en el entorno alojado. [CI de TASK-007](https://github.com/mateoh04/XIE/actions/runs/47680096144)

## Validación física comunicada

- Desde el computador se cargó un PDF provisional generado por XIE con datos ficticios. Se clasificó como **Informes operativos** y se asoció al acueducto y la PTAP El Frailejón.
- Un segundo gestor consultó y buscó el documento en iPhone y guardó expresamente una copia cifrada. Tras cerrar y reabrir XIE en modo avión, pudo desbloquear el espacio local, consultar el catálogo persistido, descargar y abrir el PDF de cuatro páginas sin conexión.
- Al liberar la copia estando offline, el documento remoto se conservó y la acción de descarga quedó deshabilitada.
- Se comprobó la edición de metadatos, el archivado, el filtrado y la restauración.
- Desde Los Arrayanes, con la búsqueda vacía y todos los filtros sin restringir, el listado apareció vacío.
- Las seis tarjetas de categorías se distribuyeron en dos columnas en iPhone.

## BUG-003 y auditoría del documento

La regresión de frontend reprodujo la pérdida de la planta al editar solo el título. El selector sin control por estado se montaba con `defaultValue` antes de que el catálogo entregara las opciones. El formulario corregido mantiene ambos vínculos con estado controlado y espera la carga del catálogo para permitir el guardado.

El responsable comunicó la siguiente secuencia para el documento `7cee69a1-a140-49f5-ad38-6a2d363e633c`.

| Revisión | Resultado comunicado |
| --- | --- |
| v1 | Creación con planta asociada y estado activo. |
| v2 | Edición del título con pérdida involuntaria de la planta. |
| v3 | Archivado con planta nula. |
| v4 | Reparación manual de la asociación y restauración. |
| v5 | Edición del título y archivado en una sola operación, con la planta conservada. |
| v6 | Restauración, con la planta conservada y estado activo. |

Las seis revisiones conservaron el UUID, el acueducto y la huella SHA-256 registrada `fbf10c412b5e4c2b50b1a78e456c3065f52dec0ac94230aa7bff2eed45b8f2cb`. La evidencia corresponde a la huella del historial. El recálculo mediante SQL de la huella del binario alojado queda sin verificar.

BUG-003 queda corregido con regresiones automatizadas y validación física satisfactoria del flujo probado. Las revisiones históricas se conservaron. [Registro de incidencias](../known-issues.md)

## Estado final y límites

El documento quedó activo en v6, asociado correctamente a El Frailejón y con vencimiento ficticio el 31 de diciembre de 2026. La fecha queda como dato de prueba de TASK-008 y carece de carácter normativo.

Las cargas y modificaciones requieren conexión. Las copias offline se guardan por solicitud expresa, las cuotas son provisionales, los informes se cargan manualmente y las comprobaciones de archivo son básicas, sin antivirus. BUG-002 sigue abierto. [Guía documental](../document-management.md) · [Incidencias](../known-issues.md)

El alcance corresponde a una validación inicial del flujo comunicado. Quedan fuera de su cobertura una auditoría exhaustiva de seguridad, la validación completa de iOS y las pruebas con gestores reales. Este registro textual no incluye copias del respaldo, el PDF ni las capturas originales.
