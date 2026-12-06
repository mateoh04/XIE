# Validación física inicial de TASK-006

El responsable comunicó el 6 de diciembre de 2026 que TASK-006 estaba desplegado en Production y que las pruebas iniciales en escritorio e iPhone fueron satisfactorias.

## Pruebas físicas comunicadas

### Escritorio

- La navegación lateral quedó bien distribuida. Inicio mostró los contadores y la acción **Nuevo registro**.
- Se visualizaron los 10 registros previamente sincronizados y la lista personalizada de parámetros de la configuración PTAP, en versión 3.
- Las casillas de selección mostraron el tamaño y la alineación corregidos. El formulario de creación y edición de parámetros se vio funcional.

### iPhone

- La navegación inferior mostró cuatro accesos y los formularios y controles se adaptaron a la pantalla.
- Se visualizó la pantalla de desbloqueo del espacio protegido y se accedió al espacio autenticado. La configuración vigente mostró la temperatura en °F.
- En modo avión se creó y consultó un nuevo registro. El contador de pendientes pasó de 0 a 1 y la acción **Sincronizar ahora** quedó deshabilitada.
- Se generaron sin conexión los PDF resumido y detallado.

### Informes provisionales

Ambos PDF se generaron en el iPhone sin conexión el 6 de diciembre de 2026 a las 11:46 a. m., hora de Bogotá. Mostraron la marca **PROVISIONAL** e incluyeron 11 registros y 46 mediciones. De los registros incluidos, 10 estaban sincronizados, 1 estaba pendiente y 0 estaban en revisión.

El resumido tuvo 4 páginas y ocultó los códigos técnicos. El detallado tuvo 5 páginas y conservó esos códigos. La temperatura histórica apareció en versión 2, en °F. Las dos lecturas ficticias fueron 64,4 °F y 20 °F, con promedio de 42,2 °F.

La sincronización posterior del registro pendiente queda sin verificar. Esta página documenta el reporte del responsable. Los PDF originales y las capturas no forman parte de esta evidencia documental.

## Evidencia automatizada

La ejecución de TASK-006 aprobó TypeScript, ESLint, la compilación de producción y la integración SQL/RPC con Supabase efímero. Pasaron 61 pruebas de Vitest, 18 ejecuciones Playwright de demostración, 6 de almacenamiento y 6 autenticadas adicionales en CI. La regresión de navegación y formularios cubrió 320, 375, 390, 430, 768 y 1280 px. [PR #13](https://github.com/mateoh04/XIE/pull/13) · [SHA d04c1e1](https://github.com/mateoh04/XIE/commit/d04c1e1c3f66f830abb30b8de7e1fcd2c1da0f5b) · [GitHub Actions 47673379260](https://github.com/mateoh04/XIE/actions/runs/47673379260)

La causa de BUG-001 se reprodujo mediante pruebas con datos ficticios y quedó cubierta por regresión automatizada. El responsable no comunicó una reproducción adicional en el dispositivo físico.

## Observaciones pendientes

- Nombres largos truncados en los selectores móviles de acueducto y planta.
- Encabezado autenticado susceptible de compactarse.
- Información contextual repetida antes de los formularios.
- Terminología técnica, como «bóveda» y «sincronización en primer plano».
- Concordancia de singular y plural en los contadores.
- Paginación de PDF todavía mejorable.

Son mejoras menores no bloqueantes. BUG-002 sigue abierto hasta comprobar el retorno desde el visor en la PWA instalada en iPhone, en línea y sin conexión, tanto para descarga como para compartir. La validación inicial no cubre exhaustivamente Safari, Android, accesibilidad, seguridad, rendimiento ni usabilidad con gestores reales. [Registro de incidencias](../known-issues.md)
