import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { fixture } from './fixtures.mjs'

const [jar, baseline] = process.argv.slice(2)
const files = [...(baseline ? [baseline] : []), 'dist/Redstone-Lens.html']
const world = fixture({
  name: 'chest-grid',
  max: [31, 0, 31],
  parts: Array.from({ length: 1024 }, (_, i) => ({
    kind: 'block',
    id: 'minecraft:chest',
    pos: [i % 32, 0, Math.floor(i / 32)],
    state: { facing: 'south', type: 'single', waterlogged: 'false' },
    nbt: { Items: [] },
  })),
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  for (const file of files) {
    const page = await browser.newPage({ viewport: { width: 1152, height: 720 } })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype,
        draw = gl.drawElements
      window.stats = [0, 0]
      gl.drawElements = function (...args) {
        if (args[0] === this.TRIANGLES) {
          window.stats[0]++
          window.stats[1] += args[1] / 3
        }
        return draw.apply(this, args)
      }
    })
    await page.goto(pathToFileURL(resolve(file)).href)
    const idle = async () => {
      await page.locator('.overlay').waitFor({ state: 'hidden' })
      assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
    }
    await idle()
    await page.locator('input[type=file]').first().setInputFiles(world)
    await idle()
    if (jar) {
      await page.locator('input[type=file]').nth(1).setInputFiles(jar)
      await idle()
    }
    const canvas = page.locator('#stage canvas')
    await canvas.hover()
    await page.mouse.down()
    const info = await canvas.evaluate((el) => {
      const gl = el.getContext('webgl2'),
        pixel = new Uint8Array(4),
        rect = el.getBoundingClientRect(),
        times = []
      const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      sync()
      for (let i = 0; i < 42; i++) {
        window.stats = [0, 0]
        const start = performance.now()
        el.dispatchEvent(
          new PointerEvent('pointermove', {
            buttons: 1,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            clientX: rect.left + rect.width / 2 + (i + 1) * 2,
            clientY: rect.top + rect.height / 2,
            bubbles: true,
          }),
        )
        sync()
        if (i >= 6) times.push(performance.now() - start)
      }
      times.sort((a, b) => a - b)
      return {
        size: [el.width, el.height],
        calls: window.stats[0],
        triangles: window.stats[1],
        samples: times.length,
        median: times[18],
        p95: times[34],
      }
    })
    await page.mouse.up()
    console.log(file, info)
    assert.ok(info.calls > 0)
    assert.deepEqual(errors, [])
    if (file === files.at(-1) && jar) assert.equal(info.triangles, 1024 * 15 * 2)
    await page.close()
  }
} finally {
  await browser.close()
}
