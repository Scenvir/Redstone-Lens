// Test the editor's *existing* batch planner and record writer. Work on a
// decoded source without committing it, even when the source is read-only.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { decode } from '../src/litematic.ts'
import { validateEdits } from '../src/editing.ts'
import { paste, replace, select } from '../src/selection.ts'
import { lensVersion, encodeRecording } from '../src/recording.ts'
import assert from 'node:assert/strict'
const dir = resolve('../lens_final_test')
const names = readdirSync(dir, { recursive: true }).filter((f) =>
  /^(?:\d+FTL-\S+|3456.*(?:普通版|装饰版))\.litematic$/.test(basename(f)),
)
assert.equal(names.length, 6)
const results = []
for (const path of names) {
  const name = basename(path)
  const bytes = readFileSync(resolve(dir, path))
  const { parts, min, max } = decode(bytes, name)
  const selection = select(parts, { min, max })
  const cells = new Map(selection.parts.map((p) => [p.pos.join(), p]))
  const original = Buffer.from(bytes)
  const overlap = selection.parts.length - cells.size
  const row = { name, count: parts.length, blocks: selection.parts.length, overlap }
  for (const op of ['replace', 'rotate']) {
    if (overlap && op === 'rotate') {
      assert.throws(
        () =>
          paste(
            { ...selection, history: [] },
            [],
            min,
            { turns: 1, mirror: 'none' },
            cells,
            true,
            false,
          ),
        /重叠方块/,
      )
      row.rotate = { reason: '源区域有重叠方块' }
      continue
    }
    const edit =
      op === 'replace'
        ? replace(selection, '', { id: 'minecraft:stone', state: {} })
        : paste(
            { ...selection, history: [] },
            [],
            min,
            { turns: 1, mirror: 'none' },
            cells,
            true,
            false,
          )
    const record = {
      editing: true,
      edits: [edit],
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
    const manifestBytes = Buffer.byteLength(
      JSON.stringify({ version: lensVersion, name, example: false, record }),
    )
    const info = (row[op] = { cells: edit.batch.length, manifestBytes })
    try {
      validateEdits([edit])
      await encodeRecording(name, bytes, record)
      info.recordFits = true
      if (overlap) info.reason = '重叠位置无法直接编辑'
    } catch (e) {
      assert.match(e.message, /批量编辑记录无效|超过 16 MiB/)
      info.recordFits = false
      info.reason = e.message
    }
  }
  assert.ok(original.equals(bytes))
  results.push(row)
  console.log(
    row.count,
    row.blocks,
    ...[row.replace, row.rotate].map((t) =>
      t.cells
        ? [t.cells, (t.manifestBytes / 1048576).toFixed(2), t.reason ?? t.recordFits]
        : t.reason,
    ),
  )
}
writeFileSync(
  'test-output/edit-batches-' + lensVersion + '.json',
  JSON.stringify({ lensVersion, results }, null, 2),
)
