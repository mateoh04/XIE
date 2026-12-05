# Validación inicial de la demostración alojada de XIE

**Fecha de las pruebas manuales:** 5 de diciembre de 2026, hora de Bogotá.

## Alcance y fuentes

La validación cubrió la bitácora PTAP autenticada con datos ficticios, el uso sin conexión, la reconexión y una estrategia de resolución de conflictos. El responsable del proyecto ejecutó las pruebas manuales en Windows con Brave y en un iPhone con Safari y XIE instalada como PWA. También ejecutó consultas de solo lectura en Supabase SQL Editor. Las capturas se compartieron durante la validación supervisada y los originales no están disponibles en el repositorio.

Durante el cierre documental se verificaron por separado el estado del PR #7, sus registros de CI, los estados de despliegue de Vercel publicados en GitHub y una respuesta HTTP 200 del dominio estable. La comprobación pública de disponibilidad se hizo sin sesión. Las pruebas manuales y las consultas de PostgreSQL se atribuyen al responsable del proyecto.

## Infraestructura de la demostración

| Componente | Registro | Evidencia |
| --- | --- | --- |
| Repositorio y rama | `mateoh04/XIE`, `main`; commit observado en Production `1066c4f` | GitHub confirma que `1066c4fe1bc2db6c117aa870f21dedc4a6cca69d` fusionó el PR #7 en `main` y registra un despliegue exitoso para ese SHA. El responsable confirmó que correspondía a Production. [Estado de Vercel](https://vercel.com/xie-d1fb/xie-demo/Hy8WF9w1KBKjDUtP8BMjgxSC22dy) |
| Frontend | Vercel Hobby, dominio HTTPS estable | Plan comunicado por el responsable. Respuesta pública HTTP 200 comprobada durante el cierre. [Demostración](https://xie-demo-nine.vercel.app) |
| Backend | Supabase Free, proyecto **XIE Demo**, West US (Oregon) | Configuración y región comunicadas por el responsable. |
| Migraciones y aprovisionamiento | Cinco migraciones aplicadas; conexión TLS con certificado verificado | El repositorio contiene las cinco migraciones y el procedimiento TLS. La aplicación al proyecto alojado fue comunicada por el responsable. |
| Controles de acceso | Tres RPC verificados, RLS en nueve tablas, registro público y acceso anónimo deshabilitados | Configuración y comprobaciones alojadas comunicadas por el responsable. CI verifica las políticas y los RPC en una instancia efímera. |
| Entorno | `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` configuradas solo en Production | Alcance de configuración comunicado por el responsable. |

El aprovisionamiento inicial produjo **2 organizaciones, 2 acueductos, 2 PTAP, 3 membresías de gestores, 6 parámetros y 0 registros operativos**. Las organizaciones fueron Acueducto comunitario El Frailejón — Demo y Acueducto comunitario Los Arrayanes — Demo. Se usaron exclusivamente datos ficticios.

## Pruebas manuales comunicadas

| ID | Prueba | Resultado |
| --- | --- | --- |
| VAL-001 | Despliegue del frontend en Production | Aprobada |
| VAL-002 | Autenticación real mediante Supabase | Aprobada |
| VAL-003 | Consulta de organizaciones autorizadas | Aprobada |
| VAL-004 | Creación y desbloqueo de espacio local cifrado | Aprobada |
| VAL-005 | Creación de registro con conexión | Aprobada |
| VAL-006 | Verificación de persistencia en PostgreSQL | Aprobada |
| VAL-007 | Creación de registro sin conexión en computador | Aprobada |
| VAL-008 | Recuperación de registros después de recargar sin internet | Aprobada |
| VAL-009 | Sincronización después de recuperar internet | Aprobada |
| VAL-010 | Consulta de registros desde otro dispositivo y gestor | Aprobada |
| VAL-011 | Creación de registros sin internet en iPhone | Aprobada |
| VAL-012 | Sincronización automática al recuperar conectividad en iPhone | Aprobada |
| VAL-013 | Aislamiento entre organizaciones desde la interfaz | Aprobada |
| VAL-014 | Corrección de registros y conservación de revisiones | Aprobada |
| VAL-015 | Detección y resolución del conflicto mediante reaplicación local | Aprobada |
| VAL-016 | Instalación y funcionamiento como PWA en iPhone | Aprobada según reporte del responsable |

### Evidencia histórica de PostgreSQL

Son recuentos informados por el responsable a partir de consultas de solo lectura en Supabase SQL Editor, durante las pruebas.

| Momento | Registros | Mediciones | Revisiones | Operaciones aplicadas |
| --- | ---: | ---: | ---: | ---: |
| Después del primer registro creado con conexión | 1 | 4 | 1 | 1 |
| Después de sincronizar un segundo registro creado sin conexión | 2 | 8 | 2 | 2 |

### Resolución del conflicto entre dos gestores

Dos gestores de El Frailejón usaron dispositivos independientes. El registro empezó en la versión 1 con **2,5 L/s** y pasó a la versión 2 con **2,7 L/s**. Desde el computador se sincronizó la versión 3 con **3,0 L/s**. En paralelo, el iPhone registró sin conexión una corrección a **2,9 L/s**.

Al reconectar, XIE detectó el conflicto, conservó la corrección local pendiente y mostró el estado **Requiere revisión**. Presentó tres estrategias y solicitó un motivo y confirmación expresa. El responsable eligió **Volver a aplicar mi corrección** y confirmó el resultado de la versión 4 con **2,9 L/s**, sincronizada y sin pendientes ni conflictos abiertos al finalizar la prueba. La discrepancia adicional en fecha y hora quedó registrada como [BUG-001](../known-issues.md#bug-001--diferencia-inesperada-de-fecha-y-hora).

## Evidencia automatizada de TASK-DEMO.2

El commit `86173dfebbb2495241dcfa061d9200f5a20338fe` pasó ambos trabajos de GitHub Actions. Los logs registran **42 pruebas Vitest** y **22 ejecuciones Playwright** distribuidas en 10 de PWA, 6 de bóveda y 6 autenticadas. Pasaron el build, las comprobaciones RPC con sesiones ordinarias y las del diario de cambios. GitHub registró la compilación de Vercel Preview como exitosa. [PR #7](https://github.com/mateoh04/XIE/pull/7) · [GitHub Actions](https://github.com/mateoh04/XIE/actions/runs/47567406158) · [Vercel Preview](https://vercel.com/xie-d1fb/xie-demo/G4aiLdU18pc2kCzXv8jQ5zAcfsgx)

## Verificaciones pendientes

| Verificación | Estado |
| --- | --- |
| Aislamiento directo mediante la API alojada, con usuarios autenticados ordinarios de ambas organizaciones | Pendiente |
| Prueba manual de **Conservar versión del servidor** | Pendiente |
| Prueba manual de **Introducir una nueva corrección** | Pendiente |
| Instalación y funcionamiento sin conexión en un Android físico | Pendiente |
| Estabilidad prolongada y capacidad de almacenamiento | Pendiente |
| Reproducción e investigación de [BUG-001](../known-issues.md#bug-001--diferencia-inesperada-de-fecha-y-hora) | Pendiente |
| Usabilidad con gestores reales de ASOUAN | Pendiente |
| Medición formal de SUS, tiempos administrativos, almacenamiento y memoria | Pendiente |

## Conclusión

La demostración inicial confirmó los flujos probados con datos ficticios en los dos entornos descritos. Su alcance termina en los casos registrados y en la evidencia histórica disponible. Una auditoría integral de seguridad, la validación definitiva del producto, una evaluación formal de TRL y cualquier afirmación de conformidad normativa o sanitaria quedan fuera del alcance de este informe.
