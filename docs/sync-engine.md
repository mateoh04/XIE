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

Una página y su cursor se guardan juntos. El cliente verifica el orden continuo, los IDs, el ámbito y el catálogo antes de guardar. Las revisiones remotas y la intención local se almacenan separadamente, incluso si comparten versión. Los registros con pendientes conservan el agregado local. La presencia de una operación propia en el diario evita confundirla con una divergencia, pero no sustituye el acuse. Un conflicto conserva la intención, las revisiones asociadas, los UUID pendientes y la copia remota autorizada. El detalle muestra ambas versiones y la resolución interactiva queda para TASK-003.4.

**Sincronizado** se muestra cuando el servidor confirmó la versión visible y no queda una intención posterior pendiente ni una revisión abierta. La hora de última consulta confirmada describe contacto efectivo con el servidor.

## Bóveda y límites

El formato 2 incorpora tablas de revisiones del servidor, versiones confirmadas, recibos, espera persistente y conflictos. El cursor se guarda en los metadatos cifrados. El formato 1 se autentica con sus datos asociados originales, se valida su conjunto de tablas y se incorporan las nuevas tablas vacías. El próximo guardado sustituye el sobre por formato 2 con comparación de revisión. Un error no borra el sobre anterior.

El límite provisional sigue siendo 12 MiB de JSON antes de cifrar. El procesamiento utiliza memoria proporcional al tamaño de la bóveda porque conserva tablas en memoria, serializa y cifra la instantánea. Alcanzar la cuota o el límite detiene el progreso del cursor. No se descartan registros para liberar espacio. Las mediciones de desarrollo no representan el rendimiento de un teléfono.

Una prueba en el equipo de desarrollo con 300 registros, 300 lecturas y 600 revisiones ficticias produjo 1.006.856 bytes cifrados. Una confirmación integral de esa instantánea tomó 39 ms con Node.js 24, Web Crypto y el motor IndexedDB de pruebas. La medición excluye el desbloqueo, la red y las latencias de IndexedDB en teléfonos.

TASK-003.4 deberá ofrecer comparación y resolución explícitas, rebase de una nueva intención sobre la versión autorizada, preservación del historial de conflictos y un manejo de capacidad y recuperación más amplio. [Protocolo de escritura](sync-protocol.md) · [Modelo de amenazas](security-threat-model.md)
