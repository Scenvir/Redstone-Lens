// Offline, local-only round trips. Never modify the corpus or distribute its contents.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import assert from 'node:assert/strict'
import { decode } from '../src/litematic.ts'
import { editBytes, edited, history, applyDraft } from '../src/editing.ts'
import { encodeRecording, decodeRecording, lensVersion } from '../src/recording.ts'
import { exportSchematic } from '../src/schematic.ts'
import { transform, destination } from '../src/selection.ts'

const root = resolve('../lens_final_test')
const paths = readdirSync(root, { recursive: true }).filter((f) =>
  /^(?:\d+FTL-\S+|3456.*(?:普通版|装饰版))\.litematic$/.test(basename(f)),
)
assert.equal(paths.length, 6)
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
}
const results = []
function check(base, scene, op) {
  const blocks = new Map(
    scene.parts.filter((p) => p.kind === 'block').map((p) => [p.pos.join(), p]),
  )
  const entities = (parts) =>
    parts
      .filter((p) => p.kind === 'entity')
      .map((p) => {
        const { Pos, ...nbt } = p.nbt
        const origin = p.pos.map((n, i) => n - Pos[i])
        for (const [i, k] of ['TileX', 'TileY', 'TileZ'].entries())
          if (k in nbt) nbt[k] += origin[i]
        if (nbt.block_pos instanceof Int32Array)
          nbt.block_pos = nbt.block_pos.map((n, i) => n + origin[i])
        return [p.id, p.pos, p.state, p.items, nbt]
      })
  assert.equal(scene.parts.length, base.parts.length)
  assert.deepEqual(entities(scene.parts), entities(base.parts))
  const attrs = ({ x, y, z, ...rest } = {}) => rest
  for (const p of base.parts) {
    if (p.kind !== 'block') continue
    const swap = op.op === 'replace'
    const pos = swap ? p.pos : destination(op, p.pos, op.to, op)
    const next = blocks.get(pos.join())
    assert.ok(next, pos.join())
    const expected = swap ? op.block : transform(p, op)
    assert.equal(next.id, expected.id)
    assert.deepEqual({ ...next.state }, expected.state)
    if (!swap) {
      assert.deepEqual(next.items, p.items)
      assert.deepEqual(attrs(next.nbt), attrs(p.nbt))
    }
    blocks.delete(pos.join())
  }
  assert.equal(blocks.size, 0)
}
for (const path of paths) {
  const name = basename(path),
    source = readFileSync(resolve(root, path)),
    base = decode(source, name)
  const { parts, min, max } = base
  const seen = new Set(),
    duplicates = new Set()
  let blocks = 0,
    stacks = 0
  for (const p of parts)
    if (p.kind === 'block') {
      blocks++
      stacks += p.items.length
      if (seen.has(p.pos.join())) duplicates.add(p.pos.join())
      seen.add(p.pos.join())
    }
  const row = {
    name,
    count: parts.length,
    blocks,
    entities: parts.length - blocks,
    stacks,
    overlap: blocks - seen.size,
  }
  const rotate = { op: 'move', min, max, to: min, turns: 1, mirror: 'none', overwrite: false }
  const shift = { ...rotate, turns: 0, to: [min[0] + 1, min[1], min[2]] }
  const replace = {
    op: 'replace',
    min,
    max,
    filter: '',
    block: { id: 'minecraft:stone', state: {} },
  }
  for (const [mode, op] of Object.entries({ rotate, shift, replace })) {
    if (row.overlap) {
      assert.throws(() => edited(base, [op]), /重叠/)
      row[mode] = 'blocked-overlap'
      continue
    }
    const draft = { base, past: [], future: [] }
    const next = history(draft, op)
    const start = performance.now()
    const result = applyDraft(base, draft, next)
    const info = (row[mode] = {
      bytes: editBytes(next.past),
      applyMs: Math.round(performance.now() - start),
    })
    assert.ok(info.bytes < 256)
    check(base, result, op)
    const dt = history(next, 'undo')
    assert.equal(applyDraft(result, next, dt), base)
    const bytes = await encodeRecording(name, source, { ...record, edits: next.past })
    const restored = await decodeRecording(bytes)
    assert.deepEqual(restored.record.edits, [op])
    check(base, restored.scene, op)
    info.lensBytes = bytes.length
    const output = exportSchematic(next, source)
    check(base, decode(output, name), op)
    info.exportBytes = output.length
    assert.ok(Buffer.from(exportSchematic(dt, source)).equals(source))
    if (mode === 'rotate' && name.startsWith('960FTL'))
      writeFileSync('test-output/960FTL-blocks-only-' + lensVersion + '.lens', bytes)
  }
  if (row.overlap) {
    const unique = parts.find((p) => p.kind === 'block' && !duplicates.has(p.pos.join()))
    const op = { ...replace, min: unique.pos, max: unique.pos }
    const changed = decode(exportSchematic({ base, past: [op], future: [] }, source), name)
    assert.equal(changed.parts.length, parts.length)
    assert.deepEqual(
      changed.parts.filter((p) => duplicates.has(p.pos.join())),
      parts.filter((p) => duplicates.has(p.pos.join())),
    )
    assert.equal(
      changed.parts.find((p) => p.kind === 'block' && p.pos.join() === unique.pos.join()).id,
      'minecraft:stone',
    )
    row.local = true
  }
  assert.ok(source.equals(readFileSync(resolve(root, path))))
  results.push(row)
  console.log('PASS', name, row.overlap || row.rotate.bytes)
  writeFileSync(
    'test-output/area-machines-' + lensVersion + '.json',
    JSON.stringify({ lensVersion, results }, null, 2),
  )
}
