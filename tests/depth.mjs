// Compare dust, rails and a water channel at multiple camera angles.
// Run with a local Java client JAR. No game resources enter the fixture.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fixture } from './fixtures.mjs'
import { gunzipSync, gzipSync } from 'node:zlib'

const [jar, base] = process.argv.slice(2)
if (!jar) throw Error('Pass a local client JAR')
const native = !!process.env.NATIVE_GL
const dir = 'test-output/depth-' + (base ? 'before' : 'after') + (native ? '-native' : '')
mkdirSync(dir, { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: [
    '--enable-unsafe-swiftshader',
    ...(native ? ['--enable-gpu', '--use-angle=d3d11'] : ['--use-angle=swiftshader']),
  ],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => {
    console.log(e.message)
    errors.push(e.message)
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
  }
  await page.goto(pathToFileURL(resolve(base || 'dist/Redstone-Lens.html')).href)
  await idle()
  const canvas = page.locator('#stage canvas').first()
  console.log(
    await canvas.evaluate((c) => {
      const gl = c.getContext('webgl2')
      const debug = gl.getExtension('WEBGL_debug_renderer_info')
      return {
        bits: gl.getParameter(gl.DEPTH_BITS),
        renderer: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL),
      }
    }),
  )
  const upload = async (slot, file) => {
    await page.locator('input[type=file]').nth(slot).setInputFiles(file)
    await idle()
  }
  await upload(1, jar)
  const box = await canvas.boundingBox()
  const center = [box.x + box.width / 2, box.y + box.height / 2]
  const snapshot = async (name) => {
    await idle()
    const { count, gold, blue } = await canvas.evaluate((source) => {
      const temp = document.createElement('canvas')
      temp.width = source.width
      temp.height = source.height
      const ctx = temp.getContext('2d')
      ctx.drawImage(source, 0, 0)
      const { data } = ctx.getImageData(0, 0, temp.width, temp.height)
      let count = 0,
        gold = 0,
        blue = 0
      for (let j = 0; j < data.length; j += 4) {
        const r = data[j],
          g = data[j + 1],
          b = data[j + 2]
        if (r > 175 && g > 120 && b < 100 && g < r) gold++
        if (b > 130 && b > r + 60 && g > r && g < b) blue++
        if (
          data[j + 3] > 160 &&
          data[j] > data[j + 1] * 1.5 + 18 &&
          data[j] > data[j + 2] * 1.25 + 12
        )
          count++
      }
      return { count, gold, blue }
    })
    if (name)
      await page.screenshot({
        path: dir + '/' + name + '.png',
        clip: {
          x: Math.round(center[0] - 202),
          y: Math.round(center[1] - 202),
          width: 404,
          height: 404,
        },
      })
    if (name?.startsWith('channel-')) {
      console.log(name, { gold, blue })
      if (!base) assert(gold > 500 && blue > 5000, 'Missing bright rail or water surface')
    }
    return count
  }
  const cut = async (n) => {
    const field = page.getByLabel('下限数值')
    await field.fill(String(n))
    await field.press('Enter')
    await idle()
    assert.equal(await field.inputValue(), String(n))
  }
  const sample = (mode) => {
    const scene = { name: 'Dust-' + mode, max: [0, 2, 0] }
    const parts = [
      {
        kind: 'block',
        id: 'minecraft:piston',
        pos: [0, 0, 0],
        state: { extended: 'false', facing: 'down' },
      },
      { kind: 'block', id: 'minecraft:sea_lantern', pos: [0, 1, 0], state: {} },
      {
        kind: 'block',
        id: 'minecraft:redstone_wire',
        pos: [0, 2, 0],
        state: {
          power: mode === 'line' ? '15' : '0',
          north: 'none',
          south: 'none',
          west: mode === 'line' ? 'side' : 'none',
          east: mode === 'line' ? 'side' : 'none',
        },
      },
    ]
    // Put the dust in an earlier subregion. Equal depth can otherwise
    // accidentally look correct when the wire happens to be drawn last.
    const a = fixture({ ...scene, parts: parts.slice(2) })
    const first = gunzipSync(a.buffer)
    const second = gunzipSync(fixture({ ...scene, parts: parts.slice(0, 2) }).buffer)
    const name = second.indexOf('Test')
    assert(name > 3)
    second.write('Base', name)
    first.writeInt32BE(2, first.indexOf('RegionCount') + 'RegionCount'.length)
    first.writeInt32BE(3, first.indexOf('TotalBlocks') + 'TotalBlocks'.length)
    return {
      ...a,
      buffer: gzipSync(Buffer.concat([first.subarray(0, -2), second.subarray(name - 3)])),
    }
  }
  const channel = { name: '铁轨和冰道', parts: [], max: [4, 1, 2] }
  const put = (x, y, z, id, state = {}) =>
    channel.parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state })
  for (let x = 0; x < 5; x++) {
    put(x, 0, 0, 'blue_ice')
    put(x, 1, 0, 'water', { level: String(x) })
    put(x, 0, 1, 'packed_ice')
    put(x, 1, 1, 'water', { level: String(x) })
    put(x, 0, 2, 'redstone_block')
    put(x, 1, 2, 'powered_rail', { shape: 'east_west', powered: 'true', waterlogged: 'false' })
  }
  const file = fixture(channel)
  writeFileSync(dir + '/' + file.name, file.buffer)
  await upload(0, file)
  const view = async (dx, dy) => {
    await click('俯视')
    if (dx || dy) {
      await page.mouse.move(...center)
      await page.mouse.down()
      await page.mouse.move(center[0] + dx, center[1] - dy, { steps: 3 })
      await page.mouse.up()
    }
  }
  // Compare the canvas itself. Browser dithering of the CSS background can
  // vary by one color level between otherwise identical page screenshots.
  const pixels = () => canvas.evaluate((source) => source.toDataURL())
  let before
  for (const [name, dx, dy] of [
    ['top', 0, 0],
    ['tilt', 13, 31],
    ['iso', -52, 71],
  ]) {
    await view(dx, dy)
    await snapshot('channel-' + name)
    if (name === 'tilt') before = await pixels()
  }
  await click('模拟')
  await click('模拟当前投影')
  await page.locator('[data-clock]').waitFor()
  await view(13, 31)
  await snapshot('channel-live')
  if (!base) assert(before === (await pixels()), 'Starting a paused simulation changed the channel')
  await cut(1)
  await snapshot('channel-slice')
  await click('退出模拟')
  for (const mode of ['dot', 'line', 'live']) {
    await upload(0, sample(mode))
    if (mode === 'live') {
      await click('模拟')
      await click('模拟当前投影')
      await page.locator('[data-clock]').waitFor()
    }
    for (const [name, dx, dy] of [
      ['top', 0, 0],
      ['tilt', 13, 31],
      ['iso', -69, 114],
    ]) {
      await view(dx, dy)
      const supported = await snapshot(mode + '-' + name)
      await cut(2)
      const bare = await snapshot()
      await cut(0)
      const ratio = supported / bare
      console.log(mode, name, supported, bare, ratio.toFixed(4))
      if (!base)
        assert(bare > 75 && ratio > 0.96 && ratio < 1.04, 'Dust surface missing or obscured')
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
