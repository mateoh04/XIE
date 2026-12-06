import { z } from 'zod'

export const documentCategories = {
  control: 'Vigilancia y control', ambiental: 'Gestión ambiental', calidad: 'Calidad del agua',
  distrital: 'Gestión distrital', interna: 'Administración interna', informes: 'Informes operativos',
}
export const maxDocumentBytes = 2 * 1024 * 1024
export const documentBudget = 3 * 1024 * 1024
const extensions: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
}
export const documentFields = z.strictObject({
  title: z.string().trim().min(1).max(200), description: z.string().trim().max(2000),
  category: z.enum(['control', 'ambiental', 'calidad', 'distrital', 'interna', 'informes']),
  aqueductId: z.uuid().nullable(), plantId: z.uuid().nullable(), documentDate: z.iso.date().nullable(),
  expiresOn: z.iso.date().nullable(), archived: z.boolean(),
})
export const documentEntry = documentFields.extend({
  id: z.uuid(), organizationId: z.uuid(), name: z.string().min(1).max(255),
  mime: z.enum(Object.values(extensions)), size: z.int().min(1).max(maxDocumentBytes), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  createdBy: z.uuid(), createdAt: z.iso.datetime({ offset: true }), updatedAt: z.iso.datetime({ offset: true }),
  version: z.int().positive(),
})
export type DocumentEntry = z.infer<typeof documentEntry>
export type DocumentFields = z.infer<typeof documentFields>
const base64 = z.string().min(4).max(2796204).regex(/^[A-Za-z0-9+/]+={0,2}$/)
export const documentResponse = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('listed'), documents: z.array(documentEntry).max(100) }),
  z.strictObject({ status: z.literal('downloaded'), id: z.uuid(), content: base64 }),
  z.strictObject({ status: z.literal('saved'), document: documentEntry }),
  z.strictObject({ status: z.enum(['invalid', 'forbidden', 'not_found', 'conflict', 'id_reused', 'quota']) }),
])
export type DocumentCreation = { id: string; fields: DocumentFields; name: string; mime: string; content: string }

export async function prepareDocument(file: File, fields: DocumentFields): Promise<DocumentCreation> {
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? ''
  const mime = Object.hasOwn(extensions, extension) ? extensions[extension] : undefined
  if (!mime || (file.type && file.type !== mime && file.type !== 'application/octet-stream') ||
      !file.size || file.size > maxDocumentBytes || file.name.length > 255) {
    throw new Error('Selecciona un PDF, XLSX, DOCX, JPEG o PNG de hasta 2 MiB.')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return { id: crypto.randomUUID(), fields: documentFields.parse(fields), name: file.name, mime, content: btoa(binary) }
}

export async function verifyDocumentContent(document: DocumentEntry, content: string) {
  const bytes = Uint8Array.from(atob(content), value => value.charCodeAt(0))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  if (bytes.length !== document.size ||
      Array.from(digest, value => value.toString(16).padStart(2, '0')).join('') !== document.sha256) {
    throw new Error('El archivo no coincide con la huella del documento.')
  }
  return bytes
}
