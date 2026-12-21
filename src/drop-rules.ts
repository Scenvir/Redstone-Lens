import rows from './drop-data.json' with { type: 'json' }

const cache = new Map<number, Map<string, string>>()
export function dropRules(version: number) {
  let last = rows.length - 1
  while (version && last > 0 && rows[last].version > version) last--
  let table = cache.get(last)
  if (!table) {
    table = new Map()
    for (const row of rows.slice(0, last + 1))
      for (const [key, value] of Object.entries(row.changes)) {
        if (typeof value === 'string') table.set(key, value)
        else table.delete(key)
      }
    cache.set(last, table)
  }
  return table
}
