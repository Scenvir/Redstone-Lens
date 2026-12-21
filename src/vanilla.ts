import rows from './vanilla-data.json' with { type: 'json' }
import type { Item } from './litematic.ts'

export type Song = { ticks: number; signal: number }
export type Mechanics = {
  version: number
  name: string
  songs: Map<string, Song>
  playlist: Set<string>
  fireproof: Set<string>
  leaves: Set<string>
  leafSupport: Set<string>
  fuel: Map<string, number>
  compost: Map<string, number>
  recipes: Map<string, string>
}

export const versions = new Map(rows.map((row) => [row.version, row.name]))
const tables: Mechanics[] = []
const entries = new Map<string, unknown>()
for (const { version, name, changes } of rows) {
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) entries.delete(key)
    else entries.set(key, value)
  }
  const table: Mechanics = {
    version,
    name,
    songs: new Map(),
    playlist: new Set(),
    fireproof: new Set(),
    leaves: new Set(),
    leafSupport: new Set(),
    fuel: new Map(),
    compost: new Map(),
    recipes: new Map(),
  }
  for (const [key, value] of entries) {
    const [type, id] = key.split(':')
    if (type === 'disc' && Array.isArray(value))
      table.songs.set('minecraft:' + id, { ticks: value[0], signal: value[1] })
    else if (type === 'fireproof') table.fireproof.add('minecraft:' + id)
    else if (type === 'playlist' || type === 'leaves' || type === 'leafSupport')
      table[type].add(id)
    else if ((type === 'fuel' || type === 'compost') && typeof value === 'number')
      table[type].set('minecraft:' + id, value)
    else if (typeof value === 'string') table.recipes.set(key, 'minecraft:' + value)
  }
  tables.push(table)
}

// No DataVersion means the most recent profile. Never silently give an
// intermediate release capabilities that are only confirmed later.
export function mechanics(version = 0) {
  if (!version) return tables[tables.length - 1]
  for (let i = tables.length - 1; i >= 0; i--)
    if (version >= tables[i].version) return tables[i]
  return tables[0]
}

export function discItems(version = 0) {
  return [...mechanics(version).songs.keys()].map((id) =>
    id.replace('minecraft:', 'minecraft:music_disc_'),
  )
}

// undefined = ordinary rejected item. null = playable, but metadata unavailable.
export function songOf(item: Item, table: Mechanics): Song | null | undefined {
  const components = item.data?.components
  if (components?.['!minecraft:jukebox_playable'] !== undefined) return
  const override = components?.['minecraft:jukebox_playable']
  if (override !== undefined) {
    const key = typeof override === 'string' ? override : override?.song
    if (typeof key !== 'string') return null
    return table.songs.get(key.includes(':') ? key : 'minecraft:' + key) ?? null
  }
  if (!item.id.startsWith('minecraft:music_disc_')) return
  return table.songs.get('minecraft:' + item.id.slice('minecraft:music_disc_'.length)) ?? null
}
