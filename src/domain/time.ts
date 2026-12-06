export const timeZone = 'America/Bogota'
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' })
export const localTime = (value = new Date()) => clock.format(value).replace(' ', 'T')
const display = new Intl.DateTimeFormat('es-CO', { timeZone, dateStyle: 'medium', timeStyle: 'short' })
const preciseDisplay = new Intl.DateTimeFormat('es-CO', { timeZone, dateStyle: 'medium', timeStyle: 'medium' })
export const formatTime = (value: string) => display.format(new Date(value))
export const formatPreciseTime = (value: string) => {
  const fraction = value.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/)?.[1].replace(/0+$/, '')
  return preciseDisplay.formatToParts(new Date(value))
    .map(part => part.value + (part.type === 'second' && fraction ? ',' + fraction : '')).join('')
}

export function sameOperationalInstant(left: string, right: string) {
  const submillisecond = (value: string) =>
    (value.match(/\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/)?.[1] ?? '').slice(3).replace(/0+$/, '')
  return left === right || (Date.parse(left) === Date.parse(right) && submillisecond(left) === submillisecond(right))
}

export function retainOperationalInstant(original: string | undefined, date: string, time: string, normalized: string) {
  return original && localTime(new Date(original)) === date + 'T' + time ? original : normalized
}
export function operationalTime(date: string, time: string) {
  const input = date + 'T' + time
  const wallClock = new Date(input + ':00Z')
  if (!Number.isFinite(+wallClock)) throw new Error('Ingresa una fecha y hora válidas.')
  const localAtGuess = new Date(localTime(wallClock) + ':00Z')
  const instant = new Date(+wallClock + (+wallClock - +localAtGuess))
  if (!Number.isFinite(+instant) || localTime(instant) !== input) throw new Error('Ingresa una fecha y hora válidas.')
  return instant.toISOString()
}
