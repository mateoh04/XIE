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
- Informes internos por PTAP y periodo, con PDF resumido o detallado, Excel consolidado y entrega offline tras preparar el archivo. [Informes](docs/reporting.md)

**Orientación** incluye once guías consultables sin conexión, con búsqueda, listas temporales y un diagnóstico orientativo. El responsable comunicó una validación física inicial satisfactoria del módulo desplegado, incluida la consulta sin conexión en iPhone. [Alcance y actualización del catálogo](docs/administrative-guidance.md) · [Validación de TASK-009](docs/validation/hosted-administrative-guidance-2026-12-06.md)

**Ayuda** reúne nueve temas disponibles sin conexión una vez preparada la PWA. TASK-010 cierra el alcance funcional previsto para la demo académica. Su validación física está pendiente. [Centro de ayuda](docs/help-center.md) · [Entrega académica](docs/academic-delivery.md)

## Verificación manual sin conexión

1. Ejecuta `npm run build` y `npm run preview`. Abre la dirección indicada en Chromium.
2. Espera a ver **Lista para usar sin conexión** en Inicio.
3. Crea un registro con un responsable ficticio y caudal `1,25`. Verifica que aparezca en Historial.
4. Selecciona **Offline** en la pestaña Network de DevTools y recarga Historial.
5. Abre el registro anterior. Crea otro registro con caudal `0` y corrige el primero, indicando el motivo.
6. Abre la versión 1 de la corrección y comprueba que conserva `1,25 L/s`.
7. Recarga la página y confirma que el registro corregido, su revisión anterior y el registro creado sin red siguen disponibles. Comprueba las tres operaciones pendientes en Ajustes.
8. Para comprobar la interfaz móvil, repite el flujo con la vista adaptable de DevTools.

## Entornos de demostración

La demostración alojada de XIE está disponible con datos ficticios. El responsable comunicó el 6 de diciembre de 2026 la validación física inicial satisfactoria de la interfaz, la gestión documental y el calendario de obligaciones. Los informes detallan el alcance y las comprobaciones pendientes. [Demostración](https://xie-demo-nine.vercel.app) · [Validación de TASK-006](docs/validation/hosted-ux-validation-2026-12-06.md) · [Validación de TASK-007 y TASK-007.1](docs/validation/hosted-document-management-2026-12-06.md) · [Validación de TASK-008](docs/validation/hosted-obligations-calendar-2026-12-06.md) · [Validación inicial](docs/validation/initial-hosted-demo-2026-12-05.md) · [Incidencias](docs/known-issues.md) · [Hoja de ruta](docs/roadmap.md)

**Modo demostración** usa el catálogo ficticio incluido y guarda sus registros en IndexedDB. Funciona sin configurar Supabase. Sus datos y pendientes son locales.

**Acceso de organizaciones** usa cuentas ficticias provisionadas por un administrador y un catálogo autorizado por Supabase. La bóveda cifrada permite consultar y editar sin conexión. Con sesión autorizada y la bóveda abierta, XIE sincroniza las operaciones y retira pendientes tras guardar un acuse. Un gestor puede comparar conflictos sin conexión y resolverlos en línea conservando la versión del servidor, reaplicando la intención local o introduciendo una corrección manual. Las intenciones sustituidas quedan archivadas en la bóveda. [Espacio local](docs/local-workspace.md) · [Sincronización](docs/sync-engine.md)

La preparación de un entorno dedicado está en la [guía de despliegue de demostración](docs/deployment-demo.md). Las pruebas de aceptación en teléfonos están en la [lista de verificación móvil](docs/mobile-test-checklist.md). El [backend local](docs/backend.md) y GitHub Actions usan Supabase efímero.

## Límites

Usa exclusivamente datos ficticios. La primera visita y la instalación del service worker requieren conexión. El alojamiento requiere HTTPS. Los datos locales pertenecen al perfil del navegador y al origen, incluido el puerto. El navegador puede desalojar el almacenamiento. La bóveda avisa al 80 % de su límite de 12 MiB y carece de restauración por respaldo.

Registro interno de XIE. No constituye una certificación de la calidad del agua.

Consulta [arquitectura](docs/architecture.md), [modelo de datos](docs/data-model.md), [operación sin conexión y sincronización](docs/offline-sync.md) y [fuentes públicas](docs/sources.md).
