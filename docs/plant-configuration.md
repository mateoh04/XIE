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

El RPC operativo conserva su contrato. Una creación offline con unidad, etiqueta o versión anterior, o con una lectura ahora inactiva, puede devolver `configuration_conflict/unverified_parameter_version`. La falta de una lectura obligatoria puede devolver `validation_error/required_measurement_missing`. Una corrección histórica puede conservar una lectura que coincide con la instantánea aceptada en el agregado vigente mientras satisfaga las demás reglas. La lectura conserva unidad, versión y valor. `dosage` mantiene la exigencia del producto realmente usado, separado de la sugerencia.

### Retiro de solicitudes y recuperación reanudable

La migración `20261205000800_operation_fencing.sql` incorpora `resolve_or_retire_operation_log`. Comparte con `apply_operation_log` la validación, huella canónica y bloqueo de solicitud. Un acuse existente se devuelve sin modificaciones. Si la solicitud no se aplicó, se registra un retiro duradero. Las aplicaciones tardías del mismo UUID y huella reciben el retiro. Otro contenido o actor no puede reutilizarlo. La tabla privada admite lectura e inserción para el rol interno, sin permisos de actualización o borrado. El retiro queda fuera del diario y se distingue de un acuse de aplicación. `recover_operation_log_receipt` conserva su comportamiento de consulta.

En **Revisar conflicto**, compara la intención local con la configuración vigente. Conserva las lecturas compatibles, escribe una nueva medición real para las incompatibles o deja vacías las opcionales. Si no tienes una lectura obligatoria, deja el registro en revisión. La confirmación guarda un plan cifrado con la decisión y las solicitudes originales antes de hablar con el servidor. La recuperación consulta el diario y el catálogo, resuelve todas las solicitudes de la cadena y vuelve a comprobar el registro y el catálogo antes de archivar. Si cambia la comparación, requiere una nueva decisión. Después de una interrupción, **Reanudar recuperación confirmada** vuelve a comprobar y reintenta las mismas solicitudes.

La transacción local final archiva operaciones, revisiones, borrador original, solicitudes y confirmaciones de retiro. Solo sustituye operaciones con retiro verificado y guarda los acuses de las aplicadas cuya revisión aparece en el diario. La nueva intención conserva el identificador del registro y usa nuevos UUID para la solicitud y revisión. La recuperación de una creación sin versión remota genera una creación local nueva con el mismo identificador.

## Activación futura

### Consulta en TASK-005.2

En **Ajustes → Configuración de PTAP**, selecciona la planta para consultar parámetros activos e inactivos, su orden, unidad, obligatoriedad y producto sugerido. El espacio protegido indica la versión de su copia local cuando está disponible. Sin conexión, esa versión puede estar desactualizada. Usa **Sincronizar ahora** para actualizarla. Con conexión y membresía activa como gestor, **Consultar historial de configuración** muestra las revisiones de la organización y sus instantáneas. La demostración permite consultar el catálogo ficticio sin conexión.

Cada instantánea validada incluye la versión y los parámetros de una sola planta. El catálogo completo se guarda mediante la transacción existente de la bóveda, sin extender la autorización offline. Las bóvedas anteriores conservan su estructura y muestran una versión desconocida hasta la siguiente descarga. Solo HTTP 404 con `PGRST202` del RPC de lectura habilita la consulta compatible mediante tablas. Un error de red, autorización o contrato deja intacta la copia local. Las mediciones de registros e informes conservan sus instantáneas.

Para editar, abre **Verificar permiso de edición**. La sesión debe ser de un gestor activo con `can_manage_parameters` y el servidor debe exponer el RPC incorporado con la migración de retiro. Selecciona un parámetro o crea uno, revisa sus campos y escribe el motivo. Si se pierde la respuesta, **Reintentar solicitud de configuración** envía el contenido persistido con el mismo UUID. La edición siguiente espera hasta obtener un resultado verificable y actualizar la copia local. Los catálogos alojados anteriores, la demostración y el acceso offline quedan en modo de consulta.

### Requisitos históricos y borradores

La migración `20261205000700_original_measurement_requirements.sql` fija, al aceptar una creación, los identificadores de parámetros activos y obligatorios bajo el mismo bloqueo de planta del RPC operativo. Las correcciones verifican esa lista original. Los registros anteriores mantienen `NULL`: la política heredada permite corregirlos sin imponer requisitos de presencia que el servidor no puede reconstruir. Las lecturas siguen sujetas a las comprobaciones de identidad, versión y representación.

El cliente descarga esta columna con el acceso de lectura sujeto a RLS y la guarda en la bóveda al completar el diario. Hasta conocer la política autoritativa, una bóveda anterior o un servidor sin la columna usan la validación local anterior. El RPC, el contrato del diario y los acuses conservan su forma.

Al reabrir un borrador desactualizado, el formulario muestra los valores incompatibles con sus unidades originales. La confirmación archiva el borrador y conserva los valores compatibles. Las lecturas incompatibles quedan vacías en el borrador vigente para que el gestor introduzca mediciones reales. Si también cambió el registro, se archiva el borrador y se abre la versión vigente para evitar sobrescribir la corrección concurrente. Una sola transacción conserva el original y actualiza el borrador, verificando el estado del registro, catálogo y borrador.

### Condiciones para habilitar cambios

1. Ejecutar `supabase start` y `npm run test:integration` con usuarios ficticios de dos organizaciones. Comprobar migraciones, privilegios, RLS, solicitudes repetidas, bóvedas existentes y recuperación con uno o varios pendientes.
2. Con autorización de despliegue y el proyecto confirmado, revisar `supabase db push --linked --dry-run`. Aplicar mediante `supabase db push --linked` en la ventana acordada tras revisar la lista de migraciones y preparar un respaldo.
3. Mantener `can_manage_parameters` en `false` mientras se comprueban acceso, migraciones, privacidad, consulta y recuperación física. Después, asignar la capacidad solo mediante un canal administrativo autenticado. Verificar organización, usuario gestor activo y ambiente, registrar el motivo y confirmar el acceso con la cuenta ordinaria.

Las migraciones nuevas requieren autorización antes de aplicarse al entorno alojado.
