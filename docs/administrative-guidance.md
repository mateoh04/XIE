# Orientación administrativa

**Orientación** reúne guías de preparación administrativa en español colombiano. Se abre desde Inicio, la barra lateral o **Más**. La búsqueda admite palabras con y sin tilde y el filtro utiliza las categorías documentales existentes. Las guías y sus rutas individuales funcionan sin red después de preparar la versión correspondiente de la PWA. Los enlaces externos requieren conexión.

## Actualizar el catálogo

1. Conserva los insumos completos de investigación, con su esquema 2.0.0, en `docs/research/task-009`. Mantén los identificadores originales de las fichas y sus referencias.
2. Revisa el alcance de cada ficha. Marca `ready` únicamente cuando el alcance publicable esté respaldado por la revisión registrada. Conserva como `draft` las fichas pendientes.
3. Ejecuta `npm run guidance:generate` y revisa el cambio de `src/features/guidance/catalog.json`. Ejecuta `npm run guidance:check` y `npm test`. Si se aprueba cambiar el número de guías publicadas, actualiza también la expectativa de la prueba de catálogo.

Zod valida ambos insumos, las categorías, las referencias y la unicidad de los identificadores. La compilación comprueba que el resultado se corresponda con los insumos. El frontend importa solo las 11 fichas publicables y sus 8 fuentes relacionadas. Playwright comprueba que los identificadores de borrador queden fuera del JavaScript servido. Los antecedentes completos permanecen en la documentación del repositorio. [Insumos de revisión](research/task-009/README.md)

## Alcance de la revisión

La interfaz usa `independentReviewStatus`, `independentReference` y las fechas de revisión asociadas para informar qué apartados se revisaron. Los campos originales de Gemini permanecen en los antecedentes. La revisión de apartados y la consulta de una fuente no constituyen validación jurídica de vigencia integral o aplicabilidad individual. Las guías conservan sus limitaciones y remiten a la entidad competente.

## Diagnóstico, listas y módulos relacionados

El diagnóstico sugiere guías a partir de respuestas voluntarias. Puedes responder **No sé**, omitir preguntas o reiniciar. Las sugerencias no excluyen guías de la biblioteca, determinan el régimen ni asignan obligaciones. Las respuestas y listas marcadas son temporales y se pierden al recargar.

Las guías enlazan al catálogo documental filtrado y, cuando corresponde, a la bitácora y a los informes internos. Los soportes son sugerencias y los informes de XIE conservan su carácter interno. **Preparar actividad manual** lleva a Obligaciones, donde un gestor autorizado en línea puede revisar el título, categoría y descripción sugeridos. La fecha empieza vacía y requiere confirmación expresa. La escritura mantiene el flujo de TASK-008.

El módulo no añade persistencia, migraciones, automatización de plazos ni integraciones institucionales. Queda pendiente la validación física alojada.
