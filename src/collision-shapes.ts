import type { Cell } from './circuit.ts'
import { isPane } from './panes.ts'
import { delta, directions } from './pistons.ts'
import { grindstone, type Box } from './projectile-collision.ts'

const empty =
  /^(?:water|lava|bubble_column|air|fire|glow_lichen|seagrass|tall_seagrass|kelp|kelp_plant|resin_clump|light|hanging_roots|redstone_wire|redstone_torch|redstone_wall_torch|torch|wall_torch|lever|tripwire|tripwire_hook|short_grass|tall_grass|.*_button|.*_pressure_plate|.*rail|.*_sign|.*_banner)$/

// The cache is keyed only by id. State-dependent blocks bypass it, even
// when currently closed or double. Never cache boxes adjusted by a piston.
const fixed = new Map<string, Box[]>()
const full: Box[] = [[0, 0, 0, 1, 1, 1]]
const none: Box[] = []
export function blocksCurrent(c: Cell) {
  return !empty.test(c.id) && !(c.id.endsWith('_trapdoor') && c.state.open === 'true')
}
function shape(c: Cell) {
  const id = c.id,
    s = c.state
  if (!blocksCurrent(c)) return
  if (id.endsWith('_slab') && s.type !== 'double') return s.type === 'top' ? [0.5, 1] : [0, 0.5]
  if (id.endsWith('_trapdoor')) return s.half === 'top' ? [0.8125, 1] : [0, 0.1875]
  if (id.endsWith('_carpet')) return [0, 0.0625]
  if (id === 'scaffolding') return [14 / 16, 1]
  if (id === 'repeater' || id === 'comparator') return [0, 0.125]
  if (id === 'daylight_detector') return [0, 0.375]
  if (id === 'mud' || id === 'soul_sand') return [0, 14 / 16]
  if (id === 'snow') return [0, Math.max(0, Math.min(1, ((Number(s.layers) || 1) - 1) / 8))]
  return [0, 1]
}

const fenceArms: Record<string, Box> = {
  north: [0.375, 0, 0, 0.625, 1.5, 0.375],
  south: [0.375, 0, 0.625, 0.625, 1.5, 1],
  west: [0, 0, 0.375, 0.375, 1.5, 0.625],
  east: [0.625, 0, 0.375, 1, 1.5, 0.625],
}
const hopperBoxes: Box[] = [
  [0, 0, 0, 1, 0.625, 1],
  [0, 0.625, 0, 0.125, 1, 1],
  [0.875, 0.625, 0, 1, 1, 1],
  [0.125, 0.625, 0, 0.875, 1, 0.125],
  [0.125, 0.625, 0.875, 0.875, 1, 1],
]
// Hollow from y=4/16 and open between the four feet. The complete rim
// still blocks movement but the block must not seal a hopper below it.
const cauldronBoxes: Box[] = [
  [0, 3 / 16, 0, 1, 4 / 16, 1],
  [0, 4 / 16, 0, 2 / 16, 1, 1],
  [14 / 16, 4 / 16, 0, 1, 1, 1],
  [2 / 16, 4 / 16, 0, 14 / 16, 1, 2 / 16],
  [2 / 16, 4 / 16, 14 / 16, 14 / 16, 1, 1],
]
for (const x of [0, 12])
  for (const z of [0, 12]) {
    const edgeX = x === 0 ? 0 : 14,
      edgeZ = z === 0 ? 0 : 14
    cauldronBoxes.push(
      [edgeX / 16, 0, z / 16, (edgeX + 2) / 16, 3 / 16, (z + 4) / 16],
      [
        (x === 0 ? 2 : 12) / 16,
        0,
        edgeZ / 16,
        (x === 0 ? 4 : 14) / 16,
        3 / 16,
        (edgeZ + 2) / 16,
      ],
    )
  }
// Stairs have a solid half and one to three quarters in the other half.
// Left and right are relative to the direction of ascent, even upside down.
function stairBoxes(c: Cell): Box[] {
  const top = c.state.half === 'top'
  const boxes: Box[] = [top ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]]
  const [dx, , dz] = delta[directions.indexOf(c.state.facing)] ?? delta[3]
  const corner = c.state.shape ?? 'straight'
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const front = x * dx + z * dz > 0
      const side = x * dz - z * dx > 0 === corner.endsWith('left')
      if (
        corner.startsWith('outer')
          ? front && side
          : front || (corner.startsWith('inner') && side)
      )
        boxes.push([
          x > 0 ? 0.5 : 0,
          top ? 0 : 0.5,
          z > 0 ? 0.5 : 0,
          x > 0 ? 1 : 0.5,
          top ? 0.5 : 1,
          z > 0 ? 1 : 0.5,
        ])
    }
  return boxes
}
// The plate fills only the front quarter. The narrow rod behind it does
// not seal a hopper under a newly broken box, even during extension.
export function pistonHead(c: Cell): Box[] {
  const dir = directions.indexOf(c.state.facing)
  const axis = dir < 2 ? 0 : dir < 4 ? 2 : 1
  const plate: Box = [0, 0, 0, 1, 1, 1]
  const rod: Box = [6 / 16, 6 / 16, 6 / 16, 10 / 16, 10 / 16, 10 / 16]
  const extra = c.state.short === 'true' ? 0 : 4 / 16
  if (dir & 1) {
    plate[axis + 3] = rod[axis] = 4 / 16
    rod[axis + 3] = 1 + extra
  } else {
    plate[axis] = rod[axis + 3] = 12 / 16
    rod[axis] = -extra
  }
  return [plate, rod]
}
export function collision(c: Cell, ray = false): Box[] {
  if (c.id === 'grindstone') return grindstone(c)
  // Powder snow's support for falling blocks does not obstruct a pearl ray.
  if (ray && c.id === 'powder_snow') return none
  const cached = fixed.get(c.id)
  if (cached) return cached
  if (c.id === 'end_rod') {
    const rod: Box = [6 / 16, 6 / 16, 6 / 16, 10 / 16, 10 / 16, 10 / 16]
    const axis = delta[directions.indexOf(c.state.facing)]?.findIndex((n) => n !== 0) ?? 1
    rod[axis] = 0
    rod[axis + 3] = 1
    return [rod]
  }
  if (c.id === 'flower_pot' || c.id.startsWith('potted_'))
    return [[5 / 16, 0, 5 / 16, 11 / 16, 6 / 16, 11 / 16]]
  if (c.id === 'soul_fire' || c.id === 'cobweb' || c.id === 'nether_portal') return []
  if (c.id === 'piston_head') return pistonHead(c)
  if (c.id === 'honey_block') return [[1 / 16, 0, 1 / 16, 15 / 16, 15 / 16, 15 / 16]]
  if (c.id === 'cauldron' || c.id.endsWith('_cauldron')) return cauldronBoxes
  if (c.id.endsWith('_stairs')) return stairBoxes(c)
  if (isPane(c.id)) {
    const { north, south, east, west } = c.state
    return [
      [west === 'true' ? 0 : 7 / 16, 0, 7 / 16, east === 'true' ? 1 : 9 / 16, 1, 9 / 16],
      [7 / 16, 0, north === 'true' ? 0 : 7 / 16, 9 / 16, 1, south === 'true' ? 1 : 9 / 16],
    ]
  }
  if (c.id.endsWith('_wall')) {
    const boxes: Box[] = []
    if (c.state.up !== 'false') boxes.push([0.25, 0, 0.25, 0.75, 1.5, 0.75])
    for (const side of directions.slice(0, 4)) {
      if (!['low', 'tall'].includes(c.state[side])) continue
      boxes.push([
        side === 'west' ? 0 : 5 / 16,
        0,
        side === 'north' ? 0 : 5 / 16,
        side === 'east' ? 1 : 11 / 16,
        1.5,
        side === 'south' ? 1 : 11 / 16,
      ])
    }
    return boxes
  }
  if (c.id === 'chest' || c.id === 'trapped_chest' || c.id === 'ender_chest') {
    const [x, , z] = delta[directions.indexOf(c.state.facing)] ?? delta[3]
    const sign = c.state.type === 'right' ? 1 : c.state.type === 'left' ? -1 : 0
    const dx = z * sign,
      dz = -x * sign
    return [
      [
        dx < 0 ? 0 : 1 / 16,
        0,
        dz < 0 ? 0 : 1 / 16,
        dx > 0 ? 1 : 15 / 16,
        14 / 16,
        dz > 0 ? 1 : 15 / 16,
      ],
    ]
  }
  if (c.id.endsWith('_trapdoor') && c.state.open === 'true') {
    const [dx, , dz] = delta[directions.indexOf(c.state.facing)] ?? delta[3]
    return [
      [
        dx < 0 ? 13 / 16 : 0,
        0,
        dz < 0 ? 13 / 16 : 0,
        dx > 0 ? 3 / 16 : 1,
        1,
        dz > 0 ? 3 / 16 : 1,
      ],
    ]
  }
  if (c.id.endsWith('_fence_gate')) {
    if (c.state.open === 'true') return []
    return ['east', 'west'].includes(c.state.facing)
      ? [[0.375, 0, 0, 0.625, 1.5, 1]]
      : [[0, 0, 0.375, 1, 1.5, 0.625]]
  }
  if (c.id.endsWith('_coral_wall_fan')) return []
  if (c.id.endsWith('_fence')) {
    const boxes: Box[] = [[0.375, 0, 0.375, 0.625, 1.5, 0.625]]
    for (const arm in fenceArms) if (c.state[arm] === 'true') boxes.push(fenceArms[arm])
    return boxes
  }
  if (c.id === 'hopper') return hopperBoxes
  const span = shape(c)
  const boxes: Box[] =
    !span || span[1] <= span[0]
      ? none
      : span[0] === 0 && span[1] === 1
        ? full
        : [[0, span[0], 0, 1, span[1], 1]]
  if (
    fixed.size < 2048 &&
    c.id !== 'snow' &&
    !c.id.endsWith('_trapdoor') &&
    !c.id.endsWith('_slab')
  )
    fixed.set(c.id, boxes)
  return boxes
}
