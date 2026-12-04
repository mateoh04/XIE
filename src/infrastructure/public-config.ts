export function publicSupabaseConfig(rawUrl?: string, rawKey?: string) {
  if (!rawUrl?.trim() || !rawKey?.trim()) return null
  const key = rawKey.trim()
  try {
    const url = new URL(rawUrl.trim())
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
        url.username || url.password || url.search || url.hash || url.pathname !== '/') return null
    if (!/^sb_publishable_[\w-]+$/.test(key)) {
      const parts = key.split('.')
      if (parts.length !== 3 || parts.some(part => !/^[\w-]+$/.test(part))) return null
      const payload: unknown = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
      if (typeof payload !== 'object' || payload === null || !('role' in payload) || payload.role !== 'anon') return null
    }
    return { url: url.origin, key }
  } catch {
    return null
  }
}
