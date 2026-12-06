# Demostración alojada de XIE

**TASK-005.1:** el procedimiento de cinco migraciones documenta el despliegue inicial. La rama con la sexta migración debe probarse en un entorno efímero. Espera a TASK-005.2 y a la autorización correspondiente antes de ejecutar `db push` en el entorno alojado. [Activación futura del catálogo](plant-configuration.md)

La [demostración estable](https://xie-demo-nine.vercel.app) fue desplegada en Production según el responsable del proyecto. El [informe de validación inicial](validation/initial-hosted-demo-2026-12-05.md) distingue lo verificado en CI y en la URL pública de las comprobaciones alojadas comunicadas por el responsable. La verificación directa del aislamiento mediante la API alojada sigue pendiente.

Este entorno es para evaluación con datos ficticios. Separa el proyecto de Supabase y el proyecto de Vercel de cualquier entorno institucional. Antes de crear recursos, autoriza por separado la creación del proyecto gratuito de Supabase, la aplicación de migraciones y aprovisionamiento, y la importación y despliegue en Vercel. Si la cuenta o el tipo de repositorio exige un plan de pago, detén el proceso. La publicación del PR de preparación no autoriza estas acciones.

## 1. Preparar Supabase en Windows

1. Después de fusionar la preparación, abre PowerShell en el repositorio, cambia a `main` con `git switch main` y actualízala con `git pull --ff-only origin main`. Confirma Node.js 24 con `node --version` e instala las dependencias con `npm.cmd ci`. Instala el cliente PostgreSQL para que `psql.exe` esté disponible en PATH.
2. En el panel de Supabase, crea un proyecto **XIE Demo** separado y en el plan gratuito. Guarda la contraseña de la base en tu gestor de contraseñas. Copia la referencia pública de 20 caracteres desde **Project Settings → General** y verifica que coincide con la URL del panel. Desde **Connect**, guarda el nombre de host del *Session pooler* si tu conexión no admite el host directo. Descarga el certificado CA desde la configuración de la base. [Conexión con psql](https://supabase.com/docs/guides/database/psql)
3. En el SQL Editor **de ese proyecto**, ejecuta esta consulta de solo lectura. Para un primer despliegue, espera catálogo y roles XIE ausentes. Si ya existen, revisa el historial de migraciones antes de continuar. `postgres` alojado tiene permisos administrados y las pruebas locales no garantizan los privilegios de este proyecto. [Roles administrados](https://supabase.com/docs/guides/database/postgres/roles-superuser)

```sql
select current_user, current_database(), version(),
       to_regclass('public.organizations') as catalogo_xie,
       exists (select 1 from pg_roles where rolname = 'xie_sync_writer') as rol_xie,
       has_schema_privilege(current_user, 'public', 'CREATE') as puede_crear_en_public;
```

4. Usa la misma versión de CLI que CI. `login` autoriza la CLI local y `link` vincula el checkout. Introduce las credenciales solo en los prompts locales. Revisa que el proyecto listado, la referencia vinculada y el panel de la demo coincidan cada vez que cambies de proyecto. El identificador de proyecto no es una contraseña.

```powershell
$demoRef = Read-Host 'Referencia del proyecto dedicado XIE Demo'
if ($demoRef -cnotmatch '^[a-z0-9]{20}$') { throw 'Referencia de proyecto inválida.' }
npx.cmd --yes supabase@2.122.0 login
npx.cmd --yes supabase@2.122.0 projects list
npx.cmd --yes supabase@2.122.0 link --project-ref $demoRef
if ($LASTEXITCODE -ne 0) { throw 'Falló el enlace con Supabase.' }
if ((Get-Content -Raw supabase/.temp/project-ref).Trim() -cne $demoRef) { throw 'El checkout apunta a otro proyecto.' }
npx.cmd --yes supabase@2.122.0 migration list --linked
npx.cmd --yes supabase@2.122.0 db push --linked --dry-run
```

El dry run enumera el trabajo pendiente, sin ejecutar SQL. Para un proyecto nuevo espera, en orden, `20261204000100`, `20261204000200`, `20261204000300`, `20261204000400` y `20261205000500`. Tras la autorización de escritura, y solo si el destino y la lista son correctos, ejecuta el push interactivo. El `--yes` que precede el nombre del paquete en estos comandos pertenece a npx. Conserva la confirmación de Supabase. [Referencia de Supabase CLI](https://supabase.com/docs/reference/cli/supabase-db-push)

```powershell
if ((Get-Content -Raw supabase/.temp/project-ref).Trim() -cne $demoRef) { throw 'El checkout apunta a otro proyecto.' }
if ((Read-Host "Escribe MIGRAR $demoRef") -cne "MIGRAR $demoRef") { throw 'Migración cancelada.' }
npx.cmd --yes supabase@2.122.0 db push --linked
if ($LASTEXITCODE -ne 0) { throw 'Revisa el historial remoto y el diagnóstico antes de reintentar.' }
npx.cmd --yes supabase@2.122.0 migration list --linked
```

Usa el historial de migraciones para diagnosticar un fallo. Evita `db reset`, `migration repair` y cambios de roles, permisos o políticas como vías de recuperación rápida.

### Compatibilidad que debe confirmar el primer despliegue

| Migración | Comprobación |
| --- | --- |
| `tenant_backend` | Las claves referencian `auth.users`. RLS limita consultas del catálogo a miembros activos. |
| `membership_measurement_integrity` | Se aplican el rol de gestor, sus restricciones y las claves compuestas por planta. |
| `sync_protocol` | El ejecutor puede crear `xie_sync_writer`, concederlo a `postgres`, transferirle la función de escritura y retirar `CREATE` en `public`. El rol queda sin login, herencia automática ni bypass de RLS. |
| `ptap_change_journal` | El ejecutor puede crear el disparador y las funciones del diario. `xie_sync` permanece fuera de los esquemas expuestos por Data API. |
| `conflict_receipt_recovery` | El RPC de recibos se transfiere a `xie_sync_writer` y restringe la ejecución directa a `authenticated`. |

Después del push, verifica propietarios y permisos desde el SQL Editor:

```sql
select rolname, rolcanlogin, rolinherit, rolbypassrls,
       has_schema_privilege(rolname, 'public', 'CREATE') as puede_crear_en_public
from pg_roles where rolname = 'xie_sync_writer';

select p.proname, pg_get_userbyid(p.proowner) as propietario, p.prosecdef,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as autenticado,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anonimo
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in
  ('apply_operation_log', 'pull_operation_log_changes', 'recover_operation_log_receipt');

select relname, relrowsecurity from pg_class
where relnamespace = 'public'::regnamespace and relname in
  ('organization_members', 'organizations', 'aqueducts', 'plants',
   'plant_parameters', 'operation_logs', 'measurements', 'log_revisions', 'applied_operations');
```

Espera `SECURITY DEFINER` en los tres RPC, `xie_sync_writer` como propietario de escritura y recuperación, ejecución autenticada y rechazo anónimo, y RLS activo en las tablas listadas. Verifica los límites entre organizaciones con sesiones ordinarias en la [lista móvil](mobile-test-checklist.md). Un fallo de privilegios en alojamiento bloquea el despliegue hasta que se diagnostique con los controles intactos.

## 2. Configurar Auth y el catálogo ficticio

El `supabase/config.toml` configura la pila local. En el panel alojado, abre **Authentication → Sign In / Providers**, desactiva **Allow new users to sign up** y **Allow anonymous sign-ins**, y conserva Email/Password habilitado. En **URL Configuration**, define **Site URL** con el origen HTTPS estable de la demo cuando esté asignado. Restringe cualquier redirect a los orígenes exactos necesarios. La app usa inicio de sesión por contraseña. [Configuración de Auth](https://supabase.com/docs/guides/auth/general-configuration)

En **Authentication → Users → Add user → Create new user**, crea estas cuentas con confirmación administrativa de correo y contraseñas generadas distintas. Usa **Auto Confirm User** si aparece en el formulario. No envíes invitaciones a los dominios reservados. Comparte las credenciales solo por un canal autorizado. [Administración de usuarios](https://supabase.com/docs/guides/auth/users)

| Cuenta ficticia | Organización |
| --- | --- |
| `xie-frailejon-1@example.com` | Acueducto comunitario El Frailejón — Demo |
| `xie-frailejon-2@example.com` | Acueducto comunitario El Frailejón — Demo |
| `xie-arrayanes-1@example.com` | Acueducto comunitario Los Arrayanes — Demo |

Tras confirmar el aprovisionamiento, ejecuta el script de PowerShell desde la raíz. Comprueba el destino mostrado y escribe `APROVISIONAR <referencia>` para abrir la conexión. Psql solicita la contraseña sin incluirla en el comando. Si usas IPv4 y la conexión directa no está disponible, agrega `-SessionPoolerHost` con el host de **Connect → Session pooler**, sin puerto ni usuario.

```powershell
.\scripts\provision-hosted-demo.ps1 -ProjectRef $demoRef -RootCertificate 'C:\ruta\prod-supabase.cer'
```

El script usa el host directo que corresponde a la referencia o el usuario del pooler asociado a ella, con validación TLS. Una sola transacción vincula las cuentas a sus organizaciones y crea los acueductos, PTAP y parámetros de muestra. El SQL rechaza cuentas ajenas, organizaciones ajenas y membresías inesperadas. Se puede repetir sin duplicar filas ni volver a activar una membresía revocada. Los registros operativos se crean después desde la app. La integración de CI sigue usando exclusivamente loopback.

## 3. Preparar Vercel e instalar la app

1. Tras autorizar el despliegue, en Vercel elige **Add New → Project**. Vincula GitHub y concede a la integración acceso al repositorio privado `mateoh04/XIE`. Comprueba que tu cuenta puede importarlo en el plan gratuito antes de confirmar. Usa rama de producción `main`, directorio raíz del repositorio y framework **Vite**. [Importar con Git](https://vercel.com/docs/git)
2. Revisa Node.js **24.x**, instalación `npm ci`, compilación `npm run build` y salida `dist`. `package.json` fija Node 24 y `vercel.json` fija los comandos además de las rutas SPA. [Versiones de Node en Vercel](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions)
3. En **Environment Variables** del entorno **Production**, agrega únicamente `VITE_SUPABASE_URL` con el origen HTTPS de la API del proyecto dedicado y `VITE_SUPABASE_PUBLISHABLE_KEY` con su clave **Publishable**. XIE desactiva la exposición automática por prefijo y define solo esos dos nombres exactos con valores validados. Conserva cualquier clave secreta, contraseña y token en el proveedor o gestor de contraseñas. [Configuración de Vite](https://vite.dev/config/shared-options#envprefix)
4. Confirma **Deploy** desde `main`, anota el dominio HTTPS estable asignado y completa **Site URL** en Supabase. Verifica `/acceso`, `/historial`, `/sw.js`, `/manifest.webmanifest` y un ícono desde ese dominio. El HTML y el service worker se revalidan. Los recursos versionados de `/assets/` se cachean como inmutables. Un dominio de preview y el dominio estable tienen almacenamiento separado. [Rutas de Vite en Vercel](https://vercel.com/docs/frameworks/frontend/vite)
5. Ejecuta la [lista de pruebas en Android y iOS](mobile-test-checklist.md). Registra el dominio, SHA, fechas y resultados de la prueba sin incluir contraseñas ni frases locales.

## Comprobaciones locales

`npm.cmd run build` y `npm.cmd run preview` permiten comprobar los artefactos en localhost. TypeScript, ESLint, Vitest y Playwright se ejecutan desde CI junto con la integración Supabase efímera. La prueba local del build no representa una validación de TLS, autenticación alojada, permisos administrados ni cache del CDN.

### Diagnóstico del build en Vercel

El entorno de compilación puede contener los metadatos de framework que documenta Vercel, como `VITE_VERCEL_ENV` y `VITE_VERCEL_URL`. El log de Preview también confirmó la presencia de `VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG`. Vite admite esos nombres exactos durante la compilación y descarta sus valores del bundle. XIE no usa esa configuración ni habilita observabilidad. El build rechaza otros nombres `VITE_`, incluso sufijos de variables permitidas, y bloquea claves `sb_secret_` y JWT `service_role`. Un diagnóstico muestra solo el nombre si tiene un formato seguro. Evita `--debug`, `DEBUG=vite:env` y cualquier volcado del entorno al investigar. [Metadatos de framework de Vercel](https://vercel.com/docs/environment-variables/framework-environment-variables)

Para reproducir con metadatos ficticios en PowerShell, ejecuta:

```powershell
$env:VITE_VERCEL_ENV = 'production'
$env:VITE_VERCEL_URL = 'xie-fixture.example.invalid'
$env:VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG = '{"fixture":"descartar-del-bundle"}'
try { npm.cmd run build } finally {
    Remove-Item Env:VITE_VERCEL_ENV, Env:VITE_VERCEL_URL, Env:VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG
}
```

Si el build rechaza una variable, revisa ese nombre en **Settings → Environment Variables** en el entorno del despliegue fallido, incluidas variables compartidas por el equipo. Si señala una variable de Supabase, comprueba en el panel correspondiente que la URL sea el origen HTTPS de la API y que la clave sea del tipo **Publishable**. Si señala otro nombre, identifica su origen y elimina la configuración sobrante del frontend. Para un metadato nuevo de la plataforma, verifica su origen y mantén su valor fuera del navegador. Si Vercel advierte que `engines.node` prevalece sobre el panel, comprueba que el build usa 24.x y alinea **Settings → Build and Deployment → Node.js Version** con esa versión.

Después de aprobar y fusionar TASK-DEMO.2, abre **Deployments** y selecciona el nuevo despliegue **Production** generado desde `main`. Verifica que el SHA incluya la corrección. Si debes reintentar, usa **Redeploy** sobre esa entrada, con **Use existing Build Cache** desmarcado para la primera comprobación. Un redeploy del commit fallido conserva su código anterior. Confirma el estado **Ready**, revisa el log de `npm run build` y verifica la URL HTTPS estable, `/acceso`, `/sw.js` y la lista móvil. La verificación alojada termina con ese build real. [Gestión de despliegues](https://vercel.com/docs/deployments/managing-deployments)
