// Compare the same small scene after each round of large scene changes.
// The counters hold only weak references. JS heap excludes GPU and Worker memory.
import { chromium } from 'playwright-core'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { resolve, basename } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { lensVersion } from '../src/recording.ts'
import { decode } from '../src/litematic.ts'

const root = resolve('../lens_final_test')
const paths = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.litematic'))
const named = (re) =>
  resolve(
    root,
    paths.find((f) => re.test(basename(f))),
  )
const scenes = [
  named(/^3456.*普通版/),
  named(/^MIS010/),
  resolve('../Lens-Tests/Trio/clock.litematic'),
]
const exerciseEdits = process.env.LENS_EDIT === '1'
const regionScene = process.env.LENS_REGIONS === '1' ? named(/^320FTL-BED\.litematic$/) : undefined
const objects = ['Buffer', 'Texture', 'VertexArray', 'Program', 'Framebuffer', 'Renderbuffer']
const targets = new Map()
if (exerciseEdits)
  for (const path of scenes) {
    const { parts } = decode(readFileSync(path), basename(path))
    const p = parts.find((p) => p.kind === 'block' && !p.nbt)
    assert.ok(p)
    targets.set(path, p.pos)
  }
const rounds = Number(process.argv[3] || 3)
assert.ok(Number.isInteger(rounds) && rounds >= 3)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: process.env.SOFTWARE
    ? ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
    : ['--enable-webgl', '--enable-unsafe-swiftshader'],
})
const html = 'dist/Redstone-Lens.html'
const out =
  'test-output/stability-' +
  lensVersion +
  (exerciseEdits ? '-editing' : '') +
  (regionScene ? '-regions' : '') +
  (process.env.SOFTWARE ? '-software' : '') +
  '.json'
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const cdp = await p.context().newCDPSession(p)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  p.on('crash', () => errors.push('page crashed'))
  p.setDefaultTimeout(120000)
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await p.addInitScript(
    ({ objects }) => {
      const state = (window.lensCounts = { lost: 0 })
      document.addEventListener('webglcontextlost', () => state.lost++, true)
      const counter = (name) => {
        const seen = new WeakSet()
        const s = (state[name] = { active: 0, created: 0, removed: 0, peak: 0 })
        return {
          add(obj) {
            if (obj && !seen.has(obj)) {
              seen.add(obj)
              s.created++
              s.active++
              s.peak = Math.max(s.active, s.peak)
            }
            return obj
          },
          remove(obj) {
            if (seen.delete(obj)) {
              s.active--
              s.removed++
            }
          },
        }
      }
      const proto = WebGL2RenderingContext.prototype
      for (const name of objects) {
        const count = counter(name)
        const create = proto['create' + name],
          remove = proto['delete' + name]
        proto['create' + name] = function (...args) {
          return count.add(create.apply(this, args))
        }
        proto['delete' + name] = function (obj) {
          count.remove(obj)
          return remove.call(this, obj)
        }
      }
      const workers = counter('Worker')
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          workers.add(this)
        }
        terminate() {
          workers.remove(this)
          super.terminate()
        }
      }
    },
    { objects },
  )
  const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
    assert.deepEqual(errors, [])
  }
  const load = async (path, i = 0) => {
    await p.locator('input[type=file]').nth(i).setInputFiles(path)
    await idle()
    if (!i) assert.equal(await p.locator('.filename').getAttribute('title'), basename(path))
  }
  const clock = async (t) =>
    p.waitForFunction(
      (t) =>
        document.querySelector('[data-clock]')?.textContent === t + ' gt' &&
        document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
      t,
    )
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  const renderer = await p.locator('#stage canvas').evaluate((c) => {
    const gl = c.getContext('webgl2')
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)
  })
  console.log(browser.version(), renderer)
  const data = {
    lensVersion,
    sha256: createHash('sha256').update(readFileSync(html)).digest('hex'),
    browser: browser.version(),
    renderer,
    scenes: scenes.map((s) => basename(s)),
    exerciseEdits,
    regionScene: regionScene ? basename(regionScene) : undefined,
    pack: process.argv[2] ? basename(process.argv[2]) : null,
    rounds: [],
    errors,
  }
  if (process.argv[2]) await load(process.argv[2], 1)
  for (let round = 1; round <= rounds; round++) {
    const runs = []
    if (regionScene) {
      const start = performance.now()
      await load(regionScene)
      await click('图层')
      const byName = (name) => p.locator('[data-region="320FTL-BED-' + name + '"]')
      const selectRegion = (name, action) =>
        byName(name).getByRole('button', { name: action, exact: true }).click()
      const resources = () => p.evaluate(() => window.lensCounts)
      const baseline = await resources()
      const times = []
      for (const name of ['A', 'B']) {
        const time = performance.now()
        await selectRegion(name, '突出显示')
        await idle()
        const slider = p.getByLabel('其他分区不透明度')
        await slider.waitFor()
        await p.waitForFunction(
          (n) => window.lensCounts.Framebuffer.active > n,
          baseline.Framebuffer.active,
        )
        times.push(Math.round(performance.now() - time))
        const first = await resources()
        for (const amount of [10, 55, 24]) await slider.fill(String(amount))
        const adjusted = await resources()
        for (const key of objects)
          assert.equal(adjusted[key].created, first[key].created, 'opacity change recreated ' + key)
        await click('俯视')
        await click('立体')
      }
      await selectRegion('B', '单独查看')
      await click('显示全部分区')
      await click('检查')
      await idle()
      const restored = await resources()
      for (const key of ['Framebuffer', 'Renderbuffer', 'Texture'])
        assert.equal(restored[key].active, baseline[key].active, 'unreleased ' + key)
      runs.push({
        scene: basename(regionScene),
        ms: Math.round(performance.now() - start),
        focusMs: times,
      })
    }
    for (const scene of scenes) {
      const start = performance.now()
      await load(scene)
      if (exerciseEdits) {
        await click('编辑')
        for (const [i, n] of targets.get(scene).entries())
          await p.getByLabel('编辑坐标 ' + 'XYZ'[i], { exact: true }).fill(String(n))
        await click('坐标移除')
        await click('坐标放置')
        await click('撤销')
        await click('重做')
        await click('撤销')
        await click('撤销')
        assert.equal(await p.locator('[data-unsaved]').count(), 0)
        await click('完成并模拟')
      } else {
        await click('模拟')
        await click('模拟当前投影')
      }
      await idle()
      await clock(0)
      await click('+2 gt')
      await clock(2)
      await click('−1 gt')
      await clock(1)
      assert.equal(await p.evaluate(() => window.lensCounts.Worker.active), 1)
      await click('退出模拟')
      await idle()
      assert.equal(await p.evaluate(() => window.lensCounts.Worker.active), 0)
      runs.push({ scene: basename(scene), ms: Math.round(performance.now() - start) })
    }
    await p.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
    await cdp.send('HeapProfiler.collectGarbage')
    const heap = await cdp.send('Runtime.getHeapUsage')
    const dom = await cdp.send('Memory.getDOMCounters')
    const counts = await p.evaluate(() => window.lensCounts)
    const canvases = await p.locator('#stage canvas').count()
    const row = { round, runs, heap, dom, counts, canvases }
    data.rounds.push(row)
    writeFileSync(out, JSON.stringify(data, null, 2))
    console.log(
      'Round',
      round,
      heap.usedSize,
      heap.backingStorageSize,
      dom.nodes,
      JSON.stringify(counts),
    )
    assert.equal(counts.lost, 0)
    assert.equal(canvases, 1)
    assert.equal(counts.Worker.active, 0)
    assert.equal(counts.Worker.created, scenes.length * 2 * round)
    assert.ok(counts.Buffer.created > 0 && counts.Texture.created > 0)
  }
  const first = data.rounds[0],
    last = data.rounds.at(-1)
  for (const key of objects) {
    // After the atlas has seen all three files there should be no net WebGL growth.
    assert.equal(last.counts[key].active, first.counts[key].active, key)
  }
  assert.ok(
    last.heap.usedSize - first.heap.usedSize < 8 * 1024 * 1024,
    'main heap growth exceeds 8 MiB',
  )
  assert.ok(
    last.heap.backingStorageSize - first.heap.backingStorageSize < 8 * 1024 * 1024,
    'backing store growth exceeds 8 MiB',
  )
  assert.ok(last.dom.nodes - first.dom.nodes < 120, 'retained DOM nodes')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
