# Motor de sincronización PTAP

## Ciclo de trabajo

El coordinador vive mientras la bóveda autenticada está abierta. Un ciclo comprueba sesión, UUID de usuario y membresía activa de gestor por usuario y organización. El cliente de transporte se fija al token de esa sesión durante el ciclo. El desbloqueo por frase no crea una sesión remota. En ese caso, **Iniciar sesión para sincronizar** bloquea el espacio y permite volver a entrar con la misma cuenta. Una respuesta incompleta de catálogo nunca prueba revocación. La comprobación de membresía usa una consulta específica y el catálogo se pagina por identificador.

Los disparadores son apertura, reconexión, nuevos pendientes, foco con intervalo mínimo y el botón **Sincronizar ahora**. Web Locks permite un ciclo por bóveda y origen, incluso entre pestañas. Si el navegador carece de esa interfaz, la edición local sigue disponible y la sincronización se deshabilita con un mensaje. Al cerrar se cancelan peticiones y no se aplican respuestas tardías. Si el servidor ya confirmó una escritura cuando se cerró el espacio, el siguiente envío conserva el UUID y recupera el mismo acuse. La demostración no instancia el coordinador.

## Envío

Se escoge la primera operación pendiente de cada registro por versión de destino. Las solicitudes se construyen desde la revisión inmutable. Los acuses se validan por estructura, operación, entidad, revisión y versión. Se guardan junto a la retirada del pendiente en una misma transacción de la bóveda. El acuse puede confirmar una versión anterior sin reemplazar una edición local más nueva.

Los fallos de conexión reintentan con espera exponencial aleatoria, limitada a 90 segundos y ocho intentos automáticos por operación. Después se puede reintentar manualmente. Las respuestas inválidas o incompatibles pasan a revisión. Un registro bloqueado conserva todos sus pendientes y no detiene otros registros. Los fallos de persistencia dejan intacto el último estado guardado. Ante un conflicto de revisión de bóveda, bloquea y vuelve a abrir antes de reintentar.

## Diario, bootstrap y cursor

La migración crea un diario privado por organización. Un disparador del recibo agrega el resultado y la revisión en la transacción del RPC de escritura. Un recibo idempotente devuelto de una operación anterior no dispara otro cambio.

El registro contador de cada organización se bloquea al incrementar y permanece bloqueado hasta commit. Una transacción posterior no puede hacer visible una posición mayor antes de la anterior. Un rollback revierte el incremento y el cambio. El RPC de lectura verifica membresía, usa cursores bigint como cadenas decimales y entrega hasta 32 cambios por página con un límite superior observado al empezar. La aplicación pide seis cambios y aplica hasta tres páginas por ciclo.

La migración bloquea las tablas del agregado y de recibos mientras captura los registros previos y crea el disparador, de modo que las escrituras soportadas se incluyen en la captura inicial o pasan por el diario. Las revisiones disponibles se preservan. Los registros legados pueden mostrar historial parcial. La aplicación no inventa revisiones. Las escrituras administrativas directas después de la migración quedan fuera del protocolo y no deben usarse como vía de edición operativa.

## Conciliación y conflictos

Una página y su cursor se guardan juntos. El cliente verifica el orden continuo, los IDs, el ámbito y el catálogo antes de guardar. Las revisiones remotas y la intención local se almacenan separadamente, incluso si comparten versión. Los registros con pendientes conservan el agregado local. La presencia de una operación propia en el diario evita confundirla con una divergencia, pero no sustituye el acuse.

La vista de conflictos compara la intención y la versión del servidor sin conexión. Para confirmar, un gestor autenticado puede conservar el servidor, reaplicar su intención o introducir una corrección manual. La confirmación toma el mismo Web Lock que la sincronización, verifica la membresía, descarga hasta alcanzar un extremo del diario y comprueba que la versión comparada sigue vigente. Un RPC recupera el acuse de la primera operación pendiente con la solicitud inmutable, sin enviar una escritura nueva. Las operaciones posteriores esperan a que se confirme la primera.

Una sola escritura cifrada archiva la intención, revisiones, operaciones y borrador anterior, adopta el agregado autorizado y, si se pidió una corrección, crea una nueva operación con la versión autorizada como base. Los acuses se guardan únicamente si el servidor los devuelve. Una actualización remota posterior a la verificación puede producir un nuevo conflicto al aplicar la nueva corrección. Las configuraciones incompatibles requieren corrección manual sobre mediciones revisadas; los conflictos no versionados y las comparaciones ambiguas conservan los pendientes.

**Sincronizado** se muestra cuando el servidor confirmó la versión visible y no queda una intención posterior pendiente ni una revisión abierta. La hora de última consulta confirmada describe contacto efectivo con el servidor.

## Bóveda y límites

El formato 2 incorpora tablas de revisiones del servidor, versiones confirmadas, recibos, espera persistente y conflictos. El cursor se guarda en los metadatos cifrados. El formato 1 se autentica con sus datos asociados originales, se valida su conjunto de tablas y se incorporan las nuevas tablas vacías. El próximo guardado sustituye el sobre por formato 2 con comparación de revisión. Un error no borra el sobre anterior.

El formato 3 agrega el archivo cifrado de conflictos a las tablas del formato 2. Ambos formatos anteriores pueden abrirse y se migran en la siguiente escritura, tras autenticar el sobre original.

La descarga autenticada guarda la versión del catálogo junto con los parámetros de cada planta dentro de la bóveda existente. Los formularios detectan cambios que afectan su configuración de lectura y conservan el borrador previo. Al reabrir un borrador con una configuración distinta, sus lecturas incompatibles se muestran en la comparación con sus unidades originales. La recuperación de pendientes por cambios de configuración puede conservar el UUID de una creación sin versión remota. Persiste una decisión cifrada antes del primer retiro remoto y completa el archivo y la sustitución en una sola escritura local. El acuse de retiro y el de aplicación tienen efectos distintos. [Configuración de PTAP](plant-configuration.md)

El límite provisional sigue siendo 12 MiB de JSON antes de cifrar. Al 80 % se muestra una advertencia basada en el tamaño de la última instantánea durable. La cuota del navegador es independiente. El procesamiento utiliza memoria proporcional al tamaño de la bóveda porque conserva tablas en memoria, serializa y cifra la instantánea. Alcanzar la cuota o el límite detiene el progreso del cursor. No se descartan registros para liberar espacio. Las mediciones de desarrollo no representan el rendimiento de un teléfono.

Una prueba en el equipo de desarrollo con 300 registros, 300 lecturas y 600 revisiones ficticias produjo 1.006.856 bytes cifrados. Una confirmación integral de esa instantánea tomó 39 ms con Node.js 24, Web Crypto y el motor IndexedDB de pruebas. La medición excluye el desbloqueo, la red y las latencias de IndexedDB en teléfonos.

La exportación, la restauración de respaldos y la recuperación de una bóveda perdida siguen fuera del alcance. [Protocolo de escritura](sync-protocol.md) · [Modelo de amenazas](security-threat-model.md)
