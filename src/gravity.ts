import type { Cell } from './circuit.ts'
import type { Vec } from './litematic.ts'
import { connectionMask } from './panes.ts'
import { traceBlocks, type Box } from './projectile-collision.ts'

export const powder = (id: string) => id.endsWith('_concrete_powder') && !id.includes(':')
export const gravityBlock = (id: string) =>
  id === 'sand' ||
  id === 'red_sand' ||
  id === 'gravel' ||
  powder(id) ||
  id === 'anvil' ||
  id === 'chipped_anvil' ||
  id === 'damaged_anvil' ||
  id === 'dragon_egg'
export const replaces = (c?: Cell) =>
  !c ||
  /^(?:water|lava|bubble_column|air|fire|soul_fire|short_grass|tall_grass|fern|large_fern|dead_bush|glow_lichen|seagrass|tall_seagrass|resin_clump|light|hanging_roots)$/.test(
    c.id,
  ) ||
  (c.id === 'snow' && (c.state.layers ?? '1') === '1')
export const liquidWater = (c?: Cell) => c?.id === 'water' || c?.id === 'bubble_column'

const aquatic = new Set(['seagrass', 'tall_seagrass', 'kelp', 'kelp_plant'])
export const containsWater = (c?: Cell) =>
  !!c && (liquidWater(c) || c.state.waterlogged === 'true' || aquatic.has(c.id))

// ConcretePowderBlock.touchesLiquid checks the neighbor's face towards the powder.
// Water below only matters after the powder itself starts falling into it.
export function powderContact(c: Cell | undefined, direction: number, version = 0) {
  if (!c || direction === 5 || !containsWater(c)) return false
  if (direction < 4) return !(connectionMask(c, version) & (32 << (direction ^ 1)))
  // The pane table only stores horizontal faces and the top. These are the
  // water-bearing states with a sturdy underside on both tested cores.
  const { id, state } = c
  if (id.endsWith('_slab')) return state.type === 'top'
  if (id.endsWith('_stairs')) return state.half === 'top'
  if (id.endsWith('_trapdoor')) return state.open === 'true' || state.half === 'top'
  return !/^(?:mangrove_roots|barrier|(?:soul_)?campfire|(?:calibrated_)?sculk_sensor|sculk_shrieker|(?:[a-z_]+_)?copper_grate)$/.test(
    id,
  )
}

const surface: Box = [0, 0, 0, 1, Math.fround(8 / 9), 1]
const submerged: Box = [0, 0, 0, 1, 1, 1]

// FallingBlockEntity uses COLLIDER + SOURCE_ONLY. A dry wall can intercept
// the ray first, even when the axis-by-axis movement passed around it.
export function crossedSource(
  before: Vec,
  after: Vec,
  cells: Cell[],
  at: (pos: Vec) => number,
  offsets: Map<number, Vec>,
  collider: (i: number) => Box[],
) {
  const delta = after.map((v, k) => v - before[k]) as Vec
  const hit = traceBlocks(before, delta, at, offsets, (i) => {
    const c = cells[i]
    const boxes = collider(i)
    if (!containsWater(c) || (c.id === 'water' && Number(c.state.level))) return boxes
    const [x, y, z] = c.pos
    return [...boxes, containsWater(cells[at([x, y + 1, z])]) ? submerged : surface]
  })
  if (hit && containsWater(cells[at(hit.cell)])) return hit.cell
}
