import type { Part, Scene, Vec } from './litematic.ts'
import { insideEntity, type Region } from './selection.ts'
import { overlappingBlocks } from './editing.ts'

export type RegionFocus = { name: string; mode: 'highlight' | 'only' }
export type Entry = Region & { name: string; blocks: number; entities: number; color: string }
const colors = ['#326fff', '#08a486', '#a55bde', '#dd6b23', '#0788be', '#d24c81']
// Follow the exporter's area assignment for edits. Sparse edits outside a
// multi-region file will be split into new runs when actually exported.
function regionOf(scene: Scene) {
  const areas = scene.regionBounds
  if (!areas?.size) return (p: Part) => p.region
  const first = areas.keys().next().value!
  if (areas.size === 1) return (_p: Part) => first
  let outside = '分区外编辑（导出时分区）'
  while (areas.has(outside)) outside += '*'
  return (p: Part) => {
    const current = areas.get(p.region)
    if (
      current &&
      ((p.kind === 'entity' && p.editKey === undefined) || insideEntity(current, p.pos))
    )
      return p.region
    for (const [name, r] of areas) if (insideEntity(r, p.pos)) return name
    return outside
  }
}
export function regionEntries(scene: Scene) {
  const region = regionOf(scene)
  const rows = new Map<string, Entry>()
  function create(name: string, r: Region) {
    const row: Entry = {
      min: [...r.min],
      max: [...r.max],
      name,
      blocks: 0,
      entities: 0,
      color: colors[rows.size % colors.length],
    }
    rows.set(name, row)
    return row
  }
  // The saved region extends through air, even for an entirely empty region.
  for (const [name, r] of scene.regionBounds ?? []) create(name, r)
  for (const p of scene.parts) {
    const at = p.pos.map(Math.floor) as Vec
    const name = region(p)
    const row = rows.get(name) ?? create(name, { min: at, max: at })
    if (p.kind === 'block') row.blocks++
    else row.entities++
    if (p.kind === 'entity' && p.editKey === undefined && scene.regionBounds?.has(p.region))
      continue
    for (let i = 0; i < 3; i++) {
      row.min[i] = Math.min(row.min[i], at[i])
      row.max[i] = Math.max(row.max[i], at[i])
    }
  }
  return [...rows.values()]
}

// The viewer uses the very same membership rule for listing and highlighting.
// Do not treat the region bounds as a membership test for saved parts.
export function regionLayers(scene: Scene, focus: RegionFocus) {
  const region = regionOf(scene)
  const foreground: Part[] = [],
    background: Part[] = []
  const skip = new Set<Part>()
  if (focus.mode === 'highlight' && scene.regions > 1) {
    // A foreground cell owns its position, even if the other region has a
    // different state. Avoid coincident background faces and double opacity.
    for (const group of overlappingBlocks(scene.parts).values()) {
      const owner = group.find((p) => region(p) === focus.name) ?? group[0]
      for (const p of group) if (p !== owner) skip.add(p)
    }
  }
  for (const p of scene.parts) {
    if (region(p) === focus.name) foreground.push(p)
    else if (focus.mode === 'highlight' && !skip.has(p)) background.push(p)
  }
  return {
    display: { ...scene, parts: foreground },
    background: background.length ? background : undefined,
  }
}
