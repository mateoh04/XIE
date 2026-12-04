# Backend multi-organización

TASK-002 habilita un acceso en línea separado de la demostración. La bitácora, los borradores, las revisiones y el outbox de demostración siguen en la misma base IndexedDB. El acceso autenticado consulta el catálogo remoto sin leer ni transferir esos datos.

## Modelo PostgreSQL

| Tabla | Alcance |
| --- | --- |
| organizations | Organizaciones administradas por el backend |
| organization_members | Vincula identidades de Supabase Auth con organizaciones |
| aqueducts, plants, plant_parameters | Catálogo operativo e identificación de la organización en cada nivel |
| operation_logs, measurements, log_revisions | Agregado operativo, unidades y versiones históricas, y revisiones |

Las claves foráneas compuestas impiden asociar filas de organizaciones distintas. Las mediciones conservan la identificación, etiqueta, unidad y versión del parámetro como datos históricos. La migración habilita RLS en todas las tablas. El rol `anon` carece de acceso, `authenticated` tiene únicamente SELECT. Las políticas filtran membresías por `auth.uid()` y cada fila de negocio por sus membresías activas. La asignación o revocación de membresías corresponde a un administrador confiable. Todavía no existe un protocolo de escritura del agregado ni sincronización.

## Autenticación y límites

La persona inicia sesión con correo y contraseña de una cuenta provisionada en Supabase. El SDK mantiene la sesión en memoria de la pestaña y renueva sus credenciales mientras está activa. Una carga nueva pide autenticarse de nuevo. El cierre de sesión usa el alcance local del SDK. Las restricciones entre organizaciones están en PostgreSQL. La interfaz presenta un catálogo de solo lectura.

La configuración frontal admite una clave publicable o una clave JWT heredada con rol `anon`. Usa HTTPS fuera de loopback. Vite rechaza claves privilegiadas detectables antes de compilar. Todo valor `VITE_` puede llegar al navegador. Configura las credenciales administrativas exclusivamente en herramientas o servicios confiables. Workbox mantiene la precarga de archivos estáticos y no guarda respuestas de Auth o de la API.

## Arranque local en Windows

1. **Intervención del usuario.** Instala y abre [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/). Habilita WSL 2 o el backend que recomiende su instalador. Si el sistema pide habilitar virtualización, permisos de administrador o reiniciar, completa esas acciones antes de seguir.
2. En la raíz de XIE, corre `docker version`, `npx supabase --version`, `npx supabase start` y `npx supabase status`. Esto arranca el proyecto local de `supabase/config.toml` y aplica la migración con una base local nueva.
3. Copia el archivo con `Copy-Item .env.example .env.local`. En `.env.local` define la URL de la API local y solo la clave publicable o anon mostrada por el CLI. Ejecuta `npm ci` y `npm run dev`.
4. **Intervención del usuario.** En la URL local de Studio que muestra el CLI, crea dos usuarios ficticios con correos bajo `example.test`, confirmación local y contraseñas generadas para la prueba. Usa el editor SQL de esa instancia local para crear dos organizaciones y vincular un UUID de usuario a cada una mediante `public.organization_members`. Agrega un acueducto y una planta por organización si quieres verificar el catálogo.
5. En cada pestaña independiente, entra por **Acceso de organizaciones** con una cuenta diferente y verifica que cada una vea únicamente su organización. Prueba el cierre de sesión y comprueba que la demostración conserva sus datos. La demostración funciona también sin `.env.local`.

Para automatizar la comprobación de RLS sobre la base local completa, instala el cliente PostgreSQL `psql` si no está disponible. Copia la URL **local** de base de datos del CLI a una variable de entorno privada y, con la migración aplicada, ejecuta desde PowerShell:

```powershell
psql "$env:XIE_LOCAL_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/sql/tenant-rls.sql
```

La prueba crea identidades ficticias y dos jerarquías en una transacción que se revierte al terminar. Ejecuta las lecturas como `authenticated`, verifica denegaciones de escritura y de acceso anónimo, y comprueba las relaciones entre organizaciones. Ejecuta este archivo únicamente contra la base local de prueba.

`npm run test` ejecuta el mismo SQL con PGlite. Esta prueba usa el motor PostgreSQL y las políticas de la migración. Un adaptador de prueba proporciona los roles y `auth.uid()`. La emisión de tokens por GoTrue, el Data API de Supabase y el inicio de sesión real requieren el entorno anterior.

Para automatizar el acceso completo, configura en la sesión de PowerShell las variables `XIE_TEST_EMAIL_A`, `XIE_TEST_PASSWORD_A`, `XIE_TEST_ORG_A`, `XIE_TEST_EMAIL_B`, `XIE_TEST_PASSWORD_B` y `XIE_TEST_ORG_B` con las dos cuentas ficticias y sus organizaciones. Usa una instancia local, evita guardar contraseñas en Git o en el historial de la terminal y ejecuta:

```powershell
$env:XIE_AUTH_E2E = '1'
npm run test:e2e -- --grep 'Supabase Auth y Data API'
```

Playwright recompila con la configuración pública de `.env.local`. Mantén los artefactos de pruebas de autenticación en el equipo local.

## Auditoría de dependencias

La auditoría de TASK-001 informó cinco paquetes con severidad moderada. Los avisos afectan a `glob`, `minimatch` y `terser`, con propagación a `workbox-build` y `vite-plugin-pwa`. npm propone un cambio mayor de la integración PWA para resolver la cadena de Workbox. Se evitó aplicar ese cambio automáticamente para conservar el comportamiento offline verificado. Los avisos se pueden consultar en [glob](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [minimatch](https://github.com/advisories/GHSA-g3hv-75wg-m249) y [Terser](https://github.com/advisories/GHSA-6jpm-p5cq-9q44).

Referencias de configuración de Supabase. [Desarrollo local](https://supabase.com/docs/guides/local-development) · [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Claves de API](https://supabase.com/docs/guides/api/api-keys).
