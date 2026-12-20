import test from 'node:test'
import assert from 'node:assert/strict'
import { Group } from 'three'
import { useBlock, planBuild, previewPart, extendStroke } from '../src/building.ts'
import { palette, applyDraft, history, edited, validateEdits } from '../src/editing.ts'
import { EditMesh } from '../src/edit-mesh.ts'
import { assemble, clear } from '../src/mesh.ts'

const held = (name) => palette.find((b) => b.id === 'minecraft:' + name)
const part = (pos, id = 'stone', s = {}) =>
  previewPart(pos, { id: 'minecraft:' + id, state: { ...held(id)?.state, ...s } })
const index = (parts) => new Map(parts.map((p) => [p.pos.join(), p]))
const at = [4, 1, 3]
const base = { min: [0, 0, 0], max: [20, 8, 18], parts: [] }
test('normal use cycles the original repeater without disturbing state, NBT or its support', () => {
  const p = part(at, 'repeater', { facing: 'east', locked: 'true', powered: 'true' })
  p.nbt = { custom: 6 }
  const original = { ...base, parts: [part([4, 0, 3]), p] }
  let scene = original
  const steps = []
  for (const delay of [2, 3, 4, 1]) {
    const command = useBlock(scene.parts[1], index(scene.parts))
    steps.push(command.edit)
    scene = edited(original, steps)
    assert.equal(scene.parts.length, 2)
    assert.deepEqual(scene.parts[1].state, { ...p.state, delay: String(delay) })
    assert.deepEqual(scene.parts[1].nbt, p.nbt)
  }
  assert.equal(p.state.delay, '1')
})
test('persistent controls, read-only stock inspection and two-part door operations', () => {
  const empty = new Map()
  for (const [id, key, before, after] of [
    ['comparator', 'mode', 'compare', 'subtract'],
    ['lever', 'powered', 'true', 'false'],
    ['daylight_detector', 'inverted', 'false', 'true'],
    ['note_block', 'note', '24', '0'],
    ['oak_trapdoor', 'open', 'false', 'true'],
    ['redstone_wire', 'north', 'side', 'none'],
  ])
    assert.equal(useBlock(part(at, id, { [key]: before }), empty).edit.block.state[key], after)
  assert.equal(useBlock(part(at, 'hopper'), empty).edit, undefined)
  assert.equal(useBlock(part(at, 'iron_trapdoor'), empty), undefined)
  const door = [
    part(at, 'oak_door', { half: 'lower' }),
    part([4, 2, 3], 'oak_door', { half: 'upper' }),
  ]
  const cmd = useBlock(door[1], index(door))
  assert.deepEqual(
    cmd.edit.batch.map((e) => e.block.state.open),
    ['true', 'true'],
  )
})
const opt = { assist: true, manual: false, gridY: 0 }
test('a line follows its longest axis, wires and rails see earlier neighbors, and the preview matches replay', () => {
  for (const id of ['rail', 'powered_rail', 'redstone_wire']) {
    const opts = { ...opt, start: [6, 0, 3] }
    const line = planBuild(new Map(), held(id), [4, 0, 12], opts)
    assert.equal(line.axis, 2)
    assert.equal(line.parts.length, 10)
    validateEdits([line.edit])
    const stored = edited(base, [line.edit])
    assert.deepEqual(
      stored.parts.map((p) => [p.pos, p.state]),
      line.parts.map((p) => [p.pos, p.state]),
    )
    for (const p of stored.parts) {
      assert.equal(p.pos[0], 6)
      if (id.endsWith('rail')) assert.equal(p.state.shape, 'north_south')
      else
        assert.deepEqual(
          [p.state.north, p.state.east, p.state.west, p.state.south],
          ['side', 'none', 'none', 'side'],
        )
    }
  }
  const reverse = planBuild(new Map(), held('stone'), [-8, 0, 0], { ...opt, start: [-3, 0, 0] })
  assert.equal(reverse.parts.length, 6)
  assert.deepEqual(reverse.parts.at(-1).pos, [-8, 0, 0])
})
test('no floating repeaters, vertical rails, half-written lines or overwritten inventory', () => {
  const floor = part([4, 0, 3], 'repeater')
  assert.match(planBuild(index([floor]), held('repeater'), at, opt).error, /支撑/)
  assert.match(planBuild(new Map(), held('rail'), at, { ...opt, start: [4, 0, 3] }).error, /水平/)
  const chest = part([1, 0, 0], 'chest')
  assert.match(
    planBuild(index([chest]), held('stone'), [4, 0, 0], { ...opt, start: [0, 0, 0] }).error,
    /占用/,
  )
  assert.match(
    planBuild(new Map(), held('stone'), [256, 0, 0], { ...opt, start: [0, 0, 0] }).error,
    /256/,
  )
})
test('one continuous stroke replays as a single undoable command with all neighbor changes', () => {
  let draft = { base, past: [], future: [] },
    scene = base
  for (let x = 0; x < 7; x++) {
    const step = planBuild(index(scene.parts), held('redstone_wire'), [x, 0, 1], opt).edit
    const next = x ? extendStroke(draft, step) : history(draft, step)
    scene = applyDraft(scene, draft, next)
    draft = next
    assert.deepEqual(scene, edited(base, draft.past))
  }
  assert.equal(draft.past.length, 1)
  const empty = history(draft, 'undo')
  assert.deepEqual(applyDraft(scene, draft, empty), base)
  assert.deepEqual(applyDraft(base, empty, history(empty, 'redo')), scene)
})
test('editing across a cell edge matches full geometry and retains distant vertex buffers', () => {
  const root = new Group(),
    mesh = new EditMesh(root),
    filters = { lo: [-1, 0, -1], hi: [96, 3, 32], entities: true }
  const stone = part([15, 0, 0]),
    far = part([90, 0, 0]),
    water = part([15, 0, 15], 'water')
  const cart = { ...part([16.5, 1.0625, 4.5], 'minecart'), kind: 'entity', nbt: {} }
  const parts = [stone, far, water, cart]
  const geometry = (group) => {
    const result = []
    group.traverse((m) =>
      m.userData.parts?.forEach((p, i) =>
        result.push(
          p.pos.join() +
            '|' +
            m.geometry.attributes.position.array.slice(12 * i, 12 * i + 12).join(),
        ),
      ),
    )
    return result.sort()
  }
  const update = (list) => {
    mesh.update(list, filters, undefined, new Set())
    const reference = new Group()
    assemble(reference, list, filters)
    assert.deepEqual(geometry(root), geometry(reference))
    clear(reference)
    return root.children.flatMap((g) => g.children).find((m) => m.userData.parts.includes(far))
      .geometry
  }
  const fixed = update(parts)
  assert.equal(
    update([
      ...parts,
      part([16, 0, 0]),
      part([16, 0, 16], 'water', { level: '6' }),
      part([16, 1, 4], 'rail', { shape: 'ascending_east' }),
    ]),
    fixed,
  )
  assert.equal(update(parts), fixed)
  mesh.dispose()
})
