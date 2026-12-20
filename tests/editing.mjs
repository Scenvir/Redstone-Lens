import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fixture } from './fixtures.mjs'
import { decodeRecording } from '../src/recording.ts'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 900 }, acceptDownloads: true })
  p.setDefaultTimeout(9000)
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  await p.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage
    window.cartSheets = 0
    window.sheetSizes = []
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      const result = draw.apply(this, args)
      const [img, , , , , x, y, w, h] = args
      if (this.canvas.width === 2048 && w >= 64 && img.width === w && img.height === h) {
        const copy = document.createElement('canvas')
        copy.width = w
        copy.height = h
        const ctx = copy.getContext('2d')
        draw.call(ctx, img, 0, 0)
        const atlas = this.getImageData(x, y, w, h).data
        if (ctx.getImageData(0, 0, w, h).data.every((v, i) => atlas[i] === v)) {
          if (w === 64 && h === 32) window.cartSheets++
          else window.sheetSizes.push([w, h])
        }
      }
      return result
    }
  })
  const button = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const open = async (file, i = 0) => {
    await p.locator('input[type=file]').nth(i).setInputFiles(file)
    await idle()
  }
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  const part = { kind: 'block', pos: [1, 0, 1], id: 'minecraft:stone', state: {} }
  const file = fixture({ parts: [part], name: 'edit', max: [2, 0, 2] })
  await open(file)
  await click('编辑')
  await click('俯视')
  const canvas = p.locator('#stage canvas')
  const status = p.locator('.editor [role=status]')
  const check = async (re) => assert.match(await status.innerText(), re)
  assert.equal(await p.locator('.hotbar button').count(), 9)
  await canvas.hover()
  await p
    .locator('.editAim')
    .filter({ hasText: /1, 0, 1\s*→\s*1, 1, 1/ })
    .waitFor()
  await canvas.click({ button: 'middle' })
  await check(/已选择 石头/)
  await p.keyboard.press('6')
  await p.keyboard.press('r')
  await click('设置手持方块状态')
  assert.equal(await p.getByLabel('手持 facing').inputValue(), 'east')
  await canvas.click({ button: 'right' })
  await check(/已放置 侦测器 · 1, 1, 1/)
  await canvas.click()
  await check(/已移除 · 1, 1, 1/)
  await p.keyboard.press('Control+z')
  await check(/已撤销/)
  await p.keyboard.press('Control+y')
  await check(/已重做/)
  await click('撤销')
  await p.keyboard.press('e')
  await p.getByLabel('搜索方块或物品').fill('glass')
  await p.locator('.brushGrid button').first().click()
  await click('替换')
  await canvas.click()
  await check(/已放置 玻璃 · 1, 1, 1/)
  await click('自动')
  await click('撤销')
  for (const [axis, v] of [
    ['X', '0'],
    ['Y', '1'],
    ['Z', '1'],
  ])
    await p.getByLabel('编辑坐标 ' + axis).fill(v)
  await click('坐标放置')
  await check(/玻璃 · 0, 1, 1/)
  assert.ok(await button('重做').isDisabled())
  const saving = p.waitForEvent('download')
  await click('保存编辑副本 .lens')
  const d = await saving,
    buffer = readFileSync(await d.path())
  await idle()
  const { scene, base } = await decodeRecording(buffer)
  assert.equal(base.parts.length, 1)
  assert.deepEqual(
    scene.parts.map((b) => b.id),
    ['minecraft:stone', 'minecraft:observer', 'minecraft:glass'],
  )
  assert.equal(scene.parts[1].state.facing, 'east')
  await click('完成并模拟')
  await idle()
  await p.locator('[data-clock]').waitFor()
  await click('+1 gt')
  const download = p.waitForEvent('download')
  await click('保存模拟记录 .lens')
  const saved = readFileSync(await (await download).path())
  await idle()
  const session = await decodeRecording(saved)
  assert.deepEqual(session.scene.parts, scene.parts)
  assert.equal(session.record.tick, 1)
  await open({ name: 'playback.lens', mimeType: 'application/octet-stream', buffer: saved })
  await p.waitForFunction(() => document.querySelector('[data-clock]').textContent === '1 gt')
  await open({ name: 'edited.lens', mimeType: 'application/octet-stream', buffer })
  await p.locator('.hotbar').waitFor()
  await click('撤销')
  await click('撤销')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForTimeout(150)
  assert.deepEqual(
    await p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll('.editor,.hotbar,.editCoords,.editModes'),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
    ),
    [],
  )
  await click('完成编辑')
  await p.setViewportSize({ width: 1366, height: 900 })
  console.log(
    'PASS editor mouse, keyboard, selection, coordinates, mobile, undo and saved simulation',
  )
  const barrel = fixture({
    name: 'stock',
    max: [2, 1, 2],
    parts: [
      {
        ...part,
        id: 'minecraft:barrel',
        state: { facing: 'north', open: 'false' },
        nbt: { Items: [{ Slot: 2, id: 'minecraft:diamond', count: 8 }] },
      },
      {
        ...part,
        pos: [0, 0, 0],
        id: 'minecraft:repeater',
        state: { delay: '2', powered: 'true', facing: 'south', locked: 'false' },
      },
      {
        ...part,
        pos: [2, 0, 0],
        id: 'minecraft:repeater',
        state: { delay: '3', powered: 'false', facing: 'north', locked: 'false' },
      },
    ],
  })
  await p.locator('[data-unsaved]').waitFor()
  p.once('dialog', async (d) => {
    assert.match(d.message(), /未保存.*打开另一个文件/)
    await d.accept()
  })
  await open(barrel)
  await click('编辑')
  await click('俯视')
  await p.keyboard.press('e')
  await click('本投影')
  assert.equal(await p.locator('.brushGrid [data-block="minecraft:repeater"]').count(), 1)
  await p.locator('.brushGrid [data-block="minecraft:repeater"]').click()
  await click('设置手持方块状态')
  await p.getByLabel('手持 delay').selectOption('4')
  await click('调整')
  await canvas.click()
  await p.getByLabel('目标 facing').selectOption('east')
  await click('编辑槽位 0')
  await p.getByPlaceholder('搜索容器物品名称或 ID').fill('ender_pearl')
  await p.locator('.stockResults button').first().click()
  await p.getByLabel('物品数量').fill('17')
  assert.ok(await button('写入').isDisabled())
  await click('满组')
  await click('写入')
  await click('编辑槽位 2')
  await click('清空')
  await click('撤销')
  assert.equal(await p.getByLabel('物品数量').inputValue(), '8')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForTimeout(160)
  assert.deepEqual(
    await p.evaluate(() =>
      [
        ...document.querySelectorAll(
          '.editor,.stockGrid,.stateFields,.stockRow,.editModes,.stockResults',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
    ),
    [],
  )
  await p.setViewportSize({ width: 1366, height: 900 })
  const inventoryFile = p.waitForEvent('download')
  await click('保存编辑副本 .lens')
  const inventoryBytes = readFileSync(await (await inventoryFile).path())
  const editedBarrel = (await decodeRecording(inventoryBytes)).scene.parts.find(
    (b) => b.id === 'minecraft:barrel',
  )
  assert.equal(editedBarrel.state.facing, 'east')
  assert.equal(editedBarrel.items.find((t) => t.slot === 0).count, 16)
  assert.equal(editedBarrel.items.find((t) => t.slot === 2).count, 8)
  await open({ name: 'stock.lens', mimeType: 'application/octet-stream', buffer: inventoryBytes })
  await click('俯视')
  await click('调整')
  await canvas.click()
  assert.equal(await p.getByLabel('物品数量').inputValue(), '16')
  assert.equal(await p.getByLabel('目标 facing').inputValue(), 'east')
  await click('完成并模拟')
  await idle()
  await click('+1 gt')
  await p.waitForFunction(() => document.querySelector('[data-clock]').textContent === '1 gt')
  await click('退出模拟')
  console.log(
    'PASS unique inventory, property switches, storage limits, undo, reload and simulation',
  )
  const cart = fixture({
    parts: [
      { ...part, id: 'minecraft:rail', state: { shape: 'east_west', waterlogged: 'false' } },
      {
        kind: 'entity',
        id: 'minecraft:minecart',
        pos: [1.5, 0.0625, 1.5],
        nbt: { Motion: [0, 0, 0] },
      },
    ],
    name: 'cart',
    max: [2, 0, 2],
  })
  await open(cart)
  let num = 0
  for (const path of process.argv.slice(2)) {
    await open(path, 1)
    assert.equal(await p.evaluate(() => window.cartSheets), ++num)
    await click('编辑')
    const textures = await p.locator('.hotbar img').evaluateAll(async (imgs) => {
      await Promise.all(imgs.map((i) => i.decode()))
      return imgs.map((el) => el.dataset.texture)
    })
    assert.equal(textures.length, 9)
    assert.equal(textures[1], 'item/redstone')
    assert.equal(textures[6], 'block/piston_top_sticky')
    assert.equal(await p.locator('.hotbar button').nth(1).getAttribute('title'), '红石线')
    await p.keyboard.press('e')
    await p.getByLabel('搜索方块或物品').fill('diamond_block')
    await p.locator('[data-block="minecraft:diamond_block"]').click()
    await click('完成编辑')
    await click('正视')
    const sampled = async () =>
      canvas.evaluate((el) => {
        const gl = el.getContext('webgl2'),
          w = el.width,
          h = el.height
        const pixels = new Uint8Array(w * h * 4)
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        const shades = []
        for (let i = 0; i < 8; i++)
          for (let j = 0; j < 16; j++) {
            const x = Math.round(w / 2 + ((j - 7.5) * Math.min(w, h)) / 64)
            const y = Math.round(h / 2 + ((3.5 - i) * Math.min(w, h)) / 64)
            shades.push(pixels[(x + y * w) * 4])
          }
        return new Set(shades).size
      })
    const shades = await sampled()
    assert.ok(shades > 4, 'outer wall should contain multiple pixel shades, found ' + shades)
    await click('模拟')
    await click('模拟当前投影')
    await idle()
    await click('正视')
    await click('+1 gt')
    await p.waitForFunction(() => document.querySelector('[data-clock]').textContent === '1 gt')
    assert.equal(await sampled(), shades)
    await click('退出模拟')
    await p.evaluate(() => (window.sheetSizes = []))
    const entities = fixture({
      name: 'vehicles',
      max: [12, 3, 3],
      parts: [
        'armor_stand',
        'oak_boat',
        'spruce_chest_boat',
        'bamboo_raft',
        'bamboo_chest_raft',
      ].map((k, i) => ({
        kind: 'entity',
        id: 'minecraft:' + k,
        pos: [i * 2.5 + 1, 0, 1.5],
        nbt: { ShowArms: 1, Pose: { LeftArm: [15, 20, 30] }, Rotation: [25, 0] },
      })),
    })
    await open(entities)
    const sizes = await p.evaluate(() => window.sheetSizes)
    assert.deepEqual(
      sizes.sort(),
      [
        [64, 64],
        [128, 64],
        [128, 128],
        [128, 64],
        [128, 128],
      ].sort(),
    )
    await click('模拟')
    await click('模拟当前投影')
    await idle()
    await click('退出模拟')
    console.log('PASS hotbar texture IDs, armor stand, boat, chest boat and raft sheets', path)
    await open(cart)
    console.log('PASS full 64x32 cart sheet and rendered wall, static + simulated', shades, path)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
