type HelpTopic = { id: string; title: string; summary: string; sections: [string, string][] }

export const helpTopics: HelpTopic[] = [
  {
    id: 'primeros-pasos', title: 'Primeros pasos', summary: 'Conoce XIE y elige tu espacio de trabajo.',
    sections: [
      ['Qué es XIE', 'XIE es una aplicación de demostración académica para acueductos comunitarios. Busca orientar con guías, organizar los registros y documentos, y agilizar las tareas repetitivas mediante formularios e informes.'],
      ['Demostración y espacio de organización', 'El Modo demostración usa datos ficticios guardados en el navegador. En Acceso de organizaciones, inicia sesión en línea con el correo y la contraseña de tu cuenta. El espacio autenticado muestra solo las organizaciones a las que tienes acceso.'],
      ['Elegir dónde trabajar', 'En el acceso, revisa Organización autorizada. Dentro del espacio, confirma la organización y elige Acueducto y Planta de tratamiento antes de crear o consultar registros.'],
    ],
  },
  {
    id: 'instalacion', title: 'Instalación', summary: 'Abre XIE como aplicación y prepárala para usarla sin conexión.',
    sections: [
      ['Safari en iPhone', 'Abre XIE en Safari. Usa Compartir, selecciona Agregar a pantalla de inicio y, si aparece, activa Abrir como app web. Luego abre XIE desde el icono.'],
      ['Android y computador', 'Abre XIE en un navegador compatible. Si el menú o la barra de direcciones ofrece instalar la página como aplicación, sigue el diálogo. Las opciones varían según el navegador. También puedes usar XIE desde una pestaña.'],
      ['Preparar y actualizar', 'Abre XIE con conexión en el navegador o en la app instalada que vayas a usar. Espera la confirmación de disponibilidad sin conexión. Si vas a trabajar en una organización, prepara además el espacio protegido. Guarda los formularios antes de pulsar Actualizar aplicación cuando aparezca.'],
    ],
  },
  {
    id: 'bitacora-ptap', title: 'Bitácora PTAP', summary: 'Registra mediciones, consulta el historial y corrige registros.',
    sections: [
      ['Crear un registro', 'Confirma la planta y pulsa Nuevo registro. Completa fecha, hora y responsable. Registra las mediciones que tomaste con la unidad indicada. Deja en blanco una medición opcional si no la tomaste. Al ingresar dosificación, identifica el producto. Guarda y comprueba el resultado en Historial.'],
      ['Consultar y corregir', 'En Historial, filtra por fecha o busca por responsable u observaciones y abre el registro. Si necesitas corregirlo, pulsa Corregir registro e indica el motivo. El historial de revisiones conserva los valores anteriores.'],
      ['Configurar parámetros', 'Con conexión y el permiso correspondiente, abre Configuración de PTAP en Ajustes. Revisa la configuración vigente y, cuando la edición esté disponible, indica un motivo para los cambios. Las mediciones históricas conservan sus unidades.'],
    ],
  },
  {
    id: 'trabajo-sin-conexion', title: 'Trabajo sin conexión', summary: 'Prepara la bóveda, revisa los pendientes y sincroniza al recuperar Internet.',
    sections: [
      ['Preparar el espacio protegido', 'Con conexión, inicia sesión, elige la organización y pulsa Habilitar acceso sin conexión. Crea el espacio protegido con una frase de desbloqueo local. La contraseña de acceso identifica tu cuenta en línea. La frase abre la copia cifrada de este navegador y no se envía al servidor.'],
      ['Trabajar offline', 'En Acceso de organizaciones, usa Desbloquear espacio si la autorización local sigue vigente. Puedes crear y corregir registros PTAP, consultar el historial y generar informes con datos locales. Puedes consultar la ayuda, la orientación, el calendario descargado y las copias documentales que guardaste expresamente.'],
      ['Pendientes y conflictos', 'Un registro pendiente se guardó en este dispositivo y espera confirmación remota. Con conexión y sesión válida, usa Sincronizar ahora. Si aparece un conflicto, abre Resolver conflicto, compara las versiones y confirma la decisión que corresponda. Conserva el pendiente si falta información real para resolverlo.'],
      ['Proteger el trabajo local', 'Borrar los datos del sitio puede eliminar copias, borradores y operaciones pendientes. Si pierdes la frase, XIE no puede recuperar el contenido cifrado con ella. Conserva la frase en un lugar seguro y confirma la sincronización antes de cambiar de dispositivo o retirar el acceso local.'],
    ],
  },
  {
    id: 'informes', title: 'Informes', summary: 'Genera un PDF resumido o detallado y Excel, incluso sin conexión.',
    sections: [
      ['Generar y guardar', 'En Informes, verifica la planta y elige el período. En Modalidad de PDF elige Informe resumido o Informe detallado y pulsa Exportar PDF, o usa Exportar Excel. Selecciona Descargar archivo y, si el dispositivo lo admite, Compartir archivo.'],
      ['Confirmados y provisionales', 'El informe incluye registros confirmados. Si eliges explícitamente incluir pendientes sin conflicto, el informe se marca como PROVISIONAL cuando los contiene. Los registros con conflictos o que requieren revisión se excluyen. Para reflejar nuevas confirmaciones remotas, sincroniza y genera el archivo de nuevo. Los informes son internos y no sustituyen reportes oficiales ni certifican la calidad del agua.'],
    ],
  },
  {
    id: 'documentos', title: 'Documentos', summary: 'Clasifica, encuentra y conserva copias locales de archivos.',
    sections: [
      ['Incorporar y gestionar', 'Con conexión y acceso autorizado, usa Añadir documento, elige la categoría y completa los datos del archivo. Busca en el listado o usa los filtros. En el detalle, abre Editar metadatos y marca o desmarca Archivado antes de guardar. Usa el filtro de estado para encontrar documentos archivados.'],
      ['Consultar sin conexión', 'Abre el documento en línea y usa Guardar para consultar sin conexión. Después puedes descargar esa copia desde el espacio protegido. Liberar copia local elimina la copia del dispositivo y conserva el documento remoto.'],
      ['Límites de archivos', 'Se admiten PDF, XLSX, DOCX, JPEG y PNG. Los límites provisionales son 2 MiB por archivo, 30 MiB y 100 documentos por organización, incluidos los archivados. Las copias locales también dependen del espacio disponible de la bóveda.'],
    ],
  },
  {
    id: 'obligaciones', title: 'Obligaciones', summary: 'Consulta fechas internas y vencimientos de documentos.',
    sections: [
      ['Consultar el calendario', 'Selecciona un día o consulta el mes con Ver todo el mes. Usa los filtros de categoría, origen y estado. Los documentos activos con fecha de vencimiento aparecen automáticamente. Abre su documento para revisar la fecha de origen.'],
      ['Gestionar actividades', 'Con conexión, pulsa Añadir actividad y escribe una fecha interna. La agenda distingue vencidas, las que vencen hoy, próximas, futuras, completadas y archivadas. En Ver detalle puedes completar, reabrir o archivar. Para restaurar, filtra las archivadas y abre su detalle.'],
      ['Sin conexión', 'Puedes consultar, filtrar y abrir el detalle de la copia local. La creación y los cambios requieren conexión. Las actividades internas y los vencimientos documentales no establecen plazos normativos.'],
    ],
  },
  {
    id: 'orientacion', title: 'Orientación', summary: 'Encuentra procedimientos y prepara pasos de trabajo.',
    sections: [
      ['Consultar guías', 'Abre Orientación, busca guías por término o filtra por categoría. El Diagnóstico orientativo sugiere temas a partir de tus respuestas. Revisa Fundamento y fuentes y confirma la vigencia y aplicabilidad con la entidad competente. Los enlaces externos requieren conexión.'],
      ['Preparar una actividad', 'Marca los pasos de preparación que hayas revisado. El progreso es temporal. En un espacio de organización conectado, usa Preparar actividad manual y Revisar actividad sugerida. Introduce y confirma la fecha que acuerde la organización antes de guardar.'],
    ],
  },
  {
    id: 'preguntas-frecuentes', title: 'Preguntas frecuentes', summary: 'Soluciones para problemas de acceso, registros y sincronización.',
    sections: [
      ['No tengo Internet', 'Abre XIE en el mismo navegador o aplicación que preparaste. Si necesitas el espacio de organización, desbloquea la copia local autorizada. Las escrituras del calendario y de Documentos requieren Internet.'],
      ['No encuentro un registro', 'Confirma organización, acueducto y planta. Amplía el período y revisa los filtros de Historial. Si el registro se creó en otro dispositivo, conéctate y sincroniza.'],
      ['Tengo operaciones pendientes o un conflicto', 'Revisa el estado del registro y sincroniza cuando haya conexión y sesión válida. Si aparece un conflicto, compara las versiones desde su detalle antes de decidir.'],
      ['No puedo editar un documento o crear una actividad', 'Comprueba la conexión, la organización seleccionada y tu acceso. Si hay una solicitud documental sin confirmar, revisa el mensaje y usa Reintentar carga si está disponible. Consultar la copia local del calendario no habilita nuevas actividades.'],
      ['No puedo acceder a mi bóveda', 'Usa el navegador en que la preparaste, elige la organización correcta y verifica la frase local. Si venció la autorización, inicia sesión en línea para renovarla. Evita borrar el almacenamiento, ya que puedes perder trabajo pendiente.'],
      ['¿XIE certifica el cumplimiento normativo?', 'XIE ofrece orientación de carácter informativo. Verifica las obligaciones aplicables con la entidad competente.'],
      ['¿Los informes sustituyen reportes oficiales?', 'Los informes son de uso interno. Los reportes oficiales deben tramitarse mediante los canales que correspondan.'],
    ],
  },
]

const normalize = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es-CO')

export function searchHelp(query: string) {
  const terms = normalize(query).trim().split(/\s+/)
  return helpTopics.filter(topic => {
    const content = normalize([topic.title, topic.summary, ...topic.sections.flat()].join(' '))
    return terms.every(term => content.includes(term))
  })
}
