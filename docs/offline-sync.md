# Uso sin conexión y sincronización

Workbox genera el service worker y precarga el HTML, JavaScript, CSS e íconos de la aplicación. Las navegaciones dentro de la aplicación usan el HTML local cuando el service worker controla la página. La conexión indicada por el navegador describe su propia conectividad. La preparación sin conexión se indica cuando existe un controlador activo. Las actualizaciones esperan confirmación del usuario antes de recargar.

Los cambios en el formulario se guardan como borrador local, separado de la bitácora. El usuario confirma el registro con Guardar. IndexedDB conserva el registro, las lecturas, la revisión y el outbox como unidad transaccional. Los errores de almacenamiento se muestran en la interfaz. Ajustes permite pedir persistencia del navegador. La primera carga requiere red y los datos pueden perderse al borrar el perfil, revocar permisos o limpiar almacenamiento.

## Contrato para una fase posterior

Cada operación tiene un UUID estable, la versión base esperada, la versión de destino y una copia completa del agregado registro-mediciones. Una creación real parte de base 0. Una corrección parte de la versión local anterior. Los ejemplos se inicializan sin outbox y llevan marca de demostración. Cualquier migración futura de ejemplos editados deberá decidir explícitamente si se excluyen o si se crea su agregado inicial en el servidor.

La implementación futura debe aplicar operaciones en orden de versión por registro, con idempotencia por identificador. El servidor debe validar identidad, autorización, organización y versión esperada, y aplicar atómicamente el agregado. Solo un acuse remoto explícito permite retirar una operación de pendientes. Un conflicto debe conservar el agregado local y devolver la versión remota para una resolución explícita. El contrato `SyncAdapter` modela acuses y conflictos. La versión 0.1.0 mantiene todo el outbox pendiente y carece de un servidor de sincronización.

La futura puesta en producción requiere Supabase Auth, RLS, aislamiento por organización, protección de la sesión local y manejo seguro de operaciones pendientes.
