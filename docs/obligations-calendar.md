# Calendario de obligaciones

Abre **Obligaciones** desde Inicio, la barra lateral o **Más**. El calendario usa semanas de lunes a domingo. Selecciona un día para ver su agenda o quita la selección para ver el mes. Puedes filtrar por categoría, origen y estado. El resumen incluye los eventos de toda la organización.

## Orígenes y fechas

- **Vencimiento documental** aparece para cada documento activo con fecha de vencimiento. Su UUID permite abrir el original. Un cambio de fecha o el archivado afecta directamente al calendario cuando se actualiza el catálogo. El calendario no modifica el documento para marcarlo como cumplido.
- **Actividad manual** es una tarea interna con fecha límite, categoría y vínculos opcionales. Los gestores activos pueden crear, editar, completar, reabrir, archivar y restaurar actividades. La organización comparte el catálogo. La demostración usa una actividad ficticia de consulta.
- El origen normativo queda reservado para TASK-009. Las fechas de este incremento son internas y no constituyen plazos legales verificados.

Las fechas civiles se conservan como `YYYY-MM-DD`. En Bogotá, una pendiente anterior al día actual está vencida, una del día actual vence hoy y una de los siguientes siete días está próxima a vencer. Las actividades completadas y archivadas conservan su estado. Restaurar una actividad archivada recupera su condición anterior de completada si tenía una fecha de finalización.

## Autorización, auditoría y operación offline

La migración `20261206001000_activities.sql` agrega tablas privadas de actividades y revisiones. El RPC `manage_organization_activity` verifica gestor activo y asociaciones de organización, acueducto, planta y documento. Un bloqueo por organización serializa creaciones y escrituras, verifica el límite de 500 actividades y protege la auditoría y los acuses versionados. Las creaciones usan un UUID como identificador y clave idempotente. Las ediciones requieren la versión esperada y conservan un UUID propio para reintentos.

En línea, **Obligaciones** consulta los catálogos y muestra la última descarga de cada uno. Fuera de línea funciona la consulta del catálogo cifrado, sin descargar archivos ni modificar datos remotos. El límite local para actividades y su solicitud pendiente es 1 MiB serializado, dentro de los 12 MiB de la bóveda y separado del presupuesto documental. No se cambia el formato de la bóveda.

La solicitud manual se confirma por el gestor y se guarda cifrada antes del envío. Si no se puede confirmar, el reintento reusa el UUID y los mismos campos. Ante un conflicto se conserva la intención y se solicita revisar la versión vigente antes de enviar una nueva solicitud. Solo la ausencia explícita del RPC deshabilita las actividades remotas por incompatibilidad. Los vencimientos documentales siguen disponibles con su propio catálogo.

## Despliegue y validación

TASK-008 está desplegada. El responsable comunicó una validación inicial satisfactoria del vencimiento documental, el ciclo de actividades y la consulta offline. [Validación alojada](validation/hosted-obligations-calendar-2026-12-06.md)

Para reproducir el despliegue en otro entorno, valida primero en Supabase efímero con `npm run test:integration`. Con autorización y respaldo, revisa `supabase db push --linked --dry-run` en el proyecto confirmado y aplica la migración en una ventana acordada. Verifica la derivación de vencimientos con documentos ficticios.
