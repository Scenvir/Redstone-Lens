// Run after final-machines.mjs. Use the shipped offline page and its Worker.
// Check direct UI startup and steps, then restore an independently built 200 gt record.
import { resetSession } from './reset.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright-core'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { decode } from '../src/litematic.ts'
import { simulationParts } from '../src/circuit.ts'
import { encodeRecording, lensVersion } from '../src/recording.ts'
import { furnaceFiles, variant } from './furnace-fixtures.mjs'

const root = resolve(process.argv[2] ?? '../lens_final_test')
const furnaceRun = process.argv.includes('--furnaces')
// Freshly generated replays can be verified in place without copying large
// private schematics into the user's curated demo directory.
const replayDir = process.argv.includes('--local-replays')
  ? resolve('test-output')
  : resolve(root, '模拟回放')
const files = readdirSync(root, { recursive: true })
  .filter((n) => n.endsWith('.litematic'))
  .sort()
const ref = JSON.parse(readFileSync('test-output/final-machines.json'))
assert.equal(ref.lensVersion, lensVersion)
assert.equal(ref.results.length, files.length)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: process.env.LENS_GPU ? [] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
const checks = []
const replays = []
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 820 } })
  p.setDefaultTimeout(furnaceRun ? 240000 : 90000)
  const errors = []
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  p.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const clock = async (n) => {
    await p.waitForFunction(
      (n) =>
        document.querySelector('[data-clock]')?.textContent === n + ' gt' &&
        document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
      n,
    )
    assert.deepEqual(await p.locator('.transport .simWarning').allTextContents(), [])
  }
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
    assert.deepEqual(errors, [])
  }
  const open = async (file, i = 0) => {
    await p.locator('input[type=file]').nth(i).setInputFiles(file)
    await idle()
  }
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  const sha256 = createHash('sha256').update(readFileSync('dist/Redstone-Lens.html')).digest('hex')
  const renderer = await p.locator('#stage canvas').evaluate((canvas) => {
    const gl = canvas.getContext('webgl2')
    return gl.getParameter(
      gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
    )
  })
  if (process.argv[3]) await open(process.argv[3], 1)
  for (const file of furnaceRun ? furnaceFiles(root) : files) {
    const name = basename(file),
      path = resolve(root, file)
    const fixture = ref.results.find((r) => r.name === name)
    assert.ok(fixture && !fixture.error)
    await open(path)
    assert.equal(await p.locator('.filename').getAttribute('title'), name)
    await click('模拟')
    assert.equal(await button('编辑').isDisabled(), fixture.editingLocked)
    assert.ok(await button('模拟当前投影').isEnabled())
    const beforeStart = performance.now()
    await click('模拟当前投影')
    await idle()
    await clock(0)
    const startMs = Math.round(performance.now() - beforeStart)
    if (fixture.merged)
      await p.getByText(new RegExp('合并 ' + fixture.merged + ' 个跨区域')).waitFor()
    const target = fixture.runs.find((r) => r.pos && !r.feed) ?? fixture.runs[0]
    const actions = []
    const raw = readFileSync(path)
    if (target.pos) {
      const parts = simulationParts(decode(raw, name)).filter((b) => b.kind === 'block')
      const index = parts.findIndex((c) => c.pos.join() === target.pos.join())
      assert.ok(index >= 0)
      const input = { type: 'input', index, control: 'toggle', value: 0, tick: 0 }
      actions.push(input)
      if (target.release) actions.push({ ...input, tick: target.release })
      await p.getByPlaceholder('搜索拉杆、按钮或坐标').fill(target.pos.join(', '))
      const row = p
        .locator('.inputRow')
        .filter({ has: p.getByText(target.pos.join(', '), { exact: true }) })
      await row.locator('.switchInput').click()
    }
    const beforeStep = performance.now()
    await click('+2 gt')
    await clock(2)
    const stepMs = Math.round(performance.now() - beforeStep)
    await click('退出模拟')
    await idle()
    const record = {
      tick: 200,
      end: 200,
      speed: 20,
      origin: [0, 0, 0],
      physics: true,
      transport: true,
      daylight: false,
      refreshOnLoad: false,
      throwChoice: 'auto',
      initialChunks: {},
      actions,
      probes: [],
      scopeOpen: false,
    }
    const beforeReplay = performance.now()
    await open({
      name: 'check.lens',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(await encodeRecording(name, raw, record)),
    })
    await clock(200)
    const replayMs = Math.round(performance.now() - beforeReplay)
    const flow = (await p.locator('[data-flow] strong').allTextContents()).map(Number)
    assert.deepEqual(
      flow,
      target.moved === undefined ? [] : [target.moved, target.ejected, target.collected],
    )
    assert.equal(
      Number((await p.locator('.transport .timeRow span').first().innerText()).split('待执行 ')[1]),
      target.pending,
    )
    const reviews = await p
      .locator('[data-review]')
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.review))
    assert.deepEqual(
      reviews,
      target.reviews.map((r) => r.kind),
    )
    assert.ok(
      await p.locator('#stage canvas').evaluate((c) => !c.getContext('webgl2').isContextLost()),
    )
    await resetSession(p)
    await clock(0)
    await click('退出模拟')
    await idle()
    console.log(name, 'PASS step + replay 200 gt', flow)
    checks.push({
      name,
      editingLocked: fixture.editingLocked,
      step: 2,
      reviews,
      replay: 200,
      control: target.pos,
      flow,
      reset: true,
      startMs,
      stepMs,
      replayMs,
    })
    if (furnaceRun) {
      const modes =
        variant(name) === 'Carpet'
          ? ['Full', 'Hopper', 'BoxOn']
          : variant(name) === 'Coal'
            ? ['Full', 'Button']
            : ['Full']
      for (const mode of modes) {
        const stem = 'Furn' + name.slice(0, 4) + variant(name) + mode + '-' + lensVersion
        const run = JSON.parse(readFileSync('test-output/' + stem + '.json'))
        assert.equal(run.name, name)
        await open(resolve(replayDir, stem + '.lens'))
        await clock(run.ticks)
        const flow = (await p.locator('[data-flow] strong').allTextContents()).map(Number)
        assert.deepEqual(flow, [
          run.finalFlow.moved,
          run.finalFlow.ejected,
          run.finalFlow.collected,
        ])
        replays.push({ name, stem, gt: run.ticks, flow })
        console.log('PASS', stem, run.ticks, flow)
        await click('退出模拟')
        await idle()
      }
    }
  }
  assert.deepEqual(errors, [])
  writeFileSync(
    furnaceRun
      ? 'test-output/final-furnace-browser-' + lensVersion + '.json'
      : 'test-output/final-browser.json',
    JSON.stringify(
      {
        lensVersion,
        sha256,
        renderer,
        jar: process.argv[3] ? basename(process.argv[3]) : undefined,
        checks,
        ...(furnaceRun ? { replays } : {}),
      },
      null,
      2,
    ),
  )
  console.log(
    'PASS',
    checks.length,
    'schematics including',
    checks.filter((r) => r.editingLocked).length,
    'with editing disabled',
  )
} finally {
  await browser.close()
}
