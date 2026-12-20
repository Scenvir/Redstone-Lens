import { sameData, tagTypes, type Part, type Vec } from './litematic.ts'

export type Resolution = { op: 'deduplicate' } | { op: 'resolve'; pos: Vec; keep: string }

// Compare only after grouping by schematic coordinates. Top-level x/y/z are
// local to each region's low corner. Nested coordinates remain significant.
function blockData(nbt: Part['nbt']) {
  if (!nbt) return nbt
  const { x, y, z, ...rest } = nbt
  if (nbt[tagTypes]) {
    const { x, y, z, ...types } = nbt[tagTypes]
    Object.defineProperty(rest, tagTypes, { value: types })
  }
  return rest
}
export function sameBlock(a: Part, b: Part) {
  return (
    a.id === b.id &&
    sameData(a.state, b.state) &&
    sameData(blockData(a.nbt), blockData(b.nbt), true) &&
    sameData(a.items, b.items)
  )
}
export function identical(group: Part[]) {
  return (
    group.length > 1 &&
    new Set(group.map((p) => p.region)).size === group.length &&
    group.every((p) => sameBlock(group[0], p))
  )
}
export function overlapMessage(key: string) {
  return '坐标 (' + key + ') 有重叠方块，请在「投影分区」中先合并相同内容或选择保留的区域。'
}
