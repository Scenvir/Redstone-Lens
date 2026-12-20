import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright-core'

// Build an original 32 × 48 × 32 hopper array, over the face limit but well under
// the file and block limits. No third-party schematic or Minecraft assets needed.
function hopperArray() {
  const bytes = []
  const int = (n) => bytes.push(n >>> 24, n >>> 16, n >>> 8, n)
  const str = (s) => bytes.push(0, s.length, ...Buffer.from(s))
  function tag(type, name) {
    bytes.push(type)
    str(name)
  }
  function vec(name, x, y, z) {
    tag(10, name)
    for (const [key, value] of Object.entries({ x, y, z })) {
      tag(3, key)
      int(value)
    }
    bytes.push(0)
  }
  tag(10, '')
  tag(10, 'Regions')
  tag(10, 'array')
  vec('Position', 0, 0, 0)
  vec('Size', 32, 48, 32)
  tag(9, 'BlockStatePalette')
  bytes.push(10)
  int(2)
  for (const id of ['air', 'hopper']) {
    tag(8, 'Name')
    str('minecraft:' + id)
    bytes.push(0)
  }
  tag(12, 'BlockStates')
  int(1536)
  bytes.push(...Buffer.alloc(12288, 0x55), 0, 0, 0)
  return gzipSync(Buffer.from(bytes))
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('external request')
  })
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  const idle = () => page.locator('.overlay').waitFor({ state: 'hidden' })
  await idle()
  const painted = () =>
    page.locator('canvas').evaluate((source) => {
      const c = document.createElement('canvas')
      const ctx = c.getContext('2d')
      ctx.drawImage(source, 0, 0, c.width, c.height)
      return ctx.getImageData(0, 0, c.width, c.height).data.some((value) => value)
    })
  assert(await painted())
  const input = page.locator('input[type=file]').first()
  const load = async (buffer) => {
    await input.setInputFiles({
      name: 'array.litematic',
      mimeType: 'application/octet-stream',
      buffer,
    })
    await idle()
    await page.locator('[role=alert]').waitFor()
    const message = await page.locator('[role=alert]').innerText()
    await page.locator('[role=alert] button').click()
    return message
  }
  assert.match(await load(Buffer.from([10, 0, 0, 3])), /NBT/)
  assert(await painted(), 'a rejected input must leave the active scene intact')
  assert.match(await load(hopperArray()), /几何过多/)
  assert.equal(await painted(), false, 'a failed render must not show a stale model')
  const upper = page.getByLabel('上限数值', { exact: true })
  await upper.fill('0')
  await upper.press('Enter')
  assert(await painted(), 'the first layer should render after reducing the range')
  assert.equal(await page.locator('[role=alert]').count(), 0)
  assert.deepEqual(errors, [])
  console.log('PASS: invalid input, face limit, stale frame cleanup and recovery')
} finally {
  await browser.close()
}
