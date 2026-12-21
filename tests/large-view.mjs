import { resetSession } from './reset.mjs'
import { chromium } from 'playwright-core'
import { readdirSync, readFileSync } from 'node:fs'
import { simulationEdge } from './fixtures.mjs'
import { decodeRecording } from '../src/recording.ts'
import { resolve, basename } from 'node:path'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2] ?? '../lens_final_test')
const all = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.litematic'))
const large = all
  .filter((f) => /^(320|360|840|960)FTL-/.test(basename(f)) && !/ X\d+-/.test(f))
  .sort()
const small = all.find((f) => basename(f).includes('小型珍珠炮'))
assert.equal(large.length, 4)
assert.ok(small)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const errors = []
  for (const jar of [undefined, ...process.argv.slice(3)]) {
    const p = await browser.newPage({ viewport: { width: 1080, height: 720 } })
    p.setDefaultTimeout(90000)
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url())
    })
    const button = (name) => p.getByRole('button', { name, exact: true }).first()
    const idle = async () => {
      await p.locator('.overlay').waitFor({ state: 'hidden' })
      await p.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      )
      assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
    }
    const open = async (file, index = 0) => {
      await p
        .locator('input[type=file]')
        .nth(index)
        .setInputFiles(index ? file : resolve(root, file))
      await idle()
      if (index) return
      assert.equal(await p.locator('.filename').getAttribute('title'), basename(file))
    }
    const painted = async () =>
      assert.ok(
        await p.locator('#stage canvas').evaluate((c) => {
          const gl = c.getContext('webgl2')
          const pixels = new Uint8Array(c.width * c.height * 4)
          gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
          return !gl.isContextLost() && pixels.some((v, i) => i % 4 === 3 && v > 0)
        }),
      )
    await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
    await idle()
    if (jar) await open(jar, 1)
    for (const file of large) {
      await open(file)
      await painted()
      assert.ok(await button('编辑').isEnabled())
      assert.match(await p.locator('.viewOnly').innerText(), /20 万/)
      await button('模拟').click()
      assert.ok(await button('模拟当前投影').isEnabled())
      await p.keyboard.press('f')
      await p.locator('.reticle').waitFor()
      await idle()
      await painted()
      await p.keyboard.press('f')
      await p.locator('.reticle').waitFor({ state: 'hidden' })
      console.log(
        jar ? 'textured' : 'basic',
        basename(file),
        await p.locator('.stats strong').first().innerText(),
      )
    }
    await button('单层').click()
    assert.ok(await button('编辑').isEnabled())
    assert.ok(await button('模拟当前投影').isEnabled())
    await open(small)
    assert.ok(await button('编辑').isEnabled())
    await button('模拟').click()
    assert.ok(await button('模拟当前投影').isEnabled())
    assert.equal(await p.locator('.viewOnly').count(), 0)
    await painted()
    if (!jar) {
      const edge = simulationEdge()
      const tick = (n) =>
        p.waitForFunction(
          (t) =>
            document.querySelector('[data-clock]')?.textContent === t + ' gt' &&
            document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
          n,
        )
      const load = async (item) => {
        await p.locator('input[type=file]').first().setInputFiles(item)
        await idle()
      }
      await load(edge)
      assert.ok(await button('编辑').isEnabled())
      await button('模拟').click()
      await button('模拟当前投影').click()
      await tick(0)
      assert.match(await p.locator('[data-capacity]').textContent(), /200000 \/ 200000.*部件已满/)
      assert.equal(await p.locator('[data-simulation-error]').count(), 0)
      await p.locator('.inputRow .switchInput').click()
      await button('+2 gt').click()
      await tick(2)
      await button('导出').click()
      const event = p.waitForEvent('download')
      await button('保存模拟记录').click()
      const buffer = readFileSync(await (await event).path())
      const { source, record, scene } = await decodeRecording(buffer)
      assert.deepEqual(Buffer.from(source), edge.buffer)
      assert.equal(scene.parts.length, 200000)
      assert.deepEqual(
        record.actions.map((a) => [a.type, a.index]),
        [['input', 199999]],
      )
      await p.reload()
      await idle()
      await load({ name: 'edge.lens', buffer, mimeType: 'application/octet-stream' })
      await tick(2)
      await button('+1 gt').click()
      await tick(3)
      await resetSession(p)
      await tick(0)
      await button('退出模拟').click()
      await idle()
      assert.ok(await button('编辑').isEnabled())
      await painted()
      console.log('PASS 200000 parts, last button, save, restore, step and reset')
    }
    await p.close()
  }
  assert.deepEqual(errors, [])
  console.log('PASS full-size view, flight, slice, size guards and smaller model recovery')
} finally {
  await browser.close()
}
