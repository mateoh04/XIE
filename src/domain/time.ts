export const timeZone = 'America/Bogota'
const clock = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' })
export const localTime = (value = new Date()) => clock.format(value).replace(' ', 'T')
const display = new Intl.DateTimeFormat('es-CO', { timeZone, dateStyle: 'medium', timeStyle: 'short' })
export const formatTime = (value: string) => display.format(new Date(value))
export function operationalTime(date: string, time: string) {
  const input = date + 'T' + time
  const wallClock = new Date(input + ':00Z')
  if (!Number.isFinite(+wallClock)) throw new Error('Ingresa una fecha y hora válidas.')
  const localAtGuess = new Date(localTime(wallClock) + ':00Z')
  const instant = new Date(+wallClock + (+wallClock - +localAtGuess))
  if (!Number.isFinite(+instant) || localTime(instant) !== input) throw new Error('Ingresa una fecha y hora válidas.')
  return instant.toISOString()
}
