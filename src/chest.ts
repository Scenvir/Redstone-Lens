import type { Part, Vec } from './litematic.ts'
import type { UV } from './assets.ts'

// A closed Java chest faces +Z before the block rotation. Left and right
// refer to ChestType, with the joining faces at local x=0 and x=16.
function geometry(type: string) {
  const single = type === 'single',
    left = type === 'left'
  const x = left ? 0 : 1,
    w = single ? 14 : 15
  const piece = (from: Vec, to: Vec, v: number, kind: 'base' | 'lid' | 'lock') => {
    const [a, b, c] = to.map((n, i) => n - from[i])
    // The bottom extends one pixel inside the lid. Clip the covered row.
    const cut = kind === 'base' ? 1 : 0
    const face = (u: number, t: number, end: number, bottom: number): UV => [
      u / 4,
      t / 4,
      end / 4,
      bottom / 4,
    ]
    const side = (u: number, width: number) => face(u + width, v + c + b + cut, u, v + c + cut)
    const rects: (UV | undefined)[] = [
      side(c + a, c),
      side(0, c),
      kind === 'base' ? undefined : face(c + a, v + c, c + 2 * a, v),
      kind === 'lid' ? undefined : face(c, v, c + a, v + c),
      side(c + a + c, a),
      kind === 'lock' ? undefined : side(c, a),
    ]
    if (!single) rects[left ? 1 : 0] = undefined
    return { from, to, rects }
  }
  const lock = single ? 7 : left ? 0 : 15
  return [
    piece([x, 0, 1], [x + w, 9, 15], 19, 'base'),
    piece([x, 9, 1], [x + w, 14, 15], 0, 'lid'),
    piece([lock, 7, 15], [lock + (single ? 2 : 1), 11, 16], 0, 'lock'),
  ]
}
const models = { single: geometry('single'), left: geometry('left'), right: geometry('right') }
export function chestModel(p: Part) {
  if (p.kind !== 'block' || !p.id.endsWith('chest')) return
  const k = p.id.slice(10)
  if (!p.id.startsWith('minecraft:')) return
  const material =
    k === 'chest'
      ? 'normal'
      : k === 'trapped_chest'
        ? 'trapped'
        : k === 'ender_chest'
          ? 'ender'
          : undefined
  const copper = material
    ? undefined
    : /^(?:waxed_)?(?:(exposed|weathered|oxidized)_)?copper_chest$/.exec(k)
  if (!material && !copper) return
  const type =
    material !== 'ender' && (p.state.type === 'left' || p.state.type === 'right')
      ? p.state.type
      : 'single'
  const name = material ?? 'copper' + (copper?.[1] ? '_' + copper[1] : '')
  return { texture: '@chest/' + name + (type === 'single' ? '' : '_' + type), pieces: models[type] }
}
