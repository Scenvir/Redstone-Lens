// Local only. Feed copies of the furnace schematics without touching the originals.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { inflate, parseNBT, fromTree } from '../src/litematic.ts'
import { writeNBT } from '../src/nbt-writer.ts'
import { simulationParts } from '../src/circuit.ts'
import { nested } from '../src/inspection.ts'
export function furnaceFiles(root) {
  return readdirSync(root, { recursive: true })
    .filter((f) => /^04 .+[/\\].*\.litematic$/i.test(f))
    .sort()
}
export function variant(name) {
  if (name.includes('Liuyun')) return 'Carpet'
  if (name.includes('装饰版')) return 'Decorated'
  if (name.includes('加载器版')) return 'Loader'
  return 'Coal'
}
export function furnaceControl(name) {
  return variant(name) === 'Carpet'
    ? [42, 18, 4]
    : variant(name) === 'Decorated'
      ? [56, 54, 7]
      : [53, name.includes('1728') ? 27 : 51, 4]
}
export function fixture(root, file, mode) {
  const name = basename(file),
    source = readFileSync(join(root, file)),
    tree = parseNBT(inflate(source), true)
  const model = fromTree(tree, name)
  const parts = simulationParts(model)
  const at = new Map(parts.filter((p) => p.kind === 'block').map((p) => [p.pos.join(), p]))
  const furnaces = parts.filter((p) => p.id === 'minecraft:furnace')
  // The coal machines have a row of additional furnaces outside the feed lines.
  const ovens = furnaces.filter(
    ({ pos: [x, y, z] }) => at.get([x, y + 1, z].join())?.id === 'minecraft:hopper',
  )
  const n = Number(name.slice(0, 4))
  assert.equal(ovens.length, n)
  const carpet = name.includes('Liuyun')
  const key = 'Furn' + n + variant(name) + mode
  assert.equal(furnaces.length - n, carpet ? 0 : n / 216)
  const pos = mode === 'Button' ? furnaceControl(name) : mode === 'BoxOn' ? [9, 29, 48] : undefined
  if (pos)
    assert.equal(
      at.get(pos.join()).id,
      mode === 'Button'
        ? carpet
          ? 'minecraft:stone_button'
          : 'minecraft:note_block'
        : 'minecraft:lever',
    )
  let extraFuel = 0
  if (mode === 'Full' || mode === 'Hopper') {
    for (const oven of ovens) {
      const [x, y, z] = oven.pos
      const feed = mode === 'Full' ? oven : at.get([x, y + 1, z].join())
      if (mode === 'Hopper') assert.equal(feed.id, 'minecraft:hopper')
      assert.ok(oven.items.every((i) => i.slot === 1))
      assert.ok(!feed.items.some((i) => i.slot === 0))
      const stack = (id, Slot) => ({
        Slot,
        id: 'minecraft:' + id,
        ...(model.version < 3837 ? { Count: 1 } : { count: 1 }),
      })
      if (!oven.items.length) {
        oven.nbt.Items = [stack('coal', 1)]
        extraFuel++
      }
      if (mode === 'Full' && oven.nbt.cooking_total_time === 0) oven.nbt.cooking_total_time = 200
      // Empty NBT lists may have original element type END. Use a fresh list.
      feed.nbt.Items = [...(feed.nbt.Items ?? []), stack('sand', 0)]
    }
  } else if (mode === 'Box' || mode === 'BoxOn') {
    assert.ok(carpet)
    const sample = at.get('8,30,48'),
      input = at.get('8,30,46')
    const box = sample.items.find((i) => nested(i).some((j) => j.id === 'minecraft:sand'))
    assert.ok(box)
    for (const id of ['sand', 'oak_log', 'cobblestone'])
      assert.equal(
        nested(box)
          .filter((i) => i.id === 'minecraft:' + id)
          .reduce((s, i) => s + i.count, 0),
        576,
      )
    assert.equal(
      nested(box).reduce((s, i) => s + i.count, 0),
      1728,
    )
    assert.equal(input.items.length, 0)
    sample.nbt.Items = sample.nbt.Items.filter((i) => i.Slot !== box.slot)
    input.nbt.Items = [box.data]
    box.data.Slot = 0
  } else assert.ok(['Idle', 'Button'].includes(mode))
  const raw = mode === 'Button' || mode === 'Idle' ? source : writeNBT(tree)
  const scene = fromTree(parseNBT(inflate(raw), true), name)
  const live = simulationParts(scene)
  if (mode === 'Full' || mode === 'Hopper')
    assert.equal(
      live.filter(
        (b) =>
          b.id === (mode === 'Full' ? 'minecraft:furnace' : 'minecraft:hopper') &&
          b.items.some((i) => i.id === 'minecraft:sand' && i.slot === 0 && i.count === 1),
      ).length,
      n,
    )
  return {
    name,
    key,
    mode,
    n,
    raw,
    scene,
    parts: live,
    pos,
    extraFuel,
    ticks: mode.startsWith('Box') ? 1200 : mode === 'Button' || mode === 'Idle' ? 200 : 240,
  }
}
