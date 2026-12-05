import { inflateSync } from 'node:zlib'

// jsPDF emits page content in FlateDecode streams with a direct byte length.
export function pdfPageStreams(bytes: Buffer): string[] {
  const structure = bytes.toString('latin1')
  const contents: string[] = []
  for (const match of structure.matchAll(/<<([^<>]*)>>\s*stream\r?\n/g)) {
    const [, dictionary] = match
    if (!dictionary.includes('/FlateDecode')) continue
    const length = /\/Length (\d+)\b/.exec(dictionary)?.[1]
    if (!length) throw new Error('Flujo PDF sin longitud directa.')
    const offset = match.index + match[0].length
    contents.push(inflateSync(bytes.subarray(offset, offset + Number(length))).toString('latin1'))
  }
  return contents
}
export const pdfContent = (bytes: Buffer) => pdfPageStreams(bytes).join('\n')
