// Exercise the logical history on a full model. Times exclude rendering.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { decode } from '../src/litematic.ts'
import { applyDraft, editBlocks, editBytes, edited, history } from '../src/editing.ts'
import { encodeRecording, decodeRecording, lensVersion } from '../src/recording.ts'
import { simulationEdge } from './fixtures.mjs'
const file = simulationEdge()
const base = decode(file.buffer, file.name)
let scene = base,
  draft = { base, past: [], future: [] }
const report = { lensVersion, parts: base.parts.length }
function apply(command) {
  const next = history(draft, command)
  scene = applyDraft(scene, draft, next)
  draft = next
  assert.equal(scene.parts.length, base.parts.length)
  assert.equal(editBlocks(scene.parts).size, base.parts.length)
}
const id = 'minecraft:glass'
editBlocks(scene.parts)
const count = 512
for (const mode of ['append', 'undo', 'redo']) {
  const start = performance.now()
  for (let i = 0; i < count; i++) {
    const index = mode === 'undo' ? count - 1 - i : i
    const pos = [index % 100, 0, Math.floor(index / 100)]
    apply(mode === 'append' ? { pos, block: { id, state: {} } } : mode)
    assert.equal(
      editBlocks(scene.parts).get(pos.join()).id,
      mode === 'undo' ? 'minecraft:stone' : id,
    )
  }
  report[mode + 'Ms'] = Math.round(performance.now() - start)
  if (mode === 'undo') assert.deepEqual(scene, base)
  else assert.deepEqual(scene, edited(base, draft.past))
}
report.cells = draft.past.length
report.before = editBytes(draft.past)
const op = {
  op: 'move',
  order: 'source',
  min: base.min,
  max: base.max,
  to: [1, 0, 0],
  turns: 1,
  mirror: 'x',
  overwrite: false,
}
apply(op)
report.combinedBytes = editBytes(draft.past) - report.before
assert.equal(draft.past.length, count + 1)
assert.ok(report.combinedBytes < 160)
const record = {
  editing: true,
  tick: 0,
  end: 0,
  speed: 20,
  origin: [0, 0, 0],
  physics: true,
  transport: true,
  daylight: false,
  refreshOnLoad: false,
  throwChoice: 'auto',
  initialChunks: {},
  actions: [],
  probes: [],
  scopeOpen: false,
  edits: draft.past,
}
const saved = await encodeRecording(file.name, file.buffer, record)
const restored = await decodeRecording(saved)
assert.deepEqual(restored.scene, scene)
assert.equal(restored.record.edits.length, count + 1)
apply('undo')
assert.equal(draft.past.length, count)
assert.deepEqual(scene, edited(base, draft.past))
apply('redo')
assert.deepEqual(scene, restored.scene)
assert.equal(editBlocks(scene.parts).get('1,19,0').state.facing, 'east')
report.steps = draft.past.length
report.savedBytes = saved.byteLength
report.verified = true
console.log(report)
writeFileSync(
  'test-output/edit-history-large-' + lensVersion + '.json',
  JSON.stringify(report, null, 2),
)
