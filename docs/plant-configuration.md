# Configuración versionada de parámetros PTAP

TASK-005.1 introduce el backend en `20261205000600_plant_parameter_configuration.sql`. Reutiliza `plant_parameters`, agrega `plants.parameter_config_version` y guarda acuses e historial en `xie_sync.parameter_config_requests`. La línea base es la versión 1 de cada PTAP. La migración conserva las filas, versiones individuales y mediciones existentes. La línea base tiene su primera instantánea explícita cuando se registra un cambio efectivo, sin atribución histórica retrospectiva.

## Permisos efectivos

| Identidad | Consultar catálogo e historial | Ejecutar cambios | Escribir directamente |
| --- | --- | --- | --- |
| Anónimo o cuenta ajena | Denegado | Denegado | Denegado |
| Gestor activo de la organización | Sí | Solo con `can_manage_parameters` | Denegado |
| Gestor inactivo | Denegado | Denegado | Denegado |
| Administrador de confianza | Según su acceso administrativo | Asigna o revoca la capacidad | Usa privilegios administrativos controlados |

La capacidad nace en `false`, también en membresías heredadas. El rol de aplicación sigue siendo gestor. El rol interno `xie_parameter_writer` carece de inicio de sesión, herencia y BYPASSRLS. Es propietario de los tres RPC públicos, con `search_path` vacío, referencias calificadas y ejecución concedida a `authenticated`. El acceso a la identidad se limita a `xie_sync.actor()`. El permiso columnar de actualización de membresía permite tomar el bloqueo, mientras que la política RLS impide modificar la fila. Para parámetros, el rol puede insertar y actualizar solo metadatos y versión. La auditoría tiene RLS y permisos internos de inserción y lectura. `xie_sync_writer` conserva sus permisos.

## Contrato v1

`apply_plant_parameter_config(request jsonb)` exige `protocolVersion` igual a 1, UUID canónicos `requestId`, `organizationId` y `plantId`, `expectedVersion` positiva, `reason` y `changes`. Cada cambio lleva `action` (`create` o `update`), `id`, `code`, `label`, `unit`, `required`, `active`, `displayOrder` y `productName` como texto o nulo. Una actualización describe la configuración completa del parámetro y debe conservar su identidad y código. El actor proviene de la sesión.

El lote contiene entre 1 y 50 cambios y el JSONB ocupa hasta 64 KiB. La planta admite hasta 256 parámetros. Los códigos usan minúsculas ASCII, números y guion bajo, empiezan con letra y tienen hasta 100 caracteres. Etiqueta y producto admiten hasta 300 caracteres, unidad hasta 100 y motivo hasta 1.000. La unidad vacía representa un parámetro adimensional. El orden es entero entre 0 y 9.999. Se recorta espacio ASCII en los extremos y el producto vacío equivale a nulo. Las reglas estructurales se comparten con el esquema Zod en `src/domain/plant-configuration.ts`; el tamaño JSONB y las relaciones se verifican en PostgreSQL.

| Resultado | Significado |
| --- | --- |
| `applied` | `requestId`, `version` resultante y `changed`. Un no-op conserva la versión y devuelve `changed: false`. |
| `already_applied` | Mismo resultado confirmado para el mismo actor, ámbito y huella. |
| `conflict` | Incluye la versión actual. Consulta el catálogo y revisa la intención antes de crear otra solicitud. |
| `validation_error` | `invalid_request` o `request_id_reused`. |
| `forbidden` | Falta de autorización o ámbito inaccesible. |

`read_plant_parameter_config(organization, plant)` devuelve `version`, `canManage` y todos los parámetros, activos e inactivos, ordenados por orden e identificador. La versión y el catálogo se leen con una instantánea de sentencia. `read_plant_parameter_revisions(organization, plant, after_version)` devuelve hasta diez revisiones de cambios en orden ascendente. Usa 1 para la primera página y la última versión recibida para continuar. Devuelve el actor, tiempo de servidor, motivo, UUID de solicitud, versiones anterior y posterior e instantáneas completas. Los acuses sin cambios y las huellas quedan fuera de la lectura.

## Versiones, atomicidad e idempotencia

El catálogo aumenta una vez por lote efectivo. El parámetro aumenta una vez si cambia etiqueta, unidad o producto sugerido, incluso cuando el lote también cambia orden, obligatoriedad o estado activo. Los cambios exclusivamente de estos últimos campos solo aumentan la versión del catálogo. Un parámetro nuevo nace en versión 1. Las lecturas guardadas conservan su valor y representación.

El RPC toma `FOR SHARE` en la membresía, un bloqueo consultivo por solicitud y `FOR UPDATE` en la planta. El último bloqueo es el mismo que toma `apply_operation_log` antes de validar parámetros. Los flujos comparten el orden membresía → planta → parámetros. Configuración agrega su bloqueo de solicitud antes de planta y el RPC operativo mantiene los suyos por entidad. Tras autorizar y bloquear, se compara la versión y se valida el lote. Catálogo, versión y auditoría se confirman en una transacción. Los errores de integridad revierten el lote.

La huella SHA-256 cubre el JSONB con textos recortados, enteros normalizados y cambios ordenados por UUID. El reintento vuelve a verificar membresía, capacidad y planta antes de leer el recibo. Los reintentos de no-op también conservan su resultado. Una versión esperada vencida genera conflicto y una reutilización con otra huella falla.

## Operaciones offline y TASK-005.2

El RPC operativo conserva su contrato. Una creación offline con unidad, etiqueta o versión anterior, o con una lectura ahora inactiva, puede devolver `configuration_conflict/unverified_parameter_version`. Un requisito nuevo puede devolver `validation_error/required_measurement_missing` para creaciones y correcciones. Una corrección histórica puede conservar una lectura que coincide con la instantánea aceptada en el agregado vigente mientras satisfaga las demás reglas. La lectura conserva unidad, versión y valor. `dosage` mantiene la exigencia del producto realmente usado, separado de la sugerencia.

Una creación rechazada todavía carece de versión remota y el flujo actual de resolución entre versiones no la puede recuperar. TASK-005.2 debe recuperar primero un posible acuse por el UUID original, preservar la revisión y solicitud cifradas, comparar catálogo local y remoto versionado y pedir una decisión explícita por lectura incompatible. Unidades distintas requieren una nueva lectura declarada o retiro explícito si es opcional. Crear una solicitud con nuevo UUID solo después de una decisión trazable y conservar el historial de la intención original. Para evitar obligaciones retroactivas, TASK-005.2 debe introducir una regla contractual que valide las correcciones contra los requisitos registrados para la operación original, con tratamiento explícito de filas anteriores a la línea base. Debe actualizar la descarga local a la lectura consistente y probar la transición junto con el servidor.

## Activación futura

Validar primero en Supabase efímero. Tras implementar TASK-005.2 y obtener autorización, revisar las migraciones con `supabase db push --linked --dry-run` contra el proyecto confirmado. Aplicar la migración en una ventana acordada, verificar propietarios, políticas, RPC y datos conservados y mantener todas las capacidades desactivadas hasta validar recuperación e interfaz. La asignación futura debe hacerse desde un canal administrativo autenticado, con registro del motivo y verificación de la organización, gestor activo y ambiente. TASK-005.1 mantiene apagada la configuración personalizada en el proyecto alojado.
