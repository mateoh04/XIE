# Espacio de trabajo autenticado

TASK-003.2 permite crear y corregir registros locales con una cuenta de Supabase. La demostración conserva la base original `xie`, su esquema y sus datos. Cada espacio autenticado pertenece al par UUID de usuario y UUID de organización. Dos usuarios de la misma organización abren bóvedas distintas. El correo no se usa para identificar el espacio.

## Habilitar y volver a abrir

1. Inicia sesión por **Acceso de organizaciones** con la cuenta autorizada.
2. Selecciona una organización y usa **Habilitar acceso sin conexión**. Elige una frase local distinta de la contraseña de Supabase, de al menos 14 caracteres. Confírmala y elige el plazo y el bloqueo por inactividad.
3. El sistema verifica la membresía de gestor y descarga el catálogo autorizado de acueductos, plantas y parámetros. Selecciona la planta en la bitácora. El historial incluye los registros de este espacio y los cambios autorizados que se hayan descargado.
4. Usa **Bloquear espacio** antes de prestar el equipo. Al recargar o abrir una URL de detalle, el espacio comienza bloqueado. Sin conexión, selecciona la referencia local y desbloquea con la frase. En línea, inicia sesión para verificar o renovar el permiso y actualizar el catálogo.
5. Usa **Cerrar sesión** para cambiar de cuenta sin destruir los datos locales. Cada cuenta en línea ve únicamente sus bóvedas y organizaciones autorizadas. Las referencias locales sin sesión muestran sufijos de UUID, sin correos ni nombres de organizaciones.

La sesión de Supabase vive en memoria. Desbloquear la bóveda permite trabajar con datos locales y no concede acceso a la API remota. Los registros y sus correcciones quedan pendientes hasta guardar el acuse. La revisión registra el UUID del usuario del espacio, separado del operador declarado.

## Plazo y bloqueo

El plazo provisional es de siete días desde la verificación en línea, configurable entre uno y siete. El bloqueo por inactividad es de diez minutos, configurable entre uno y treinta. La interfaz avisa si queda menos de un día mientras el espacio está abierto. Al vencer el plazo se requiere verificar el acceso en línea. El usuario puede renovar con su misma frase tras verificar la membresía y descargar la configuración. Las plantas retiradas del catálogo permanecen disponibles para consultar el historial local, con edición deshabilitada.

Si una comprobación en línea confirma que falta una membresía activa, el espacio se bloquea y queda marcado para exigir nueva autorización. Las revisiones, borradores y operaciones pendientes permanecen cifrados. Las pestañas abiertas del mismo origen reciben aviso de bloqueo y cierre de sesión. Sin conexión, una revocación solo se puede conocer cuando el servidor vuelva a responder con una sesión válida. La expiración usa el reloj del equipo. Un retroceso apreciable respecto a la última verificación obliga a reconectar.

## Persistencia

IndexedDB almacena las bóvedas como filas cifradas en `xie-protected`. El catálogo, los borradores y el agregado de operación usan las mismas tablas lógicas que la demostración, alojadas en un motor IndexedDB en memoria mientras la sesión local está abierta. El motor en memoria no abre una base del navegador. Las suscripciones y los formularios se desmontan al bloquear o cambiar de cuenta.

Cada cambio serializa una instantánea dentro de la transacción en memoria y cifra antes de intentar el reemplazo duradero. Una transacción de IndexedDB compara la revisión esperada y guarda la nueva fila de forma atómica. Si otra pestaña cambió la revisión, si no hay cuota o si falla el cifrado, la aplicación revierte la escritura en memoria y conserva la última fila duradera. El borrador más reciente sustituye a los borradores aún en cola de la misma edición. Al cerrar de forma abrupta se conserva lo que ya confirmó IndexedDB.

La bóveda admite hasta 12 MiB de JSON antes del cifrado. Cada escritura vuelve a serializar y cifrar la instantánea. Es un límite provisional para que las operaciones se mantengan acotadas. El navegador puede aplicar cuotas inferiores. La versión del sobre y del contenido se comprueba al abrir. Un formato incompatible produce un error y conserva la fila para una eventual migración explícita.

## Transporte pendiente

La operación se construye con la revisión inmutable encontrada por registro y versión de destino. El constructor comprueba usuario, organización, identificadores, versiones y la correspondencia de instantáneas. Aplica validación de UUID, fechas, números, textos, tamaño y cantidad de lecturas antes de persistir una operación autenticada. El constructor excluye la demostración. El coordinador transmite la solicitud validada. [Contrato remoto](sync-protocol.md) · [Modelo de amenazas](security-threat-model.md)

Para reproducir la verificación en un Supabase local efímero usa `npm run test:integration`. La CI aprovisiona usuarios ficticios y verifica el ciclo de la bóveda con Chromium y el perfil móvil. [Guía del backend](backend.md)

## Sincronización de TASK-003.3

La bóveda se sincroniza en primer plano con una sesión remota válida. El historial incluye registros descargados y una intención local en conflicto permanece disponible para revisión. [Motor](sync-engine.md)

## Archivo de conflictos y capacidad

El formato 3 añade un archivo cifrado. Los formatos 1 y 2 se autentican con sus datos asociados originales y se migran al guardar. La confirmación guarda el archivo, la versión adoptada y el pendiente nuevo juntos. La capacidad se mide sobre la última instantánea durable y avisa al 80 % de 12 MiB, de forma independiente de la cuota del navegador. Si falta espacio, conserva el último estado y el cursor. No hay exportación ni restauración de bóvedas.

## Documentos

Cada bóveda conserva su catálogo documental, una solicitud de creación incierta y las copias que el gestor haya pedido expresamente. El presupuesto documental de 3 MiB cuenta el JSON y base64 y comparte el límite global de 12 MiB. Las escrituras usan la comparación de revisión y el guardado cifrado existentes, sin cambiar el formato. [Gestión documental](document-management.md)
