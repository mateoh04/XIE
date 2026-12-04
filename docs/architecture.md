# Arquitectura de XIE

React y React Router presentan un espacio de trabajo para seleccionar el acueducto y la planta. La aplicación guarda datos en IndexedDB mediante Dexie. Las consultas reactivas actualizan los paneles cuando cambian los datos locales. Vite construye el paquete y Workbox prepara la navegación sin conexión.

| Ruta | Responsabilidad |
| --- | --- |
| `src/app` | Arranque, selección, navegación y estado de conexión y almacenamiento |
| `src/features` | Inicio, historial, formulario, detalle, revisiones y ajustes |
| `src/domain` | Entidades, validación Zod, decimales y fechas |
| `src/infrastructure` | Esquema Dexie, repositorio transaccional, datos ficticios y contrato de sincronización |
| `src/styles` y `public/icons` | Presentación adaptable e ícono provisional local |
| `tests` | Pruebas de dominio, integración IndexedDB y recorridos en Chromium |

El repositorio valida la relación organización → acueducto → planta dentro de la transacción de escritura. El historial se limita a la planta seleccionada y las operaciones pendientes a la organización. El contador mensual usa la fecha operativa y el de hoy la fecha de creación, ambos en Bogotá. Las URL conservan el contexto de planta y los detalles consultan las entidades del propio registro.
