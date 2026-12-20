// Optional local corpus test. Prints counts, never paths or schematic contents.
import { chromium } from 'playwright-core'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readdirSync, readFileSync } from 'node:fs'
import { decode } from '../src/litematic.ts'
import assert from 'node:assert/strict'

const [folder, jar] = process.argv.slice(2)
if (!folder) throw Error('Pass a directory containing test schematics')
const files = readdirSync(folder, { recursive: true }).filter((f) => /\.litematic$/i.test(f))
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1120, height: 720 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('Network request')
  })
  page.setDefaultTimeout(18000)
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  const input = async (i, path) => {
    await page.locator('input[type=file]').nth(i).setInputFiles(path)
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    const msgs = await page.locator('[role=alert]').allTextContents()
    assert.equal(msgs.join(''), '')
  }
  if (jar) await input(1, jar)
  let passed = 0,
    withItems = 0,
    withEntities = 0
  for (const f of files) {
    const path = join(folder, f)
    const s = decode(readFileSync(path), 'fixture')
    await input(0, path)
    assert.ok(
      await page.locator('#stage canvas').evaluate(async (c) => {
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        )
        const gl = c.getContext('webgl2')
        const pixels = new Uint8Array(c.width * c.height * 4)
        gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        return !gl.isContextLost() && !gl.getError() && pixels.some((n, i) => i % 4 === 3 && n > 0)
      }),
      'Expected a nonempty WebGL frame',
    )
    const stats = await page.locator('.stats strong').allTextContents()
    const entities = s.parts.filter((p) => p.kind === 'entity').length
    assert.equal(+stats[0], s.parts.length - entities + s.lights)
    assert.equal(+stats[2], entities)
    if (entities) withEntities++
    if (s.parts.some((p) => p.items.length)) withItems++
    assert.deepEqual(errors, [])
    ++passed
    if (passed % 20 === 0) console.log('OK', passed)
  }
  console.log({ passed, withItems, withEntities })
} finally {
  await browser.close()
}
