# Uso sin conexión y sincronización

Workbox genera el service worker y precarga el HTML, JavaScript, CSS e íconos de la aplicación. Las navegaciones dentro de la aplicación usan el HTML local cuando el service worker controla la página. La conexión indicada por el navegador describe su propia conectividad. La preparación sin conexión se indica cuando existe un controlador activo. Las actualizaciones esperan confirmación del usuario antes de recargar.

Los cambios en el formulario se guardan como borrador local, separado de la bitácora. El usuario confirma el registro con Guardar. IndexedDB conserva el registro, las lecturas, la revisión y el outbox como unidad transaccional. Los errores de almacenamiento se muestran en la interfaz. Ajustes permite pedir persistencia del navegador. La primera carga requiere red y los datos pueden perderse al borrar el perfil, revocar permisos o limpiar almacenamiento.

## Protocolo remoto y cliente pendiente

El modo autenticado incorpora desbloqueo offline, catálogo local y escritura cifrada. La cola conserva las operaciones pendientes y puede construir solicitudes del protocolo a partir de sus revisiones inmutables. El desbloqueo no inicia una sesión remota. [Espacio protegido](local-workspace.md)

El servidor de TASK-003.1 acepta agregados completos mediante `apply_operation_log`. El cliente autenticado une cada operación con la revisión local por registro y versión, y conservar el mismo UUID al reintentar. La demostración sigue usando su cola local. [Protocolo y respuestas](sync-protocol.md)

Cada operación tiene un UUID estable, la versión base esperada, la versión de destino y una copia completa del agregado registro-mediciones. Una creación real parte de base 0. Una corrección parte de la versión local anterior. Los ejemplos se inicializan sin outbox y llevan marca de demostración. Cualquier migración futura de ejemplos editados deberá decidir explícitamente si se excluyen o si se crea su agregado inicial en el servidor.

El cliente envía las operaciones en orden de versión por registro. Solo un acuse remoto explícito permite retirar una operación de pendientes. Un conflicto debe conservar el agregado local y la versión remota para una resolución explícita. El contrato local `SyncAdapter` permanece separado del nuevo protocolo.

La futura puesta en producción requiere Supabase Auth, RLS, aislamiento por organización, protección de la sesión local y manejo seguro de operaciones pendientes.

## Sincronización de TASK-003.3

El coordinador ya envía y descarga cambios en primer plano cuando la bóveda está abierta y el usuario tiene una sesión válida. [Ciclo de sincronización](sync-engine.md)
