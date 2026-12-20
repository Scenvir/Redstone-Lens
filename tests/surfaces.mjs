// Exercise the shipped file. No textures or pictures are written to disk.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { fixture } from './fixtures.mjs'

const [jar, baseline] = process.argv.slice(2)
if (!jar) throw Error('Pass a local Java client JAR')
// Compare against an otherwise identical pack with just the leaf face
// touching the observer omitted. It cannot be seen from these viewpoints.
const assets = unzipSync(readFileSync(jar), {
  filter: ({ name }) =>
    /^assets\/minecraft\/(blockstates|models\/block|textures\/block)\/(stone|white_stained_glass|glass|oak_leaves|observer(?:_[a-z_]+)?|scaffolding(?:_[a-z_]+)?|leaves|cube_all|cube|block)\.(png|json)$/.test(
      name,
    ),
})
const pack = (name) => ({
  name: name + '.jar',
  mimeType: 'application/zip',
  buffer: Buffer.from(zipSync(assets)),
})
const full = pack('local')
const path = 'assets/minecraft/models/block/leaves.json'
const originalLeaves = assets[path]
const model = JSON.parse(strFromU8(originalLeaves))
assert.ok(model.elements[0].faces.north)
delete model.elements[0].faces.north
assets[path] = strToU8(JSON.stringify(model))
const reference = pack('reference')
assets[path] = originalLeaves
// From above, each tread must look identical with its underside removed.
for (const variant of ['stable', 'unstable']) {
  const key = 'assets/minecraft/models/block/scaffolding_' + variant + '.json'
  const model = JSON.parse(strFromU8(assets[key]))
  const panels = model.elements.filter(
    (e) => e.faces.up && e.faces.down && e.to[1] - e.from[1] < 0.02,
  )
  assert.equal(panels.length, variant === 'stable' ? 1 : 2)
  for (const e of panels) delete e.faces.down
  assets[key] = strToU8(JSON.stringify(model))
}
const treads = pack('treads')
const block = (id, z, state = {}) => ({
  id: 'minecraft:' + id,
  pos: [0, 0, z],
  kind: 'block',
  state,
})
const observer = block('observer', 0, { facing: 'south', powered: 'false' })
const sample = fixture({
  name: 'Leaves on observer behind glass',
  max: [0, 0, 2],
  parts: [observer, block('oak_leaves', 1), block('white_stained_glass', 2)],
})
const glass = fixture({
  name: 'Glass',
  max: [0, 0, 1],
  parts: [observer, block('white_stained_glass', 1)],
})
const platform = fixture({
  name: 'Scaffolding',
  max: [8, 0, 8],
  parts: Array.from({ length: 81 }, (_, i) => ({
    ...block('scaffolding', 0, { bottom: String(!!(i % 2)), distance: '0', waterlogged: 'false' }),
    pos: [i % 9, 0, Math.floor(i / 9)],
  })),
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  for (const file of [...(baseline ? [baseline] : []), 'dist/Redstone-Lens.html']) {
    const p = await browser.newPage({ viewport: { width: 1120, height: 804 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url())
    })
    p.on('console', (m) => {
      if (m.type() === 'error' || /INVALID_|incomplete texture/.test(m.text()))
        errors.push(m.text().slice(0, 200))
    })
    await p.addInitScript(() => {
      const gl = WebGL2RenderingContext.prototype
      window.writes = 0
      for (const name of ['bufferData', 'bufferSubData', 'texImage2D', 'texSubImage2D']) {
        const original = gl[name]
        gl[name] = function (...args) {
          window.writes++
          if (name === 'bufferSubData' && args[0] === this.ARRAY_BUFFER && window.uploads)
            window.uploads.push([args[1], args[4] ?? args[2].length, args[2].length])
          return original.apply(this, args)
        }
      }
    })
    const pause = () =>
      p.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      )
    const idle = async () => {
      await p.locator('.overlay').waitFor({ state: 'hidden' })
      await pause()
      assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
    }
    const open = async (data, index = 0) => {
      await p.locator('input[type=file]').nth(index).setInputFiles(data)
      await idle()
    }
    const click = async (name) => p.getByRole('button', { name, exact: true }).first().click()
    const canvas = p.locator('#stage canvas')
    const angle = async (dx, dy) => {
      if (await p.evaluate(() => !!document.pointerLockElement))
        await p.evaluate(
          ([x, y]) =>
            document.dispatchEvent(new MouseEvent('mousemove', { movementX: x, movementY: y })),
          [dx, dy],
        )
      else {
        const b = await canvas.boundingBox()
        await p.mouse.move(b.x + 300, b.y + 300)
        await p.mouse.down()
        await p.mouse.move(b.x + 300 + dx, b.y + 300 + dy)
        await p.mouse.up()
      }
      await pause()
    }
    await p.goto(pathToFileURL(resolve(file)).href)
    await idle()
    await open(sample)
    const check = async (isReference) => {
      await open(isReference ? reference : full, 1)
      const results = []
      for (const live of [false, true]) {
        if (live) {
          await click('模拟')
          await click('模拟当前投影')
          await idle()
          await p.locator('[data-clock]').waitFor()
        }
        await click('正视')
        await click('漫游')
        await p.locator('.reticle').waitFor()
        await p.waitForFunction(
          () =>
            document.pointerLockElement ||
            document.querySelector('.flightHelp')?.textContent.includes('单击检查'),
        )
        await pause()
        for (const [dx, dy] of [
          [0, 0],
          [6, -7],
          [-13, 6],
          [10, 14],
          [8, -17],
          [-20, 2],
        ]) {
          if (dx || dy) await angle(dx, dy)
          const result = await canvas.evaluate(
            (c, [ref, index]) => {
              const gl = c.getContext('webgl2'),
                w = 128,
                rgba = new Uint8Array(w * w * 4)
              gl.readPixels(
                Math.floor((c.width - w) / 2),
                Math.floor((c.height - w) / 2),
                w,
                w,
                gl.RGBA,
                gl.UNSIGNED_BYTE,
                rgba,
              )
              if (gl.isContextLost() || gl.getError()) throw Error('WebGL error')
              window.samples ??= []
              if (!ref) window.samples[index] = rgba
              const initial = window.samples[index]
              let green = 0,
                visible = 0,
                different = 0
              for (let i = 0; i < rgba.length; i += 4) {
                if (rgba[i + 1] > rgba[i] + 10 && rgba[i + 1] > rgba[i + 2] + 10) green++
                if (rgba[i + 3] > 0) visible++
                if (
                  Math.abs(initial[i] - rgba[i]) +
                    Math.abs(initial[i + 1] - rgba[i + 1]) +
                    Math.abs(initial[i + 2] - rgba[i + 2]) >
                  9
                )
                  different++
              }
              return { different, green, visible }
            },
            [isReference, results.length],
          )
          results.push(result)
        }
        await p.keyboard.press('f')
        if (live) await click('退出模拟')
        await idle()
      }
      return results
    }
    const normal = await check(false),
      clean = await check(true)
    console.log(
      file,
      'changed pixels across 12 poses',
      clean.map((r) => r.different).join(','),
      'green pixels',
      normal[0].green,
      clean[0].green,
    )
    assert.ok(clean[0].green > 100 && clean[0].visible > 2000)
    await open(platform)
    const inspectTreads = async (source) => {
      await open(source, 1)
      await click('俯视')
      await click('漫游')
      await p.locator('.reticle').waitFor()
      const frames = []
      for (const steps of [0, 20, 20]) {
        // Deterministic vertical travel at 8 blocks/s, independent of GPU speed.
        await p.evaluate((n) => {
          let now = performance.now()
          performance.now = () => now
          try {
            for (let i = 0; i < n; i++) {
              document.body.dispatchEvent(
                new KeyboardEvent('keydown', { code: 'Space', bubbles: true }),
              )
              now += 100
              document.body.dispatchEvent(
                new KeyboardEvent('keyup', { code: 'Space', bubbles: true }),
              )
            }
          } finally {
            delete performance.now
          }
        }, steps)
        await pause()
        for (const [x, y] of [
          [0, 0],
          [9, 12],
          [-6, -5],
          [-3, -7],
        ]) {
          if (x || y) await angle(x, y)
          frames.push(
            await canvas.evaluate(
              (c, [ref, i]) => {
                const gl = c.getContext('webgl2')
                const size = 96
                const pixels = new Uint8Array(size * size * 4)
                gl.readPixels(
                  Math.floor((c.width - size) / 2),
                  Math.floor((c.height - size) / 2),
                  size,
                  size,
                  gl.RGBA,
                  gl.UNSIGNED_BYTE,
                  pixels,
                )
                if (gl.isContextLost() || gl.getError()) throw Error('WebGL error')
                if (!ref) window.samples[i] = pixels
                let changed = 0,
                  gold = 0
                for (let j = 0; j < pixels.length; j += 4) {
                  if (Math.abs(window.samples[i][j] - pixels[j]) > 8) changed++
                  if (pixels[j] > pixels[j + 2] + 40) gold++
                }
                return { changed, gold }
              },
              [source === treads, frames.length],
            ),
          )
        }
      }
      await p.keyboard.press('f')
      await idle()
      return frames
    }
    await inspectTreads(full)
    const treadCheck = await inspectTreads(treads)
    console.log(file, 'scaffold underside pixels', treadCheck.map((f) => f.changed).join(','))
    assert.ok(treadCheck.every((f) => f.gold > 1000))
    if (file !== baseline) {
      assert.ok(treadCheck.every((f) => f.changed === 0))
      assert.ok(
        clean.every((r) => r.different === 0),
        'leaf back faces must not appear through the holes',
      )
      await open(glass)
      await click('正视')
      await click('图层')
      const slider = p.getByRole('slider', { name: '玻璃透明度' })
      const set = async (n) => {
        await slider.fill(String(n))
        await pause()
        assert.equal(await slider.inputValue(), String(n))
      }
      const image = async () => canvas.evaluate((c) => c.toDataURL())
      assert.equal(await slider.inputValue(), '35')
      const standard = await image()
      const before = await p.evaluate(() => window.writes)
      await set(0)
      const solid = await image()
      await set(75)
      const clear = await image()
      await set(100)
      const hidden = await image()
      assert.equal(new Set([standard, solid, clear, hidden]).size, 4)
      assert.equal(
        await p.evaluate(() => window.writes),
        before,
        'slider reallocated or uploaded geometry/textures',
      )
      await canvas.click()
      assert.equal(await p.locator('article code').first().innerText(), 'minecraft:observer')
      await p.keyboard.press('Escape')
      await click('图层')
      await click('恢复默认玻璃透明度')
      await pause()
      assert.equal(await image(), standard)
      await canvas.click()
      assert.equal(
        await p.locator('article code').first().innerText(),
        'minecraft:white_stained_glass',
      )
      await click('图层')
      await set(72)
      await p.reload()
      await idle()
      await click('图层')
      assert.equal(await slider.inputValue(), '72')
      await p.setViewportSize({ width: 375, height: 740 })
      await slider.scrollIntoViewIfNeeded()
      assert.ok(
        await slider.evaluate(
          (e) =>
            e.getBoundingClientRect().width > 50 && e.getBoundingClientRect().right <= innerWidth,
        ),
      )
      console.log('PASS slider, depth, resource reuse, picking, saved preference and mobile')
      await p.setViewportSize({ width: 1120, height: 804 })
      // Check that a local lamp actually changes the GPU image through a
      // glass block, while keeping the same geometry as its 16 neighbours.
      const lamps = Array.from({ length: 17 }, (_, x) => ({
        ...block('redstone_lamp', 0, { lit: 'false' }),
        pos: [x, 0, 0],
      }))
      lamps.push({
        ...block('lever', 0, { facing: 'north', face: 'floor', powered: 'false' }),
        pos: [8, 1, 0],
      })
      lamps.push({ ...block('glass', 1), pos: [8, 0, 1] })
      await open(fixture({ name: 'Local light', max: [16, 1, 1], parts: lamps }))
      await open(jar, 1)
      await click('正视')
      await click('模拟')
      await click('模拟当前投影')
      await idle()
      await p.locator('.switchInput:enabled').first().waitFor()
      const light = () =>
        canvas.evaluate((c) => {
          const gl = c.getContext('webgl2')
          const data = new Uint8Array(12 * 12 * 4)
          gl.readPixels(
            Math.floor(c.width / 2) - 6,
            Math.floor(c.height / 2) - 24,
            12,
            12,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            data,
          )
          let sum = 0
          for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2]
          return sum
        })
      const dark = await light()
      await p.evaluate(() => (window.uploads = []))
      await p.locator('.switchInput:enabled').first().click()
      await p.locator('.switchInput[aria-pressed=true]').first().waitFor()
      await idle()
      const lit = await light()
      const uploads = await p.evaluate(() => window.uploads)
      console.log('Lamp through glass', { dark, lit, uploads })
      assert.ok(dark > 0 && lit > dark * 1.25)
      assert.ok(
        uploads.some(([start, length, total]) => start > 0 && length < total / 2),
        'expected a partial GPU upload',
      )
    }
    assert.deepEqual(errors, [])
    await p.close()
  }
} finally {
  await browser.close()
}
