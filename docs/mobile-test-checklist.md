# Pruebas de la demostración en teléfonos

El [informe de validación inicial](validation/initial-hosted-demo-2026-12-05.md) registra la instalación en iPhone, el trabajo sin conexión, la sincronización al reconectar y la resolución por reaplicación local comunicados por el responsable. Quedan por comprobar en campo Android físico, las estrategias de conservar el servidor e introducir una corrección manual, y la estabilidad y capacidad prolongadas. Los pasos de esta lista sirven para reproducir esas pruebas o ampliar la cobertura.

Usa la URL HTTPS estable y dos cuentas de El Frailejón en dispositivos distintos. Reserva la cuenta de Los Arrayanes para aislamiento. Anota modelo, versión del sistema, navegador, SHA, dominio y resultado de cada prueba. Usa mediciones, responsables y observaciones ficticios.

## Instalación

- Android, Chrome. Abre el dominio estable y elige **Añadir a pantalla de inicio → Instalar** desde el menú. Abre XIE desde el ícono. [Instalar aplicaciones web en Chrome](https://support.google.com/chrome/answer/9658361)
- iOS, Safari. Abre el dominio, usa **Compartir → Añadir a pantalla de inicio**, activa **Abrir como app web** si aparece y toca **Añadir**. Abre XIE desde el inicio. [Instalar en iPhone](https://support.apple.com/guide/iphone/open-as-web-app-iphea86e5236/ios)
- En cada teléfono, espera **Lista para usar sin conexión**. Abre y recarga `/historial` y `/acceso` desde el dominio. Confirma que el ícono provisional y la interfaz se ven correctamente. Si la app instalada tiene almacenamiento separado del navegador, prepara el acceso y prueba desde la app instalada.

## Guardado, reconexión y aislamiento

- En **Modo demostración**, crea y corrige una entrada ficticia con caudal cero. Activa modo avión y apaga Wi-Fi. Cierra y vuelve a abrir XIE. Comprueba datos, borradores, historial y pendientes locales.
- Desde **Acceso de organizaciones**, ingresa como primer gestor de El Frailejón. Habilita el acceso local y conserva la frase fuera del informe de prueba. Repite con el segundo gestor en el otro dispositivo.
- Crea una entrada en el primer teléfono sin conexión. Recarga, desbloquea y confirma que aparece como pendiente. Reconecta, inicia sesión si hace falta y sincroniza con la bóveda abierta. Comprueba **Sincronizado** después del acuse. En el segundo teléfono, sincroniza y consulta la entrada y su historial.
- Como gestor de Los Arrayanes, verifica que solo aparece su catálogo y que una ruta copiada de un registro de El Frailejón no muestra el registro ni sus mediciones. Comprueba también que el modo demostración permanece separado. Si Web Locks no está disponible, registra el estado de edición local y la limitación de sincronización.

## Conflicto, actualización y persistencia

- Desde la misma versión de un registro, edita sin conexión en ambos dispositivos con motivos diferentes. Reconecta y sincroniza uno primero y luego el otro. Comprueba **Requiere revisión** en el segundo y guarda otro registro independiente mientras el conflicto sigue abierto.
- Bloquea la bóveda del segundo dispositivo y abre de nuevo sin conexión. Comprueba que «Tu corrección» y «Versión del servidor» siguen visibles. Reconecta e inicia sesión para resolver. Abre la comparación, cambia el registro desde el primer dispositivo y confirma allí su sincronización. Comprueba que el segundo exige revisar la versión nueva antes de confirmar. Reaplica la intención con motivo, sincroniza y verifica el acuse, la revisión remota y el historial del conflicto. En otros registros de prueba, repite con conservar servidor y corrección manual.
- Durante una actualización autorizada en el mismo dominio, abre un borrador y espera que se guarde. Al aparecer **Actualizar aplicación**, cancela la primera confirmación y comprueba que conservas el formulario. Acepta después y confirma que recarga y permite recuperar el borrador. Apaga la red y revisa que el historial y la interfaz sigan disponibles.
- Anota si el teléfono retiene los datos al cerrar y reabrir. Evita borrar almacenamiento o desinstalar mientras queden pendientes. La instalación por sí sola no garantiza retención.

## Informes de operación PTAP

La [validación física inicial de TASK-004](reporting.md#validación-física-inicial-de-task-004) cubrió Windows e iPhone. Para TASK-004.1, en la PWA instalada abre ambos PDF y el Excel de cinco hojas. Prueba **Descargar archivo** y, si aparece, **Compartir archivo**, en línea y sin red. Al volver, anota si XIE sigue abierto o pide desbloquear. Si aparece **Continuar sin conexión**, abre la bóveda vigente con la frase local y verifica la conservación de pendientes. Repite con un archivo preparado que aún no has entregado y bloquea el espacio. Comprueba que ya no se puede descargar. Estas comprobaciones físicas están pendientes. [BUG-002](known-issues.md#bug-002--continuidad-de-acceso-tras-abrir-un-pdf-en-ios)

Pendiente en Safari iOS y Chrome Android sobre dispositivos físicos. Prueba tanto el modo demostración como un espacio autenticado con datos ficticios.

- Completa la preparación offline en línea. Activa modo avión antes de abrir **Informes** por primera vez. Selecciona un periodo con registros y abre los PDF y Excel descargados. Recarga sin red y repite. En iOS verifica el destino de los archivos en el flujo de Safari o de la app instalada.
- Comprueba que los informes mantienen ceros, unidades históricas, notas largas y caracteres del español. Revisa el orden de páginas del PDF, las hojas de Excel y las fechas en Bogotá.
- En una bóveda, verifica el recuento de excluidos y la marca provisional al incluir pendientes. Inicia un informe extenso y bloquea o cambia de espacio antes de que concluya. Verifica que se descarte la descarga pendiente.
- Registra tamaño, fechas, tiempos observados y comportamiento al abrir los archivos. Los informes descargados quedan fuera del cifrado de XIE. [Reglas de exportación](reporting.md)
