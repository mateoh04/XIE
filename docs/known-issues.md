# Incidencias y mejoras pendientes

Observaciones de las validaciones iniciales y seguimiento de las correcciones. [Validación del 5 de diciembre](validation/initial-hosted-demo-2026-12-05.md) · [Validación física de TASK-006](validation/hosted-ux-validation-2026-12-06.md)

## BUG-001 — Diferencia inesperada de fecha y hora

- **Estado** Corregido con regresión automatizada. La validación física comunicada de TASK-006 no incluyó una reproducción adicional.
- **Causa reproducida** El formulario muestra la fecha y hora de Bogotá al minuto. Para un registro a 23:30:47.123456Z, la reconstrucción producía 23:30:00.000Z incluso al cambiar solo el caudal. Guardar conserva el instante original si el minuto visible sigue igual. La comparación contempla la equivalencia entre UTC y desplazamientos y distingue diferencias menores que un milisegundo.
- **Resultado esperado** La comparación distingue un cambio real de instante de una diferencia de representación.
- **Aceptación** Reproducir el caso con datos ficticios, documentar la causa con evidencia y verificar mediante una regresión que un cambio aislado de caudal no marque fecha y hora y que un cambio real de instante sí aparezca.

## BUG-002 — Continuidad de acceso tras abrir un PDF en iOS

- **Prioridad** Alta para investigación.
- **Observación** La PWA instalada en iPhone mostró Acceso de organizaciones al regresar del visor PDF, con y sin red. El responsable recuperó la bóveda con su frase local. Los registros se conservaron.
- **Seguimiento** Abierto. TASK-004.1 mitigó el escenario físico offline comunicado. TASK-006 confirmó la generación offline de ambos PDF en iPhone. Sigue pendiente comprobar el retorno desde el visor en los escenarios de descarga y compartir, en línea y sin conexión, así como confirmar la causa raíz.
- **Diagnóstico** `pagehide` cierra deliberadamente la bóveda. Un contexto nuevo también pierde la sesión Supabase, que vive en memoria. Una prueba sintética verifica el cierre y la recuperación tras `pagehide`. Falta observar si iOS emitió ese evento o descartó el contexto al usar el visor. La URL blob y el atributo `download` son factores por comprobar en el dispositivo.
- **Resultado esperado** Preparar el archivo dentro de XIE y entregar la descarga o compartir mediante un gesto explícito. Si el sistema cierra el contexto, poder recuperar una bóveda vigente con la frase local.
- **Aceptación** Repetir en la PWA instalada en iPhone, en línea y sin red, y documentar el retorno para descarga y compartir. Mantener este problema abierto hasta la prueba física.

La mejora conserva el cierre en `pagehide`, la expiración y la sesión remota en memoria. Persistir tokens ampliaría la exposición a robo y revocación. Conservar una bóveda abierta después de `pagehide` ampliaría la ventana de acceso si revive una página. Ambas alternativas requerirían revisión de seguridad y autorización separadas.

## BUG-003 — Pérdida de la planta al editar un documento

- **Prioridad** Alta.
- **Estado** Corregido con regresiones automatizadas y validación física inicial satisfactoria del flujo probado.
- **Evidencia comunicada** En la auditoría de producción del 6 de diciembre de 2026, hora de Bogotá, el documento `7cee69a1-a140-49f5-ad38-6a2d363e633c` quedó activo con acueducto y planta de El Frailejón en v1 a las 12:55:30. La edición del título en v2 a las 13:04:56 cambió la planta involuntariamente a `null`. El archivado de v3 a las 13:05:23 conservó esa planta nula. Las tres revisiones mantuvieron el UUID, el acueducto y la huella SHA-256 `fbf10c412b5e4c2b50b1a78e456c3065f52dec0ac94230aa7bff2eed45b8f2cb`.
- **Causa reproducida en el frontend** El selector de planta se montaba con `defaultValue` antes de que `useLiveQuery` entregara las opciones. Aunque el catálogo llegara antes del envío, el selector quedaba en «Sin planta». La prueba envió `plantId: null` al cambiar solo el título.
- **Corrección** El formulario controla ambos identificadores, conserva los vínculos históricos de forma explícita y espera una lectura completa del catálogo antes de guardar. Cambiar el acueducto invalida una planta incompatible. Quitar la asociación requiere una selección expresa.
- **Seguimiento** El responsable restauró manualmente la asociación en v4. En v5 se editaron el título y el estado archivado en una sola operación y se conservó la planta. La restauración v6 mantuvo el vínculo y dejó el documento activo. La auditoría conserva v1 a v6. [Validación documental alojada](validation/hosted-document-management-2026-12-06.md#bug-003-y-auditoría-del-documento)

## UX-001 — Encabezado móvil demasiado alto

- **Seguimiento** TASK-006 agrupa la cuenta y mueve la navegación móvil a la parte inferior. En iPhone se comunicaron cuatro accesos visibles. Queda margen para compactar el encabezado autenticado.

- **Prioridad propuesta** Media.
- **Observación** Sesión, bloqueo, cierre de sesión y conectividad ocupan demasiado espacio vertical.
- **Resultado esperado** El encabezado libera espacio para el contenido y mantiene las acciones localizables.
- **Aceptación** Verificar en una pantalla estrecha que el encabezado no se desborda ni desplaza innecesariamente el comienzo del formulario y que los controles mantienen etiquetas y áreas táctiles accesibles.

## UX-002 — Controles de sincronización demasiado extensos

- **Seguimiento** TASK-006 prioriza pendientes, conflictos, estado y acción de sincronizar. En iPhone, en modo avión, se comunicaron el aumento del contador de 0 a 1 y la deshabilitación de la acción de sincronizar.

- **Prioridad propuesta** Media.
- **Observación** El texto de sincronización y capacidad de la bóveda ocupa demasiado espacio en móvil.
- **Resultado esperado** El estado habitual se lee rápidamente y las advertencias relevantes permanecen visibles.
- **Aceptación** Comprobar que la versión compacta conserva el estado de conexión, los pendientes, los conflictos, el acceso a sincronizar y las advertencias de capacidad y errores cuando aplican.

## UX-003 — Interfaz móvil de resolución de conflictos

- **Seguimiento** TASK-006 presenta las diferencias y unidades primero, con registros completos y revisiones archivadas disponibles en desplegables.

- **Prioridad propuesta** Media.
- **Observación** Las diferencias entre versiones y las consecuencias de cada decisión se pueden presentar con mayor claridad en pantallas estrechas.
- **Resultado esperado** El gestor identifica qué cambió y qué conservará cada estrategia.
- **Aceptación** Verificar que ambas versiones, diferencias, tres decisiones, motivo y confirmación pueden revisarse sin desplazamiento horizontal y conservan un orden de lectura claro.

## UX-004 — Casilla de confirmación sobredimensionada en iOS

- **Seguimiento** El responsable comunicó el tamaño y la alineación corregidos en escritorio y la adaptación general de controles en iPhone. La comprobación específica de la casilla de confirmación en Safari y en la PWA instalada queda pendiente.

- **Prioridad propuesta** Baja.
- **Observación** El tamaño y la alineación de la casilla desproporcionan el bloque de confirmación en Safari iOS.
- **Resultado esperado** La casilla queda alineada con su etiqueta y conserva un área táctil suficiente.
- **Aceptación** Verificar en Safari y en la PWA instalada que la etiqueta activa el control, el foco y estado son perceptibles, y el ajuste evita recortes.

## UX-005 — Prioridad del acceso local

- **Prioridad** Alta para la recuperación.
- **Observación** La pantalla presentaba primero el inicio remoto incluso cuando había una bóveda local y el navegador estaba sin conexión.
- **Resultado esperado** El gestor encuentra primero **Continuar sin conexión** y distingue el desbloqueo local del inicio de sesión para sincronizar.
- **Aceptación** Abrir sin red una bóveda vigente, comprobar que un espacio revocado sigue bloqueado y verificar el orden y los mensajes en iPhone. La regresión automatizada cubre la recuperación local y mantiene pendiente la verificación física.

## Mejoras menores observadas en TASK-006

Quedan pendientes, sin bloquear el siguiente incremento, el truncamiento de nombres largos en los selectores de acueducto y planta, la compactación del encabezado autenticado, la repetición de contexto antes de los formularios, la terminología técnica, la concordancia de singular y plural en los contadores y la paginación de PDF.

## Mejoras visuales del calendario

TASK-010 incorpora los indicadores de estado con texto y color, el contador **Vence hoy**, dos controles separados para **Hoy** y **Ver todo el mes**, y la etiqueta **Ocultar detalle** al expandir. Quedan para TASK-012 el resumen accesible de vencidas de meses anteriores y los datos de versión, creación y última actualización en el detalle. [Validación del calendario](validation/hosted-obligations-calendar-2026-12-06.md#mejoras-pendientes-de-task-012)

## Mejora visual de Orientación

El responsable reportó superposición de casillas con la numeración y desalineación en textos de varias líneas en iPhone. TASK-010 incorpora filas con casilla, numeración y texto alineados, y un contador de progreso temporal. La regresión automatizada verifica la alineación y el reinicio del progreso. La comprobación física en iPhone queda pendiente. [Validación de Orientación](validation/hosted-administrative-guidance-2026-12-06.md#mejora-visual-pendiente-de-task-012)

## TECH-001 — Advertencias de dependencias

- **Prioridad propuesta** Media.
- **Observación** Los logs de despliegue reportaron cuatro avisos moderados en la demo inicial. Durante TASK-004, `npm audit --omit=dev` reportó diez moderados, incluidos avisos en las cadenas de ExcelJS y del build PWA. Son recuentos históricos. También hubo avisos de obsolescencia y de política de instalación.
- **Resultado esperado** Las advertencias y vulnerabilidades tienen un diagnóstico de alcance y una decisión documentada.
- **Aceptación** Revisar un reporte de auditoría vigente, identificar dependencias directas y transitivas, documentar impacto y comprobar la regresión si se autoriza una actualización. La corrección forzada queda excluida.

## TECH-002 — Configuración de Node.js en Vercel

- **Prioridad propuesta** Baja.
- **Observación** Production mostró el aviso **Node.js Version Override**. El repositorio fija Node.js 24 mediante `engines.node`.
- **Resultado esperado** La configuración del proyecto y la versión efectiva del build coinciden en 24.x.
- **Aceptación** Verificar posteriormente la configuración en el panel y confirmar en el log de un build autorizado que Node.js es 24.x y desaparece el aviso de discrepancia.
