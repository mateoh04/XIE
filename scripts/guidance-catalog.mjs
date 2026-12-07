import { readFile, writeFile } from 'node:fs/promises'
import { compileGuidance } from '../src/features/guidance/catalog-schema.ts'

const inputs = ['procedures', 'sources'].map(name => new URL('../docs/research/task-009/' + name + '.json', import.meta.url))
const [procedures, sources] = await Promise.all(inputs.map(async input => JSON.parse(await readFile(input, 'utf8'))))
const catalog = compileGuidance(procedures, sources)
const output = new URL('../src/features/guidance/catalog.json', import.meta.url)
const generated = JSON.stringify(catalog, null, 2) + '\n'
if (process.argv.includes('--write')) await writeFile(output, generated)
else if ((await readFile(output, 'utf8')).replaceAll('\r\n', '\n') !== generated) {
  throw new Error('El catálogo público difiere del generado. Ejecuta npm run guidance:generate y revisa el diff.')
}
console.log(`Catálogo de orientación: ${catalog.procedures.length} guías, ${catalog.sources.length} fuentes.`)
