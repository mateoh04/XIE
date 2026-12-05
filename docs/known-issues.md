# Incidencias y mejoras pendientes

Observaciones de la [validación inicial del 5 de diciembre de 2026](validation/initial-hosted-demo-2026-12-05.md). Todas quedan abiertas. La prioridad de BUG-001 viene del reporte y las demás son propuestas de planificación.

## BUG-001 — Diferencia inesperada de fecha y hora

- **Prioridad** Alta para investigación.
- **Observación** La comparación del conflicto destacó Fecha y hora además de Caudal, aunque la intención era cambiar solo el caudal. La causa sigue sin confirmarse. La investigación debe contrastar normalización UTC, precisión de segundos y milisegundos, conversión local, serialización y reconstrucción del formulario de corrección.
- **Resultado esperado** La comparación distingue un cambio real de instante de una diferencia de representación.
- **Aceptación** Reproducir el caso con datos ficticios, documentar la causa con evidencia y verificar mediante una regresión que un cambio aislado de caudal no marque fecha y hora y que un cambio real de instante sí aparezca.

## UX-001 — Encabezado móvil demasiado alto

- **Prioridad propuesta** Media.
- **Observación** Sesión, bloqueo, cierre de sesión y conectividad ocupan demasiado espacio vertical.
- **Resultado esperado** El encabezado libera espacio para el contenido y mantiene las acciones localizables.
- **Aceptación** Verificar en una pantalla estrecha que el encabezado no se desborda ni desplaza innecesariamente el comienzo del formulario y que los controles mantienen etiquetas y áreas táctiles accesibles.

## UX-002 — Controles de sincronización demasiado extensos

- **Prioridad propuesta** Media.
- **Observación** El texto de sincronización y capacidad de la bóveda ocupa demasiado espacio en móvil.
- **Resultado esperado** El estado habitual se lee rápidamente y las advertencias relevantes permanecen visibles.
- **Aceptación** Comprobar que la versión compacta conserva el estado de conexión, los pendientes, los conflictos, el acceso a sincronizar y las advertencias de capacidad y errores cuando aplican.

## UX-003 — Interfaz móvil de resolución de conflictos

- **Prioridad propuesta** Media.
- **Observación** Las diferencias entre versiones y las consecuencias de cada decisión se pueden presentar con mayor claridad en pantallas estrechas.
- **Resultado esperado** El gestor identifica qué cambió y qué conservará cada estrategia.
- **Aceptación** Verificar que ambas versiones, diferencias, tres decisiones, motivo y confirmación pueden revisarse sin desplazamiento horizontal y conservan un orden de lectura claro.

## UX-004 — Casilla de confirmación sobredimensionada en iOS

- **Prioridad propuesta** Baja.
- **Observación** El tamaño y la alineación de la casilla desproporcionan el bloque de confirmación en Safari iOS.
- **Resultado esperado** La casilla queda alineada con su etiqueta y conserva un área táctil suficiente.
- **Aceptación** Verificar en Safari y en la PWA instalada que la etiqueta activa el control, el foco y estado son perceptibles, y el ajuste evita recortes.

## TECH-001 — Advertencias de dependencias

- **Prioridad propuesta** Media.
- **Observación** Los logs de despliegue mostraron avisos de obsolescencia de npm para `glob` y ESLint, un aviso de política para el script de instalación de `esbuild`, y cuatro vulnerabilidades moderadas en ese momento.
- **Resultado esperado** Las advertencias y vulnerabilidades tienen un diagnóstico de alcance y una decisión documentada.
- **Aceptación** Revisar un reporte de auditoría vigente, identificar dependencias directas y transitivas, documentar impacto y comprobar la regresión si se autoriza una actualización. La corrección forzada queda excluida.

## TECH-002 — Configuración de Node.js en Vercel

- **Prioridad propuesta** Baja.
- **Observación** Production mostró el aviso **Node.js Version Override**. El repositorio fija Node.js 24 mediante `engines.node`.
- **Resultado esperado** La configuración del proyecto y la versión efectiva del build coinciden en 24.x.
- **Aceptación** Verificar posteriormente la configuración en el panel y confirmar en el log de un build autorizado que Node.js es 24.x y desaparece el aviso de discrepancia.
