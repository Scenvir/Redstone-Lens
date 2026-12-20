import { nested } from '../src/inspection.ts'

// Count each shell exactly once, including boxes placed by a dispenser and
// vehicles which have turned into entities. The live slots of a placed box
// replace the contents on its original item.
export function inventory(cells, bodies) {
  const totals = new Map()
  const count = (id, n) => totals.set(id, (totals.get(id) ?? 0) + n)
  function add(it) {
    // Audit buckets and fluid sources separately. All other items are
    // counted by their full id.
    if (it.id === 'minecraft:water_bucket' || it.id === 'minecraft:lava_bucket') {
      count('minecraft:bucket', it.count)
      count(it.id === 'minecraft:water_bucket' ? 'stored-water' : 'stored-lava', it.count)
      return
    }
    count(it.id, it.count)
    if (it.id.endsWith('shulker_box') || /(minecart|_boat|_raft)$/.test(it.id))
      for (const entry of nested(it)) add(entry)
  }
  for (const c of cells) {
    // Moving rails can independently lose or regain water from nearby sources.
    if (c.state.waterlogged === 'true' && !c.id.endsWith('rail')) count('stored-water', 1)
    if (!c.hidden && (c.id === 'water' || c.id === 'lava') && c.state.level === '0')
      count('stored-' + c.id, 1)
    if (c.deployed) count(c.deployed.id, 1)
    c.stock?.items.forEach(add)
  }
  for (const b of bodies) {
    if (b.carrier || (b.index >= 0 && b.cargo)) count('minecraft:' + b.id, 1)
    b.cargo?.forEach(add)
    if (b.item) add(b.item)
  }
  return totals
}

// Independent budget for one completed MIS010 replenishment cycle. Two
// logs make eight planks, the ring makes a chest and two shells turn it
// into an empty box. No plank or chest may remain unaccounted for.
export function replenished(initial) {
  const expected = new Map(initial)
  for (const [name, n] of [
    ['oak_log', -2],
    ['shulker_shell', -2],
    ['shulker_box', 1],
  ]) {
    const key = 'minecraft:' + name
    expected.set(key, (expected.get(key) ?? 0) + n)
  }
  return expected
}
