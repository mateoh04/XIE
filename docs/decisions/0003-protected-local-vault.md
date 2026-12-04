# 0003 · Bóveda cifrada por usuario y organización

## Decisión

Persistir instantáneas autenticadas con Web Crypto y reemplazo condicional por revisión en IndexedDB. Reutilizar el repositorio Dexie en un motor IndexedDB en memoria para el espacio desbloqueado. Mantener la demostración en su base original.

## Motivación

La edición offline necesita un agregado local atómico sin almacenar operaciones autenticadas en claro. Una instantánea cifrada evita introducir un protocolo de persistencia por tabla y facilita recuperar el último estado confirmado ante un fallo. La identidad compuesta separa cuentas y organizaciones.

## Consecuencias

Cada escritura cifra la instantánea y el tamaño se limita en esta fase. Los errores de comparación requieren volver a bloquear y abrir para leer la revisión vigente. La próxima fase hará explícitos los acuses y la conciliación del outbox sin exponer credenciales dentro de la bóveda. [Diseño y límites](../local-workspace.md)
