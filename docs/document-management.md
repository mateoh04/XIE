# Gestión documental

**Documentos** reúne un catálogo por organización. Desde Inicio se accede a la sección, y en móvil también desde **Más**. Usa el título, el nombre del archivo o la descripción para buscar. Puedes filtrar por categoría, estado y disponibilidad sin conexión. Las seis categorías son una clasificación interna de XIE. Las fechas de vencimiento las introduce el gestor y quedan disponibles para un futuro calendario.

TASK-007 y TASK-007.1 están desplegadas. El responsable comunicó una validación inicial satisfactoria de la carga, consulta offline, archivado, restauración y conservación de la asociación. [Validación documental alojada](validation/hosted-document-management-2026-12-06.md)

## Cargas, permisos y límites

- Formatos admitidos: PDF, XLSX, DOCX, JPEG y PNG. Límite de 2 MiB por archivo, 30 MiB por organización y 100 documentos por organización, incluidos los archivados.
- La migración `20261206000900_documents.sql` crea tablas privadas separadas para metadatos, binarios y revisiones. El listado devuelve únicamente metadatos. No hay API pública de almacenamiento ni acceso directo para gestores.
- El RPC `manage_organization_document` exige una sesión con membresía activa de gestor. Usa el actor de la sesión, valida la relación de acueducto y planta, y aplica los límites bajo un bloqueo transaccional por organización. El permiso de configuración PTAP es independiente.
- La creación compara UUID, actor, metadatos iniciales y huella SHA-256. El reintento exacto devuelve la fila existente. Un UUID con otros datos se rechaza. La edición y el archivado reversible comparan la versión vigente y registran actor, fecha y versión en la auditoría. El contenido es inmutable.
- La validación de firma de archivo es básica. En Office comprueba la firma del contenedor ZIP. Los archivos se entregan como descarga, con comprobación de longitud y huella, sin vista previa ni análisis antivirus. Una descarga del usuario queda fuera del cifrado de XIE.

## Consulta sin conexión

Al abrir Documentos en línea se actualiza el catálogo. Usa **Guardar para consultar sin conexión** en el detalle para conservar un archivo. **Liberar copia local** elimina únicamente la copia de la bóveda. Al bloquear se revocan las URL temporales asociadas al módulo. La demostración ofrece ejemplos ficticios que se generan localmente.

La bóveda reserva hasta 3 MiB de JSON serializado para el catálogo, solicitudes inciertas y copias con su incremento base64, dentro del límite global de 12 MiB. Los registros documentales se guardan como entradas de metadatos cifradas en el formato existente. Los archivos autenticados quedan fuera de las cachés públicas y de la sincronización de la bitácora.

La creación exige conexión y guarda antes del envío una sola solicitud cifrada, incluido su contenido. Si se pierde la respuesta, abre **Reintentar carga** para reenviar la misma solicitud. Ante un conflicto de metadatos, revisa el documento actualizado antes de guardar. Solo la ausencia explícita del RPC habilita el modo de compatibilidad con servidores anteriores.

## Despliegue y ampliaciones

1. Ejecuta las pruebas focalizadas, inicia Supabase local y ejecuta `npm run test:integration` con cuentas ficticias. Verifica aislamiento, cuotas concurrentes, carga, descarga y reapertura offline.
2. Tras autorización explícita y con respaldo del esquema, revisa las migraciones pendientes mediante `supabase db push --linked --dry-run` contra el proyecto confirmado.
3. Tras aplicar la migración en la ventana acordada, verifica el RPC, los permisos con gestores ordinarios y la interoperabilidad con las versiones de frontend anterior y nueva. Valida la descarga física en los dispositivos del piloto.

Los informes preparados por XIE se pueden descargar y cargar manualmente con la categoría **Informes operativos**, conservando su archivo y sus advertencias. El acceso directo desde el exportador queda como ampliación. El calendario consulta los vencimientos documentales activos desde el catálogo. [Calendario de obligaciones](obligations-calendar.md)
