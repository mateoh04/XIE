# Entrega académica de XIE

XIE es el proyecto del Taller de Proyectos Interdisciplinarios de la Universidad Nacional de Colombia. Está orientado a organizaciones comunitarias de acueducto, inicialmente en Sumapaz, Bogotá. El objetivo es reducir trabajo administrativo con tres líneas de acción. **Orientar** reúne procedimientos y ayuda. **Organizar** reúne la bitácora, el archivo documental y el calendario. **Agilizar** facilita registrar, consultar y exportar información con conectividad intermitente. La reducción de carga y la utilidad para gestores reales son objetivos de investigación pendientes de medición.

## Alcance de la demostración

| Área | Funcionalidad implementada |
| --- | --- |
| Bitácora PTAP | Registro por planta, configuración versionada de parámetros, mediciones históricas, correcciones y revisiones. |
| Acceso y sincronización | Demostración con datos ficticios y espacio multi-organización. Bóveda local, pendientes y resolución explícita de conflictos. |
| Informes | PDF resumido y detallado y Excel, incluidos informes provisionales cuando corresponda. |
| Gestión documental | Metadatos, clasificación, búsqueda, archivo y restauración, con copias offline solicitadas expresamente. |
| Obligaciones | Calendario con actividades internas y vencimientos documentales. Consulta de la copia offline y escrituras en línea. |
| Orientación y Ayuda | Once guías con fuentes y diagnóstico orientativo, listas temporales, preparación manual de actividades y nueve temas de ayuda offline. |

TASK-010 cierra el alcance funcional previsto para la demo académica. La validación física de este incremento está pendiente.

## Arquitectura y seguridad

La aplicación usa React, TypeScript, Vite, React Router y CSS local. Dexie administra IndexedDB, Zod valida datos y Workbox prepara los recursos de la PWA. La infraestructura usa Supabase Auth, PostgreSQL, RLS y RPC con alcance por organización. La demostración funciona con datos ficticios separados del espacio autenticado.

La aplicación conserva la bitácora autenticada y sus pendientes en una bóveda cifrada, desbloqueada con una frase local independiente de la contraseña de acceso. Con conexión, sesión válida y espacio abierto, la sincronización envía agregados versionados, recupera acuses idempotentes y descarga cambios desde un cursor. Los conflictos requieren una decisión explícita y conservan la intención local según el flujo documentado. [Arquitectura](architecture.md) · [Backend y aislamiento](backend.md) · [Bóveda](local-workspace.md) · [Motor de sincronización](sync-engine.md) · [Modelo de amenazas](security-threat-model.md)

El navegador puede borrar o limitar el almacenamiento. Una frase perdida impide abrir el contenido cifrado con ella. Deben comprobarse los pendientes antes de retirar el acceso local. Los archivos exportados y descargados quedan fuera del cifrado de XIE.

## Evidencias y límites

Los informes registran comprobaciones físicas iniciales comunicadas por el responsable sobre la interfaz, la bitácora y los informes, documentos, calendario y orientación. Las pruebas automatizadas del repositorio cubren regresiones de frontend, almacenamiento y flujos de autenticación, aislamiento y RPC en Supabase efímero. [Validación inicial](validation/initial-hosted-demo-2026-12-05.md) · [Interfaz e informes](validation/hosted-ux-validation-2026-12-06.md) · [Documentos](validation/hosted-document-management-2026-12-06.md) · [Calendario](validation/hosted-obligations-calendar-2026-12-06.md) · [Orientación](validation/hosted-administrative-guidance-2026-12-06.md)

El catálogo orienta y exige confirmar la vigencia de las fuentes con la entidad competente. Los informes tienen uso interno. El alcance validado deja pendientes ensayos con gestores reales, una auditoría exhaustiva de seguridad, validación con ASOUAN y un piloto comunitario. XIE carece de certificación normativa. BUG-002 permanece abierto junto con las demás incidencias registradas. [Incidencias conocidas](known-issues.md)

## Instalación y despliegue para desarrolladores

Con Node.js 24 LTS y npm, ejecuta `npm ci` y `npm run dev` en el repositorio. Para verificar el modo offline usa `npm run build` y `npm run preview`. Ejecuta `npm run typecheck`, `npm run lint`, `npm run test` y `npm run test:e2e -- tests/e2e/offline.spec.ts` después de instalar Chromium con `npx playwright install chromium`.

Para flujos autenticados de desarrollo, usa Supabase local y configura `.env.local` con la URL y la clave pública siguiendo `.env.example`. La demo simple arranca sin esas variables. Para desplegar, usa un entorno dedicado con el contrato de configuración documentado, build de producción y salida `dist`. Conserva las claves privilegiadas fuera del frontend. [README](../README.md) · [Backend local](backend.md) · [Despliegue de demostración](deployment-demo.md)

## Trabajo futuro

TASK-011 contempla validación comunitaria y medición de usabilidad con gestores reales. TASK-012 comprende los ajustes pendientes y la preparación de un piloto. El manual ilustrado, la guía rápida, los PDF y las diapositivas se prepararán como materiales separados. [Hoja de ruta](roadmap.md) · [Centro de ayuda](help-center.md)
