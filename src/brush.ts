import type { Props, Vec } from './litematic.ts'
export type Brush = { id: string; state: Props }
export function sample(p: Brush): Brush {
  return { id: p.id, state: { ...p.state } }
}
const clockwise: Record<string, string> = {
  north: 'east',
  east: 'south',
  south: 'west',
  west: 'north',
}
const shapes: Record<string, string> = {
  east_west: 'north_south',
  north_south: 'east_west',
  north_east: 'south_east',
  south_east: 'south_west',
  south_west: 'north_west',
  north_west: 'north_east',
}
export function rotate(block: Brush): Brush {
  const state: Props = {}
  for (const [key, v] of Object.entries(block.state)) {
    let value = v
    if (key === 'facing' && Object.hasOwn(clockwise, v)) value = clockwise[v]
    if (key === 'orientation')
      value = v
        .split('_')
        .map((d) => (Object.hasOwn(clockwise, d) ? clockwise[d] : d))
        .join('_')
    if (key === 'axis' && (v === 'x' || v === 'z')) value = v === 'x' ? 'z' : 'x'
    if (key === 'rotation' && /^\d+$/.test(v)) value = String((Number(v) + 4) % 16)
    if (key === 'shape' && Object.hasOwn(shapes, v)) value = shapes[v]
    if (key === 'shape' && v.startsWith('ascending_') && Object.hasOwn(clockwise, v.slice(10)))
      value = 'ascending_' + clockwise[v.slice(10)]
    state[Object.hasOwn(clockwise, key) ? clockwise[key] : key] = value
  }
  return { id: block.id, state }
}
export function validPosition(pos: Vec) {
  return (
    Array.isArray(pos) &&
    pos.length === 3 &&
    pos.every((n) => Number.isInteger(n) && Math.abs(n) <= 30000000)
  )
}
