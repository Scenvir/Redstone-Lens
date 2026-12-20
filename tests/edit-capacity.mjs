// Measure the shipped page directly with the same fixtures and timings as RC4.
import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { simulationEdge } from './fixtures.mjs'
import { decode } from '../src/litematic.ts'
import { decodeRecording, lensVersion } from '../src/recording.ts'
import { validateEdits } from '../src/editing.ts'
const root = resolve('../lens_final_test')
const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.litematic'))
const select = (re) =>
  resolve(
    root,
    files.find((f) => re.test(basename(f))),
  )
const fixtures = [
  select(/^MIS003/),
  select(/^3456.*普通版/),
  select(/^3456.*装饰版/),
  ...files
    .filter((f) => /^\d+FTL-\S+\.litematic$/.test(basename(f)))
    .sort()
    .map((f) => resolve(root, f)),
  null,
]
assert.equal(fixtures.length, 8)
const sha = (b) => createHash('sha256').update(b).digest('hex')
const base = readFileSync('dist/Redstone-Lens.html', 'utf8')
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
})
const report = {
  lensVersion,
  baseSHA: sha(base),
  browser: browser.version(),
  guardOnly: false,
  results: [],
}
const output =
  'test-output/edit-capacity-' + lensVersion + (process.env.SAMPLE ? '-sample' : '') + '.json'
const write = () => writeFileSync(output, JSON.stringify(report, null, 2))
const ms = () => Math.round(performance.now())
const info = (path) => {
  const file = path ? { name: basename(path), buffer: readFileSync(path) } : simulationEdge()
  const raw = decode(file.buffer, file.name)
  const positions = new Set(),
    unique = new Set()
  const pts = raw.parts.filter((p) => p.kind === 'block')
  for (const p of pts) {
    const k = p.pos.join()
    if (positions.has(k)) unique.delete(k)
    else unique.add(k)
    positions.add(k)
  }
  const eligible = pts.filter((p) => !p.nbt && unique.has(p.pos.join()))
  const targets = [0.27, 0.51, 0.74].map((t) => eligible[Math.floor(eligible.length * t)].pos)
  return {
    file: { ...file, mimeType: 'application/octet-stream' },
    count: raw.parts.length,
    targets,
    min: raw.min,
    max: raw.max,
  }
}
async function measure(path) {
  const { file, count, targets, min, max } = info(path)
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
  })
  const d = await page.context().newCDPSession(page)
  const errors = []
  const url = new URL('../dist/Redstone-Lens.html', import.meta.url).href
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(45000)
  const row = { name: file.name, count, targets, steps: [], errors }
  report.results.push(row)
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const frames = () =>
    page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    )
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    await frames()
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
    assert.deepEqual(errors, [])
  }
  const open = async (f, i = 0) => {
    await page.locator('input[type=file]').nth(i).setInputFiles(f)
    await idle()
  }
  const usage = async () => {
    await d.send('HeapProfiler.collectGarbage')
    const { usedSize, backingStorageSize } = await d.send('Runtime.getHeapUsage')
    return {
      heapMiB: Math.round(usedSize / 1048576),
      backingMiB: Math.round(backingStorageSize / 1048576),
    }
  }
  const status = page.locator('.editor [role=status]')
  const timing = async (name, pattern) => {
    const elapsed = await button(name).evaluate(
      (b) =>
        new Promise((resolve) => {
          if (b.disabled) throw Error('disabled ' + b.outerHTML)
          const start = performance.now()
          b.click()
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(Math.round(performance.now() - start))),
          )
        }),
    )
    if (pattern) assert.match(await status.textContent(), pattern)
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
    return elapsed
  }
  const coord = async (prefix, point) => {
    for (let i = 0; i < 3; i++)
      await page.getByLabel(prefix + ' ' + 'XYZ'[i], { exact: true }).fill(String(point[i]))
  }
  const dl = async (name) => {
    const event = page.waitForEvent('download')
    const start = ms()
    await button(name).click()
    const file = await event
    const buffer = readFileSync(await file.path())
    await idle()
    return {
      file: { name: file.suggestedFilename(), mimeType: 'application/octet-stream', buffer },
      ms: ms() - start,
    }
  }
  try {
    await page.goto(url)
    await idle()
    if (process.argv[2]) await open(process.argv[2], 1)
    const t = ms()
    await open(file)
    row.loadMs = ms() - t
    row.renderer = await page.locator('#stage canvas').evaluate((c) => {
      const gl = c.getContext('webgl2')
      return gl.getParameter(
        gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
      )
    })
    row.preview = await usage()
    row.enterMs = await timing('编辑')
    await page.locator('.editor').waitFor()
    row.editor = await usage()
    if (!path) {
      await coord('编辑坐标', [max[0] + 1, 0, 0])
      await timing('坐标放置', /超出 1 个/)
      assert.equal(await page.locator('[data-unsaved]').count(), 0)
      row.deniedExtra = true
    }
    for (const pt of targets) {
      await coord('编辑坐标', pt)
      const remove = await timing('坐标移除', /已移除/)
      const undo = await timing('撤销', /已撤销/)
      const redo = await timing('重做', /已重做/)
      // Place into the vacated cell even when the source started at 200,000.
      // Undo the placement to keep all three deletions in the history below.
      const place = await timing('坐标放置', /已放置/)
      await timing('撤销', /已撤销/)
      row.steps.push({ remove, undo, redo, place })
    }
    for (let i = 0; i < 3; i++) await timing('撤销', /已撤销/)
    assert.equal(await page.locator('[data-unsaved]').count(), 0)
    if (!path) {
      await button('选区编辑').click()
      await coord('角点 A', min)
      await coord('角点 B', [15, 15, 15])
      row.batch4096Ms = await timing('替换 4096 格', /已替换 4096/)
      await timing('撤销', /已撤销/)
      await coord('角点 B', max)
      row.batchMs = await timing('替换 200000 格', /已替换 200000/)
      row.batchBytes = Number(
        await page.locator('[data-history-bytes]').getAttribute('data-history-bytes'),
      )
      assert.ok(row.batchBytes > 0 && row.batchBytes < 256)
      await timing('撤销', /已撤销/)
      await button('复制选区').click()
      await coord('落点', [1, 0, 0])
      await page.getByLabel('允许覆盖目标已有方块').check()
      await timing('粘贴副本', /超出 2000 个/)
      assert.equal(await page.locator('[data-unsaved]').count(), 0)
      assert.ok(await button('撤销').isDisabled())
      row.deniedOverflowCopy = true
      await page.getByLabel('允许覆盖目标已有方块').uncheck()
      row.moveMs = await timing('移动选区到落点', /已移动 200000/)
      row.moveBytes = Number(
        await page.locator('[data-history-bytes]').getAttribute('data-history-bytes'),
      )
      assert.ok(row.moveBytes > 0 && row.moveBytes < 256)
      const moved = await dl('保存编辑副本 .lens')
      const restored = await decodeRecording(moved.file.buffer)
      assert.equal(restored.record.edits.length, 1)
      assert.equal(restored.record.edits[0].op, 'move')
      assert.equal(restored.scene.parts.length, count)
      assert.ok(restored.scene.parts.every((p) => p.pos[0] >= 1))
      assert.equal(restored.scene.max[0], max[0] + 1)
      await timing('撤销', /已撤销/)
      await timing('重做', /已重做/)
      await timing('撤销', /已撤销/)
      await button('退出选区').click()
    }
    await coord('编辑坐标', targets[0])
    await timing('坐标移除', /已移除/)
    const saved = await dl('保存编辑副本 .lens')
    row.saveMs = saved.ms
    const out = await dl('导出投影 .litematic')
    row.exportMs = out.ms
    const projected = decode(out.file.buffer, out.file.name)
    assert.equal(projected.parts.length, count - 1)
    assert.ok(
      !projected.parts.some((p) => p.kind === 'block' && p.pos.join() === targets[0].join()),
    )
    const start = ms()
    await open(saved.file)
    row.reopenMs = ms() - start
    await timing('撤销', /已撤销/)
    assert.ok((await dl('导出投影 .litematic')).file.buffer.equals(file.buffer))
    row.restored = true
    row.after = await usage()
    if (file.name.startsWith('960FTL')) {
      await button('选区编辑').click()
      await coord('角点 A', min)
      await coord('角点 B', max)
      await page.getByLabel('选区旋转').selectOption('1')
      row.rotateMs = await timing('原位变换', /已原位变换 169297 个方块、4 个实体 · 1 步/)
      const turned = await dl('保存编辑副本 .lens')
      const { record, scene } = await decodeRecording(turned.file.buffer)
      assert.deepEqual(record.edits, [
        {
          op: 'move',
          order: 'source',
          min,
          max,
          to: min,
          turns: 1,
          mirror: 'none',
          overwrite: false,
          entities: true,
        },
      ])
      assert.equal(scene.parts.length, count)
      row.rotateBytes = Buffer.byteLength(JSON.stringify(record.edits))
      assert.equal(
        await page.locator('[data-history-bytes]').getAttribute('data-history-bytes'),
        String(row.rotateBytes),
      )
      assert.ok(row.rotateBytes < 160)
      row.rotateLensBytes = turned.file.buffer.length
      const reopen = ms()
      await open(turned.file)
      row.rotateReopenMs = ms() - reopen
      row.rotateUndoMs = await timing('撤销', /已撤销/)
      assert.ok(await button('撤销').isDisabled())
      assert.ok((await dl('导出投影 .litematic')).file.buffer.equals(file.buffer))
      row.rotateRedoMs = await timing('重做', /已重做/)
      assert.ok(await button('重做').isDisabled())
      assert.ok((await dl('保存编辑副本 .lens')).file.buffer.equals(turned.file.buffer))
      row.rotateRestored = true
    }
    assert.deepEqual(errors, [])
    console.log(
      'PASS',
      row.name,
      row.count,
      row.enterMs,
      JSON.stringify(row.steps),
      row.editor.heapMiB,
    )
  } finally {
    write()
    await page.context().close()
  }
}
try {
  const edit = { pos: [0, 0, 0], block: { id: 'minecraft:stone', state: {} } }
  assert.throws(() => validateEdits([{ batch: Array(160001).fill(edit) }]), /批量编辑记录无效/)
  for (const path of fixtures)
    if (!process.env.SAMPLE || new RegExp(process.env.SAMPLE).test(path ? basename(path) : 'edge'))
      await measure(path)
  assert.equal(sha(readFileSync('dist/Redstone-Lens.html')), report.baseSHA)
} finally {
  await browser.close()
}
