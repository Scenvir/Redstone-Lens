import type { Cell } from './circuit.ts'
import data from './pane-data.json' with { type: 'json' }

type Rule = {
  keys: string[]
  masks: Record<string, number | undefined>
  instrument: string
  above: boolean
}
const modern = new Map<string, Rule>()
for (const rule of data.groups) for (const id of rule.ids) modern.set(id, rule)
const legacy = new Map([...modern, ...Object.entries(data.legacy.overrides)])

export function isPane(id: string) {
  return id.endsWith('glass_pane') || id === 'iron_bars' || id.endsWith('copper_bars')
}

function rules(version: number) {
  return version > 0 && version <= data.legacy.version ? legacy : modern
}

export function noteInstrument(under?: string, over?: string, version = 0) {
  const table = rules(version)
  const head = over && table.get(over)
  if (head && head.above) return head.instrument
  const base = under && table.get(under)
  return base && !base.above ? base.instrument : 'harp'
}

// Bits 0–3 are pane connections (east, west, south, north). Bit 4 is
// a sturdy top and bits 5–8 are sturdy sides in the same direction order.
// Glass can support both panes and scaffolding without conducting redstone.
export function connectionMask(cell: Cell, version = 0) {
  const rule = rules(version).get(cell.id)
  if (!rule) return 0
  const key = rule.keys.length ? rule.keys.map((k) => cell.state[k]).join() : ''
  return rule.masks[key] ?? 0
}
