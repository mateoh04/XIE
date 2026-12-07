# Centro de ayuda de XIE

Abre **Ayuda** desde Inicio, el menú lateral, **Más** en móvil o la pantalla de acceso de organizaciones. Desde el acceso se abre la ruta pública `/ayuda` sin iniciar sesión. En el espacio autenticado, la ayuda comparte la navegación de la organización.

Busca por tema o por texto. Por ejemplo, escribe `INSTALACION SAFARI` para encontrar las instrucciones de iPhone. La búsqueda admite palabras con o sin tildes y en cualquier combinación de mayúsculas y minúsculas.

Los nueve temas cubren primeros pasos, instalación, bitácora PTAP, trabajo sin conexión, informes, documentos, obligaciones, orientación y preguntas frecuentes. El [contenido fuente](../src/features/help/topics.ts) se incorpora al bundle y no consulta servicios externos. Las páginas y sus rutas directas funcionan sin conexión después de que el service worker prepare la aplicación.

## Instalación y preparación

Abre XIE con conexión en el navegador o en la aplicación instalada que vayas a usar y espera **Lista para usar sin conexión**. Si trabajarás con una organización, habilita y verifica su espacio protegido antes de desconectarte. La instalación depende del navegador y del sistema.

- En iPhone, abre Safari y usa **Compartir** y **Agregar a pantalla de inicio**. Activa **Abrir como app web** si aparece esa opción. [Soporte de Apple](https://support.apple.com/es-mx/guide/iphone/iphea86e5236/ios)
- En Android o computador, usa la opción de instalación del navegador compatible si está disponible. [Ayuda de Chrome en Android](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=Es) · [Ayuda de Chrome en computador](https://support.google.com/chrome/answer/9658361?hl=es)

## Mantenimiento

Mantén los identificadores de tema estables para que los enlaces funcionen después de una actualización. Comprueba cada instrucción con las etiquetas vigentes y distingue los datos ficticios de la demostración del espacio autenticado. Evita presentar la eliminación del almacenamiento local como método de solución de problemas. La pérdida de la frase o del almacenamiento puede dejar inaccesibles los cambios pendientes.

La evidencia automatizada cubre navegación, búsqueda, consulta offline y recarga, incluida la vista de 320 px. La validación física de TASK-010 está pendiente. [Espacio protegido](local-workspace.md) · [Sincronización](sync-engine.md) · [Incidencias conocidas](known-issues.md)
