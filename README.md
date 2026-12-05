# XIE

XIE es un proyecto interdisciplinario de la Universidad Nacional de Colombia para orientar, organizar y agilizar el trabajo de las organizaciones comunitarias de agua. La primera versión ofrece una bitácora de operación de plantas de tratamiento de agua potable (PTAP), con una demostración ficticia ambientada en Sumapaz, Bogotá.

## Requisitos e instalación

Usa Node.js 24 LTS y npm. En PowerShell, usa `npm.cmd` si la política de ejecución bloquea `npm.ps1`.

```sh
npm ci
npx playwright install chromium
```

## Desarrollo y verificación

```sh
npm run dev
npm run typecheck
npm run lint
npm run test
npm run build
npm run preview
npm run test:e2e
```

Vite muestra la dirección en la terminal. El servidor de desarrollo permite trabajar en la interfaz. La preparación sin conexión usa la compilación de producción. Las pruebas de Playwright construyen la aplicación y levantan su propio servidor en el puerto 4173. Detén una vista previa que use ese puerto antes de ejecutar las pruebas.

También puedes ejecutar las pruebas con una instalación local de Chrome o Edge configurando `XIE_BROWSER_CHANNEL` con `chrome` o `msedge`.

## Funcionalidad

- Selección de acueducto y planta con una organización ficticia precargada.
- Panel con indicadores calculados desde IndexedDB.
- Bitácora con parámetros configurados por planta, borradores locales y guardado explícito.
- Historial con filtros de fecha y búsqueda por responsable u observaciones.
- Correcciones con motivo obligatorio, versiones consultables y detección de ediciones desactualizadas.
- Cola persistente de operaciones pendientes por organización.
- Aplicación instalable con navegación sin conexión y actualizaciones confirmadas.

## Verificación manual sin conexión

1. Ejecuta `npm run build` y `npm run preview`. Abre la dirección indicada en Chromium.
2. Espera a ver **Lista para usar sin conexión** en Inicio.
3. Crea un registro con un responsable ficticio y caudal `1,25`. Verifica que aparezca en Historial.
4. Selecciona **Offline** en la pestaña Network de DevTools y recarga Historial.
5. Abre el registro anterior. Crea otro registro con caudal `0` y corrige el primero, indicando el motivo.
6. Abre la versión 1 de la corrección y comprueba que conserva `1,25 L/s`.
7. Recarga la página y confirma que el registro corregido, su revisión anterior y el registro creado sin red siguen disponibles. Comprueba las tres operaciones pendientes en Ajustes.
8. Para comprobar la interfaz móvil, repite el flujo con la vista adaptable de DevTools.

## Límites

TASK-003.2 habilita la [bitácora autenticada sin conexión](docs/local-workspace.md) mediante una bóveda cifrada por usuario y organización. Los registros se conservan en el dispositivo y los pendientes se retiran al confirmar un acuse del servidor.

TASK-003.1 incorpora el [RPC transaccional PTAP](docs/sync-protocol.md). La bitácora autenticada puede editar sin conexión. La resolución interactiva de conflictos queda pendiente.

La pestaña **Actions** y los **Checks** del PR muestran la regresión de la PWA y las pruebas con un stack Supabase local efímero. El aprovisionamiento de cuentas ficticias y los comandos de reproducción están en la [guía del backend](docs/backend.md).

TASK-002 incorpora el acceso autenticado al catálogo de organizaciones asignadas. Para configurarlo y verificar RLS, consulta [backend multi-organización](docs/backend.md). Los registros locales de demostración se conservan al usar el acceso de organizaciones.

La primera visita y la preparación del service worker requieren conexión. En un despliegue, la PWA requiere HTTPS. Los datos viven en el perfil del navegador y pertenecen al origen usado, incluido el puerto. El navegador puede eliminar almacenamiento local por configuración, presión de espacio o acción del usuario, incluso si se solicita persistencia. La bitácora carece de autenticación, respaldo remoto y sincronización con servidor. Usa exclusivamente datos ficticios. Las revisiones proporcionan trazabilidad funcional local.

Registro interno de XIE. No constituye una certificación de la calidad del agua.

Consulta [arquitectura](docs/architecture.md), [modelo de datos](docs/data-model.md), [operación sin conexión y sincronización](docs/offline-sync.md) y [fuentes públicas](docs/sources.md).

TASK-003.3 habilita la [sincronización bidireccional en primer plano](docs/sync-engine.md) para espacios autenticados abiertos.

En el espacio autenticado, un gestor puede comparar conflictos sin conexión y, con una sesión en línea, conservar la versión del servidor, reaplicar la intención local o ingresar una nueva corrección. Las intenciones sustituidas se guardan en el historial cifrado. La bóveda avisa al 80 % de su límite de 12 MiB. Consulta los límites de recuperación en [motor de sincronización](docs/sync-engine.md).
