# Backend multi-organización

TASK-002 habilita un acceso en línea separado de la demostración. La bitácora, los borradores, las revisiones y el outbox de demostración siguen en la misma base IndexedDB. El acceso autenticado consulta el catálogo remoto sin leer ni transferir esos datos.

## Modelo PostgreSQL

| Tabla | Alcance |
| --- | --- |
| organizations | Organizaciones administradas por el backend |
| organization_members | Vincula identidades de Supabase Auth con organizaciones |
| aqueducts, plants, plant_parameters | Catálogo operativo e identificación de la organización en cada nivel |
| operation_logs, measurements, log_revisions | Agregado operativo, unidades y versiones históricas, y revisiones |

Las claves foráneas compuestas impiden asociar filas de organizaciones distintas. Las mediciones conservan la identificación, etiqueta, unidad y versión del parámetro como datos históricos. Las migraciones habilitan RLS en todas las tablas. El rol `anon` carece de acceso y el acceso directo de `authenticated` a las tablas de negocio se limita a SELECT. Las políticas filtran membresías por `auth.uid()` y cada fila de negocio por sus membresías activas. La asignación o revocación de membresías corresponde a un administrador confiable. El agregado remoto se escribe a través del RPC y la interfaz todavía carece de sincronización.

## Autenticación y límites

La persona inicia sesión con correo y contraseña de una cuenta provisionada en Supabase. El SDK mantiene la sesión en memoria de la pestaña y renueva sus credenciales mientras está activa. Una carga nueva pide autenticarse de nuevo. El cierre de sesión usa el alcance local del SDK. Las restricciones entre organizaciones están en PostgreSQL. La interfaz presenta un catálogo de solo lectura.

La configuración frontal admite una clave publicable o una clave JWT heredada con rol `anon`. Usa HTTPS fuera de loopback. Vite rechaza claves privilegiadas detectables antes de compilar. Todo valor `VITE_` puede llegar al navegador. Configura las credenciales administrativas exclusivamente en herramientas o servicios confiables. Workbox mantiene la precarga de archivos estáticos y no guarda respuestas de Auth o de la API.

## Roles, revocación e integridad de mediciones

La migración adicional conserva las membresías existentes como gestores activos. Una membresía nueva tiene rol `gestor` y queda inactiva hasta que un administrador la habilite. Una cuenta ordinaria puede consultar sus propias membresías y carece de permisos para cambiarlas. PostgreSQL comprueba el rol y el estado en cada consulta de negocio. Desactivar una membresía impide las consultas siguientes incluso si el JWT sigue vigente. Una revocación no retira información que ya salió del servidor.

Cada medición indica la planta del registro. Dos claves foráneas usan la misma organización y planta, una para vincular el registro y otra para vincular el parámetro. La relación del registro con el acueducto completa la cadena de integridad. Los campos de etiqueta, unidad y versión siguen siendo instantáneas históricas. La migración rellena la planta desde el registro y falla si encuentra asociaciones históricas incompatibles. Los parámetros referenciados deben conservarse y pueden desactivarse.

## Verificación continua y alternativa local

La pestaña **Actions** del repositorio y la sección **Checks** del PR muestran los trabajos **Frontend regression** y **Supabase integration**. La CI se activa para PR hacia main, pushes a main y ejecución manual desde una rama donde GitHub tenga registrada la configuración. Corre en Ubuntu con Node.js 24 y Supabase CLI 2.122.0. La integración arranca PostgreSQL, Auth y Data API en un stack local efímero, aplica migraciones y espera la disponibilidad de los servicios.

El comando `npm run test:integration` ejecuta las pruebas SQL con `psql`, crea dos usuarios ficticios confirmados y una jerarquía por organización, construye con la clave pública y ejecuta ambas pruebas Playwright autenticadas. El script acepta únicamente endpoints loopback de la instancia local. El proceso administrativo conserva la clave privilegiada fuera del navegador y de Playwright. Los reportes de autenticación son temporales y las capturas, trazas y videos están deshabilitados.

Para reproducir localmente, instala Docker, el cliente PostgreSQL y la CLI fijada de Supabase. Usa un entorno local vacío de prueba y ejecuta:

```sh
npm ci
npx playwright install --with-deps chromium
supabase start
npm run test:integration
supabase stop
```

En Windows puedes usar Docker Desktop y WSL 2. En esa plataforma instala las dependencias de Chromium con `npx playwright install chromium`. La demostración sigue funcionando sin configuración de Supabase. Para exploración manual del catálogo, copia `.env.example` a `.env.local` y define solo la URL y la clave pública del proyecto local.

`npm run test` ejecuta las mismas aserciones SQL en PGlite con roles y claims de prueba. La verificación de emisión de JWT, PostgREST y login real corresponde a **Supabase integration**.

## Requisitos para TASK-003

TASK-003.2 habilita la edición en una [bóveda local protegida](local-workspace.md) tras comprobar la membresía. La API remota sigue usando sesiones de Supabase en memoria, el cliente conserva los cambios pendientes hasta confirmar acuse y descarga registros autorizados desde el diario.

TASK-003.1 habilita `apply_operation_log` con comprobación de membresía, control de versión, transacción del agregado y recibo privado. La integración de CI también ejecuta el RPC con tokens ordinarios y verifica concurrencia y reversión. [Contrato del RPC](sync-protocol.md)

TASK-003.3 envía y reconcilia operaciones a partir de la bóveda con una sesión vigente. PostgreSQL verifica de nuevo la membresía al aceptar una operación.

## Auditoría de dependencias

TASK-002.1 actualizó Terser dentro del rango compatible y redujo de cinco a cuatro los paquetes con hallazgos moderados. Los avisos restantes afectan a `glob` y `minimatch`, con propagación a `workbox-build` y `vite-plugin-pwa`. Afectan al procesamiento de patrones y recorrido local durante la compilación de la PWA. El flujo usa patrones de compilación fijos, sin entrada del usuario. npm propone cambiar de versión mayor del plugin para resolver la cadena completa. [Glob](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) · [Minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249) · [Terser](https://github.com/advisories/GHSA-6jpm-p5cq-9q44)

Referencias de configuración de Supabase. [Desarrollo local](https://supabase.com/docs/guides/local-development) · [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Claves de API](https://supabase.com/docs/guides/api/api-keys).

## Sincronización de TASK-003.3

La migración de TASK-003.3 añade un diario privado por organización y el RPC `pull_operation_log_changes`. [Cursor y autorización](sync-engine.md)
