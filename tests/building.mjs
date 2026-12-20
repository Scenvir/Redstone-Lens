import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import { readFileSync } from 'node:fs'
import { decode } from '../src/litematic.ts'
import { decodeRecording } from '../src/recording.ts'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 850 }, acceptDownloads: true })
  const errors = []
  p.on('pageerror', (e) => {
    console.error(e.message)
    errors.push(e.message)
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  p.setDefaultTimeout(8000)
  await p.addInitScript(() => {
    const gl = WebGL2RenderingContext.prototype,
      upload = gl.bufferData
    window.uploaded = 0
    gl.bufferData = function (...args) {
      if (args[0] === this.ARRAY_BUFFER) window.uploaded += args[1]?.byteLength ?? 0
      return upload.apply(this, args)
    }
  })
  const button = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const key = (name) => p.keyboard.press(name)
  const canvas = p.locator('#stage canvas')
  const aim = p.locator('.editAim')
  const status = p.locator('.editor [role=status]')
  const read = async (re) => {
    try {
      await aim.filter({ hasText: re }).waitFor()
    } catch (e) {
      console.error('Aim', await aim.textContent(), await status.innerText())
      throw e
    }
  }
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const frame = () =>
    p.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
    )
  const open = async (f, i = 0) => {
    await p.locator('input[type=file]').nth(i).setInputFiles(f)
    await idle()
  }
  const save = async (name = '导出投影 .litematic') => {
    const promise = p.waitForEvent('download')
    await click(name)
    const f = await promise
    const buffer = readFileSync(await f.path())
    await idle()
    return name.endsWith('.lens')
      ? (await decodeRecording(buffer)).scene
      : decode(buffer, f.suggestedFilename())
  }
  const steps = async (n) =>
    assert.equal(await p.locator('.editor h3 small').first().innerText(), n + ' 步')
  const block = (pos, id = 'stone', state = {}) => ({
    kind: 'block',
    pos,
    id: 'minecraft:' + id,
    state,
  })
  const right = () => canvas.click({ button: 'right' })
  const colors = async () => {
    await frame()
    return canvas.evaluate((c) => {
      const gl = c.getContext('webgl2'),
        buf = new Uint8Array(c.width * c.height * 4)
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, buf)
      let semi = 0
      for (let i = 3; i < buf.length; i += 4) if (buf[i] > 10 && buf[i] < 245) semi++
      return semi
    })
  }
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  if (process.argv[2]) await open(process.argv[2], 1)
  const stone = block([1, 0, 1])
  await open(fixture({ name: 'preview', max: [2, 0, 2], parts: [stone] }))
  await click('编辑')
  await click('立体')
  const blank = await colors()
  await canvas.hover()
  await read(/石头 · 1, 0, 1 → 1, 0, 2/)
  const ghost = await colors()
  assert.ok(ghost > blank + 500, [blank, ghost])
  const preview = p.getByLabel('放置预览 · P')
  assert.ok(await preview.isChecked())
  await p.keyboard.down('p')
  await p.keyboard.down('p')
  await p.keyboard.up('p')
  assert.equal(await preview.isChecked(), false)
  await read(/石头 · 1, 0, 1 → 1, 0, 2/)
  const outline = await colors()
  assert.ok(ghost > outline + 500, [blank, ghost, outline])
  await key('p')
  assert.equal(await colors(), ghost)
  await key('e')
  const search = p.getByLabel('搜索方块或物品')
  await search.press('p')
  assert.ok(await preview.isChecked())
  await key('Escape')
  await search.waitFor({ state: 'hidden' })
  await preview.uncheck()
  await canvas.hover()
  await read(/石头 · 1, 0, 1 → 1, 0, 2/)
  const unchecked = await colors()
  assert.ok(ghost > unchecked + 500)
  console.log('PASS P toggled model, outline retained, repeat and search ignored', outline, ghost)
  await steps(0)
  await canvas.click({ button: 'middle' })
  assert.match(await status.innerText(), /已选择 石头/)
  await steps(0)
  assert.equal((await save()).parts.length, 1)
  console.log('PASS isometric ghost pixels, no pick or export side effects', blank, ghost)
  const rep = block([1, 1, 1], 'repeater', {
    delay: '1',
    facing: 'west',
    locked: 'false',
    powered: 'false',
  })
  await open(fixture({ name: 'delay', max: [2, 3, 2], parts: [stone, rep] }))
  await click('编辑')
  await click('俯视')
  assert.equal(await preview.isChecked(), false)
  await key('4')
  await canvas.hover()
  await read(/右键延迟 1 → 2 档/)
  await p.mouse.down({ button: 'right' })
  await p.waitForTimeout(610)
  await p.mouse.up({ button: 'right' })
  await read(/右键延迟 2 → 3 档/)
  await steps(1)
  for (const next of [3, 4, 1]) {
    await right()
    await read(new RegExp('右键延迟 ' + next + ' →'))
  }
  await steps(4)
  await p.keyboard.down('Shift')
  await read(/缺少支撑/)
  await right()
  await steps(4)
  await key('1')
  await read(/1, 2, 1/)
  await right()
  await p.keyboard.up('Shift')
  await steps(5)
  const after = await save()
  assert.equal(after.parts.length, 3)
  assert.equal(after.parts[1].state.delay, '1')
  assert.equal(after.parts[1].state.facing, 'west')
  assert.equal(after.parts[2].id, 'minecraft:stone')
  await key('p')
  assert.ok(await preview.isChecked())
  console.log(
    'PASS use before placement, long press interacts once, delay 1-4, Shift bypass and support',
  )
  await open(fixture({ name: 'tower', max: [2, 12, 2], parts: [stone] }))
  await click('编辑')
  await click('俯视')
  await canvas.hover()
  await p.mouse.down({ button: 'right' })
  await status.filter({ hasText: /已放置 石头 · 1, [3-9], 1/ }).waitFor()
  await p.mouse.up({ button: 'right' })
  await frame()
  const done = await status.innerText()
  await p.waitForTimeout(350)
  assert.equal(await status.innerText(), done)
  await steps(1)
  await key('Control+z')
  await steps(0)
  await read(/1, 0, 1 → 1, 1, 1/)
  await key('Control+y')
  const tower = await save('保存编辑副本 .lens')
  assert.ok(tower.parts.length >= 4)
  console.log('PASS held button, release, single undo and redo', tower.parts.length - 1)

  const row = Array.from({ length: 9 }, (_, x) => block([x, 0, 1]))
  await open(fixture({ name: 'line', max: [8, 1, 2], parts: row }))
  await click('编辑')
  await click('俯视')
  await key('2')
  await key('l')
  const box = await canvas.boundingBox()
  const dx = Math.min(box.width, box.height) / (Math.hypot(9, 2, 3) * 0.99)
  const move = (i) => p.mouse.move(box.x + box.width / 2 + (i - 4) * dx, box.y + box.height / 2)
  const tap = async () => {
    await p.mouse.down({ button: 'right' })
    await p.mouse.up({ button: 'right' })
    await frame()
  }
  await move(1)
  await read(/起点 · 1, 1, 1/)
  await tap()
  await steps(0)
  await move(7)
  await read(/X 轴 × 7/)
  await tap()
  await steps(1)
  await key('l')
  const line = await save()
  assert.equal(line.parts.length, 16)
  assert.ok(line.parts.slice(9).every((b) => b.id === 'minecraft:redstone_wire'))
  await key('Control+z')
  await steps(0)
  console.log('PASS two-endpoint line and export')
  await move(2)
  await p.mouse.down({ button: 'right' })
  await p.waitForTimeout(310)
  await move(3)
  await status.filter({ hasText: /已放置 红石线 · 3, 1, 1/ }).waitFor()
  await p.mouse.up({ button: 'right' })
  await steps(1)
  const wires = (await save()).parts.filter((b) => b.id === 'minecraft:redstone_wire')
  assert.deepEqual(
    wires.map((b) => b.pos),
    [
      [2, 1, 1],
      [3, 1, 1],
    ],
  )
  await key('Control+z')
  await steps(0)
  await key('e')
  await p.getByLabel('搜索方块或物品').fill('rail')
  await p.locator('[data-block="minecraft:rail"]').click()
  await key('l')
  await move(8)
  await tap()
  await move(0)
  await read(/X 轴 × 9/)
  await tap()
  await steps(1)
  await key('l')
  const rails = (await save()).parts.filter((b) => b.id === 'minecraft:rail')
  assert.equal(rails.length, 9)
  assert.ok(rails.every((b) => b.state.shape === 'east_west'))
  console.log('PASS continue dragging across a wire, reverse rail line')
  const boxPart = {
    ...block([1, 0, 1], 'barrel', { open: 'false', facing: 'up' }),
    nbt: { Items: [{ id: 'minecraft:diamond', count: 4, Slot: 0 }] },
  }
  await open(fixture({ name: 'stock', max: [2, 2, 2], parts: [boxPart] }))
  await click('编辑')
  await click('俯视')
  await right()
  await p.locator('.stockEditor').waitFor()
  await steps(0)
  await canvas.click({ button: 'right', modifiers: ['Shift'] })
  await steps(1)
  const stock = await save()
  assert.equal(stock.parts[0].items[0].count, 4)
  assert.equal(stock.parts[1].pos[1], 1)
  console.log('PASS right click container, placed above with Shift and preserved inventory')
  const floor = Array.from({ length: 65 * 65 }, (_, i) => block([i % 65, 0, Math.floor(i / 65)]))
  await open(fixture({ name: 'mesh', max: [64, 2, 64], parts: floor }))
  await click('俯视')
  await frame()
  const bytes = () =>
    p.evaluate(() => {
      const b = window.uploaded
      window.uploaded = 0
      return b
    })
  await bytes()
  await click('编辑')
  await canvas.hover()
  await read(/32, 0, 32/)
  await frame()
  const initial = await bytes()
  await right()
  await steps(1)
  await read(/32, 1, 32 → 32, 2, 32/)
  await frame()
  const patch = await bytes()
  console.log('Vertex uploads, initial and one edit (bytes)', initial, patch)
  assert.ok(patch > 0 && patch < initial * 0.5)
  await key('Control+z')
  await read(/32, 0, 32 → 32, 1, 32/)
  await click('完成编辑')
  assert.equal(
    await p
      .locator('.stats strong')
      .first()
      .innerText()
      .then((v) => v.replace(/,/g, '')),
    '4225',
  )
  await idle()
  await click('编辑')
  await key('p')
  assert.equal(await preview.isChecked(), false)
  await p.reload()
  await idle()
  await click('编辑')
  assert.equal(await preview.isChecked(), false)
  await key('p')
  assert.ok(await preview.isChecked())
  console.log('PASS P persisted across reload')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
