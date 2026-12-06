# Modelo de datos local

La demostración conserva `xie`. Los espacios autenticados almacenan una fila AES-GCM por usuario y organización en `xie-protected`, con contador de revisión del sobre y esquema explícito. Sus tablas de operación existen en memoria mientras la bóveda está abierta. Las revisiones autenticadas atribuyen el cambio al UUID del usuario del espacio. [Persistencia protegida](local-workspace.md)

El transporte remoto usa un contrato separado de IndexedDB. PostgreSQL identifica registros, mediciones y revisiones por organización y UUID, y almacena los acuses en `applied_operations`. [Modelo de transporte](sync-protocol.md)

PostgreSQL almacena documentos por organización y UUID en `xie_docs`, con metadatos versionados, contenido binario separado y revisiones auditadas. La bóveda reutiliza `metadata` para el catálogo, copias expresas y una solicitud incierta. [Modelo documental](document-management.md)

Las actividades administrativas y sus revisiones residen en `xie_calendar`. La fecha es civil y los UUID relacionan organización, acueducto, planta y documento. La bóveda usa una entrada de metadatos para el catálogo y la solicitud pendiente. Los vencimientos se derivan del catálogo documental. [Calendario de obligaciones](obligations-calendar.md)

PostgreSQL distingue la versión del catálogo por PTAP de la versión semántica de cada parámetro. El historial administrativo y los acuses de configuración residen fuera del esquema público. [Configuración PTAP](plant-configuration.md)

Dexie administra el esquema versionado de IndexedDB. La versión 1 tiene las siguientes tablas.

| Tabla | Contenido e índices |
| --- | --- |
| organizations | Organización y marca de demostración |
| aqueducts | Acueducto, ubicación e índice por organización |
| plants | Planta e índice por acueducto |
| plantParameters | Configuración por planta, orden, estado, obligatoriedad, unidad, versión y producto sugerido |
| operationLogs | Datos de operación, procedencia ficticia, versión e índices por organización, planta y planta con fecha |
| measurements | Lecturas por registro y clave única de registro y parámetro |
| logRevisions | Instantánea completa, autor declarado, motivo y clave única de registro y versión |
| outbox | Operaciones por entidad y estado por organización, con unicidad por entidad y versión de destino |
| metadata | Marcador de inicialización |
| drafts | Borradores por planta para nuevas entradas y por registro para correcciones |

Los UUID se generan localmente. La demostración se inicializa en una transacción con un marcador único. Las fechas se guardan en ISO 8601 UTC. La interfaz presenta es-CO y usa America/Bogota. La fecha de operación se deriva de los campos de fecha y hora en Bogotá, separada de las marcas de creación y modificación.

La lectura vacía se representa mediante la ausencia de una fila. El cero es un valor válido. El separador decimal acepta coma o punto sin agrupación de miles. IndexedDB guarda números finitos de doble precisión. La medición conserva el código, etiqueta, unidad y versión del parámetro. Una corrección reutiliza esa representación cuando ya existe una lectura del parámetro, incluso si se desactivó el parámetro después. La configuración activa rige las lecturas nuevas y los campos obligatorios.

La primera versión del agregado es 1. Cada corrección exige la versión local esperada e incrementa el valor una vez. Se agrega una revisión con el estado resultante y se conservan las revisiones anteriores. El identificador del registro y los identificadores de las mediciones conservadas permanecen estables. El guardado retira el borrador en la misma transacción si coincide con la edición que originó el guardado.

## Sincronización de TASK-003.3

El formato protegido 2 guarda cursores, acuses, reintentos, revisiones remotas y conflictos. Mantiene la lectura de formato 1. [Migración y diario](sync-engine.md)

**syncConflictArchive** pertenece al formato 3 de la bóveda autenticada. Conserva la revisión del conflicto, el agregado local y remoto, las revisiones y operaciones inmutables, el borrador obsoleto, el gestor, el motivo, la decisión y sus vínculos con las operaciones sustituidas y nuevas. Las revisiones archivadas quedan separadas de las versiones autorizadas aunque tengan el mismo número.
