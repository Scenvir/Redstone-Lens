// file: pages and private sessions may not allow persistent storage.
const memory = new Map<string, unknown>()
export function preference(key: string): unknown {
  if (memory.has(key)) return memory.get(key)
  try {
    return JSON.parse(localStorage.getItem('redstone-lens.' + key) ?? 'null')
  } catch {
    return null
  }
}
export function rememberPreference(key: string, value: unknown) {
  memory.set(key, value)
  try {
    localStorage.setItem('redstone-lens.' + key, JSON.stringify(value))
  } catch {
    /* Use the session copy. */
  }
}
