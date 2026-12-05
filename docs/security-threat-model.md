# Modelo de amenazas de la bóveda local

## Qué protege

La bóveda reduce la exposición de información operativa frente a una lectura casual del almacenamiento persistente de un navegador bloqueado. Catálogo, mediciones, registros, revisiones, borradores, política local y outbox están cifrados. IndexedDB conserva en claro los UUID necesarios para descubrir el espacio, la marca de bloqueo por revocación, el formato, la revisión del sobre, el salt, el nonce y el cifrado. Esos identificadores y el tamaño del contenido son visibles para quien pueda leer el perfil.

El formato 1 usa AES-GCM de 256 bits con nonce aleatorio de 96 bits por cifrado y clave derivada por PBKDF2-SHA-256 con 600.000 iteraciones y salt aleatorio de 128 bits por bóveda. Se devuelven claves Web Crypto no exportables. Los datos asociados autentican el identificador del espacio, la revisión y las versiones de formato y esquema. La derivación de 600.000 iteraciones tomó 131–161 ms en tres mediciones de Web Crypto de Node.js 24 en el equipo de desarrollo. En un teléfono la duración puede ser mayor. [Web Cryptography](https://www.w3.org/TR/webcrypto/) · [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

## Límites y recuperación

- Un script malicioso del mismo origen, una extensión con permisos o un equipo comprometido pueden leer datos de una bóveda abierta, observar entradas o modificar el código. La aplicación libera referencias al bloquear, pero JavaScript no garantiza el borrado seguro de memoria.
- Quien copia la bóveda puede intentar adivinar la frase fuera de la aplicación. Las frases largas e independientes son importantes. No existe recuperación de la frase en esta fase y olvidar la frase puede hacer irrecuperable el trabajo pendiente.
- El navegador puede eliminar los datos por presión de espacio, configuración, pérdida del perfil o acción del usuario. No hay respaldo remoto de esos pendientes. Una solicitud de persistencia reduce algunos casos de expulsión, sin garantizar recuperación.
- La expiración usa el reloj local. Un atacante con acceso al perfil puede alterar señales de revocación o restaurar una copia antigua de la bóveda y del estado local. AES-GCM autentica su contenido, pero no garantiza frescura ante un rollback completo del perfil.
- La autorización remota siempre depende de Supabase Auth y PostgreSQL. La comprobación en línea puede bloquear el espacio local tras una revocación. Los datos pendientes permanecen cifrados para recuperación autorizada futura. Un desbloqueo local nunca produce credenciales de Supabase.
- El cierre de sesión bloquea el espacio. El acceso local posterior requiere conocer su frase y cumplir la política almacenada. En un dispositivo compartido, habilitar la bóveda es una decisión explícita y la frase no se debe compartir.

## Sincronización de TASK-003.3

La sincronización exige una sesión remota de la misma cuenta y verifica la membresía. Los acuses, el cursor y los conflictos quedan cifrados en la bóveda. [Autorización](sync-engine.md)

La confirmación de conflictos requiere sesión del mismo gestor, membresía activa y una comparación vigente. El RPC de recuperación verifica el ámbito, el autor y la huella de la solicitud antes de devolver el acuse existente. La intención sustituida permanece en el archivo cifrado junto con sus pendientes originales. La resolución usa control optimista en el servidor y mantiene la nueva intención si otro dispositivo gana la carrera. No se incluyen exportación, recuperación de una bóveda perdida ni sincronización en segundo plano.
