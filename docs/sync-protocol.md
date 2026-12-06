# Protocolo de escritura PTAP · versión 1

El RPC `public.apply_operation_log(request jsonb)` aplica un agregado completo en Supabase. La demostración sigue en IndexedDB. El cliente autenticado invoca el RPC y retira pendientes solo tras un acuse durable.

## Solicitud

El contrato TypeScript se define en `src/domain/sync-protocol.ts`. Los UUID se envían en forma canónica minúscula. Cada solicitud contiene:

| Campo | Significado |
| --- | --- |
| `protocolVersion` | `1` |
| `operationId` | UUID estable y único para una operación |
| `organizationId`, `aqueductId`, `plantId`, `entityId` | Ámbito e identidad del registro |
| `operationType`, `baseVersion`, `targetVersion` | `create` desde 0 a 1 o `update` de la versión vigente a la siguiente |
| `record` | `recordedAt`, `responsibleName`, `notes` y `maintenanceDescription`. La hora operativa exige zona explícita. |
| `measurements` | Colección completa. Cada lectura incluye UUID de lectura y parámetro, código, etiqueta, unidad, versión y número finito. Producto y punto de muestreo son opcionales, salvo el producto de dosificación. |
| `revisionId`, `reason` | UUID estable y motivo no vacío de la revisión |
| `clientChangedAt` | Marca temporal de la revisión del cliente, con zona explícita |

El servidor rechaza claves desconocidas. El límite es de 256 mediciones y 256 KiB de representación JSONB, con límites de longitud por campo. El cero se conserva. Una lectura opcional ausente se representa sin fila. Las lecturas activas y obligatorias deben estar presentes. Un ajuste sustituye la colección vigente completa, incluidas las eliminaciones de lecturas opcionales. El servidor usa su propio reloj para `createdAt`, `updatedAt` y la revisión. El tiempo del cliente participa en la huella. `responsibleName` es el operador declarado. El actor de la revisión y del recibo proviene exclusivamente de `auth.uid()`.

## Autorización y transacción

El acceso a `auth.uid()` pasa por `xie_sync.actor()`, una función privada sin argumentos, con ruta de búsqueda fija y acceso restringido al propietario interno del RPC. Esto evita delegar al rol de escritura privilegios sobre el esquema `auth` administrado por Supabase.

El RPC es `SECURITY DEFINER`, con `search_path` fijo en `pg_catalog, pg_temp`, objetos de aplicación cualificados y sin SQL dinámico. Solo `authenticated` puede ejecutarlo. Su propietario `xie_sync_writer` carece de acceso interactivo y de privilegio BYPASSRLS. Tiene permisos específicos para leer el ámbito, bloquear filas, escribir registros y lecturas, y anexar revisiones y recibos. Las políticas del rol interno no se conceden al usuario normal. Las revisiones y los recibos no tienen permisos de modificación para el RPC. Los clientes autenticados mantienen el acceso directo de solo lectura y carecen de acceso directo a los recibos.

Primero se comprueba la membresía activa de gestor y se bloquea su fila con `FOR SHARE`. Si la revocación toma el bloqueo primero, la escritura espera, vuelve a evaluar el estado y se deniega. Si la escritura toma el bloqueo primero, la revocación espera su finalización y las solicitudes siguientes se deniegan. La integración verifica la primera carrera observando los bloqueos con PostgreSQL. Los reintentos siempre vuelven a verificar la membresía antes de consultar un recibo.

Se toma un bloqueo transaccional consultivo por UUID de operación y luego otro por organización y registro. El segundo cubre creaciones concurrentes aunque el registro aún no exista. Los registros existentes también se bloquean con `FOR UPDATE` y se compara la versión. Las colisiones de hash serializan operaciones adicionales sin alterar su identidad. El RPC bloquea la planta y las filas de parámetros mientras verifica la configuración. Los administradores deben preservar las claves compuestas al actualizar el catálogo.

PostgreSQL aplica o revierte en conjunto el registro, las mediciones, una revisión y el recibo. El snapshot se construye desde filas persistidas. Una revisión conserva el agregado resultante, el actor autenticado, el motivo declarado y el tiempo del servidor. Los identificadores de registro, medición y revisión son claves de organización. Un UUID de registro en otra organización no activa una colisión observable al crear en la organización propia.

## Huella e idempotencia

El recibo almacena SHA-256 del JSONB canónico en UTF-8, el identificador de operación, el actor, el ámbito, las versiones y el acuse original. La normalización fija el huso en UTC, ordena las lecturas por UUID de parámetro, elimina escala decimal redundante de sus valores y equipara campos opcionales omitidos con `null`. Los objetos JSONB tienen su orden canónico de claves. Los demás textos forman parte de la intención y se conservan.

El mismo UUID y huella, del mismo actor y organización, devuelve el acuse original con estado `already_applied` incluso después de una corrección posterior. Reusar el UUID con otro contenido dentro del ámbito autorizado falla. Un actor o una organización incompatible recibe una denegación sin información del recibo.

## Metadatos históricos

Cada lectura nueva debe referirse a un parámetro activo de la planta y coincidir en código, etiqueta, unidad y versión. Para una lectura ya aceptada en el agregado vigente, el servidor puede comprobar esa misma versión contra sus metadatos persistidos, incluso si cambió o se desactivó el parámetro. Una versión diferente solo se acepta si coincide con la configuración activa. Las versiones de lecturas antiguas que ya desaparecieron del agregado vigente no pueden recuperarse para reescritura usando este mecanismo. Verificar esas versiones en el futuro requiere un catálogo versionado e inmutable. Las revisiones anteriores conservan sus instantáneas.

## Respuestas y reintentos

| Estado | Efecto y actuación del cliente futuro |
| --- | --- |
| `applied` | Acuse con operación, entidad, revisión, versión y fecha del servidor. |
| `already_applied` | Mismo acuse original. Puede cerrar el reintento aunque el registro ya haya avanzado. |
| `conflict` | Sin cambios. Incluye versión y agregado autorizado, o valores nulos si no existe dentro del ámbito solicitado. Requiere reconciliación. |
| `configuration_conflict` | Sin cambios. Informa qué parámetro necesita reconciliación. |
| `validation_error` | Sin cambios. Requiere corregir la intención. No reenviar la misma solicitud inválida. |
| `forbidden` | Sin cambios. Requiere recuperar autorización. La capa HTTP también deniega la ejecución anónima. |

Después de un fallo transitorio de red, un error de serialización o una respuesta perdida, el cliente puede repetir exactamente la misma operación. Se conserva el UUID hasta recibir un acuse explícito. Una nueva intención tras resolver un conflicto usa un nuevo UUID y una versión base actualizada. No hay último escritor silencioso.

## Integración futura

TASK-003.2 implementa la bóveda por usuario y organización y el constructor puro `buildOperationRequest`, con búsqueda de revisión en `preparePendingOperation`. TASK-003.3 incorpora envío, acuses y descarga incremental.

El constructor une el outbox con la revisión local inmutable por `logId` y `targetVersion`, toma de ella el UUID, el motivo, la hora y la instantánea y verifica el ámbito y la versión. La cola de demostración queda fuera de esa adaptación. El coordinador envía por versión, guarda acuses, conserva conflictos y usa el RPC de lectura con un cursor por organización. La resolución interactiva sigue pendiente.

## Sincronización de TASK-003.3

El cliente autenticado usa este RPC y el diario paginado de TASK-003.3. [Envío y conciliación](sync-engine.md)

El backend de catálogo usa el mismo bloqueo de planta que el RPC operativo. La recuperación de creaciones offline rechazadas y los requisitos al corregir registros históricos se diseñan para TASK-005.2. [Configuración PTAP](plant-configuration.md)
