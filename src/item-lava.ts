import type { Cell } from './circuit.ts'
import type { Item, Vec } from './litematic.ts'
import type { Mechanics } from './vanilla.ts'

export function fireproof(item: Item, table: Mechanics) {
  const components = item.data?.components
  if (components?.['!minecraft:damage_resistant'] !== undefined) return false
  const override = components?.['minecraft:damage_resistant']
  if (override !== undefined) return override?.types === '#minecraft:is_fire'
  if (components?.['minecraft:fire_resistant'] !== undefined) return true
  return table.fireproof.has(item.id)
}

type Lookup = (pos: Vec) => Cell | undefined

export function lavaDepth(pos: Vec, at: Lookup, end = pos, inset = 0.001) {
  const r = 0.125 - inset
  const y = Math.min(pos[1], end[1])
  const lastX = Math.floor(Math.max(pos[0], end[0]) + r)
  const lastY = Math.floor(Math.max(pos[1], end[1]) + 0.25 - inset)
  const lastZ = Math.floor(Math.max(pos[2], end[2]) + r)
  let depth = 0
  for (let a = Math.floor(Math.min(pos[0], end[0]) - r); a <= lastX; a++)
    for (let c = Math.floor(Math.min(pos[2], end[2]) - r); c <= lastZ; c++)
      for (let h = Math.floor(y + inset); h <= lastY; h++) {
        const block = at([a, h, c])
        if (block?.id !== 'lava') continue
        const n = Number(block.state.level)
        const surface =
          at([a, h + 1, c])?.id === 'lava' ? 1 : Math.fround((n > 0 && n < 8 ? 8 - n : 8) / 9)
        if (h + surface > y + inset) depth = Math.max(depth, h + surface - y)
      }
  return depth
}

// Modern block effects follow the collision axes (Y, then largest horizontal
// component). Checking the diagonal bounding box would also burn nearby misses.
export function touchesLava(from: Vec, to: Vec, at: Lookup, table: Mechanics) {
  if (table.version <= 4189) return lavaDepth(to, at) > 0
  const inset = Math.fround(1e-5)
  if (from[0] === to[0] && from[2] === to[2]) return lavaDepth(from, at, to, inset) > 0
  const corner: Vec = [from[0], to[1], from[2]]
  if (from[1] !== to[1] && lavaDepth(from, at, corner, inset)) return true
  if (from[0] !== to[0] && from[2] !== to[2]) {
    const first = Math.abs(to[0] - from[0]) >= Math.abs(to[2] - from[2]) ? 0 : 2
    const next: Vec = [...corner]
    next[first] = to[first]
    if (lavaDepth(corner, at, next, inset)) return true
    return lavaDepth(next, at, to, inset) > 0
  }
  return lavaDepth(corner, at, to, inset) > 0
}

type Drop = {
  item?: Item
  health?: number
  touchedLava?: boolean
  fireTicks?: number
}

// 1.21.4 applies lava damage in the next base tick. 26.4 applies it
// during block effects, then the first burn tick also hits an item
// that already crossed the source. Preserve health lost to explosions.
export function burned(drop: Drop, touching: boolean, wet: boolean, table: Mechanics) {
  const lava = table.version <= 4189 ? drop.touchedLava : touching
  drop.touchedLava = touching
  if (wet) drop.fireTicks = 0
  if (!(lava || drop.fireTicks) || !drop.item || fireproof(drop.item, table)) return false
  let health = drop.health ?? 5
  if (drop.fireTicks) {
    if (drop.fireTicks % 20 === 0) health--
    drop.fireTicks--
  }
  if (lava) {
    health -= 4
    drop.fireTicks = 300
  }
  drop.health = health
  return health <= 0
}
