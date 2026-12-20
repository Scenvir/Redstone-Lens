import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decode } from '../src/litematic.ts'
import { decodeRecording } from '../src/recording.ts'
import { fixture } from './fixtures.mjs'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 850 }, acceptDownloads: true })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  p.setDefaultTimeout(10000)
  const button = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const key = (name) => p.keyboard.press(name)
  const canvas = p.locator('#stage canvas')
  const grid = p.getByLabel(/编辑网格/)
  const aim = p.locator('.editAim')
  const count = async (n) =>
    assert.equal(await p.locator('.editor h3 small').first().innerText(), n + ' 步')
  const locked = (on = true) =>
    p.waitForFunction(
      (on) => (document.pointerLockElement === document.querySelector('#stage canvas')) === on,
      on,
    )
  const look = async (message) => {
    try {
      await aim.filter({ hasText: message }).waitFor()
    } catch (error) {
      console.error('aim', await aim.textContent(), 'errors', errors)
      throw error
    }
  }
  const frame = () =>
    p.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
  const tap = async (button = 'left') => {
    await p.mouse.down({ button })
    await p.mouse.up({ button })
    await frame()
  }
  const release = async () => {
    await key('Escape')
    await locked(false)
    await frame()
  }
  const resume = async () => {
    await canvas.click()
    await locked()
    await frame()
  }
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const open = async (file, i = 0) => {
    await p.locator('input[type=file]').nth(i).setInputFiles(file)
    await idle()
  }
  const save = async (action) => {
    const download = p.waitForEvent('download')
    await click(action)
    const d = await download
    await idle()
    return {
      name: d.suggestedFilename(),
      mimeType: 'application/octet-stream',
      buffer: readFileSync(await d.path()),
    }
  }
  await p.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage
    window.tiles = 0
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      const result = draw.apply(this, args)
      if (this.canvas.width === 2048 && args[7] === 32) window.tiles++
      return result
    }
  })
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  await click('新建')
  await click('创建并编辑')
  await idle()
  const jar = process.argv[2]
  if (jar) await open(jar, 1)
  const tiles = await p.evaluate(() => window.tiles)
  if (jar)
    await p.evaluate(() => {
      const decode = window.createImageBitmap
      window.pending = []
      window.createImageBitmap = async (...args) => {
        const image = await decode.apply(window, args)
        if (args.length === 1) await new Promise((resolve) => window.pending.push(resolve))
        return image
      }
      window.resumeTiles = () => {
        window.createImageBitmap = decode
        window.pending.forEach((resolve) => resolve())
      }
    })
  await click('俯视')
  await key('f')
  await locked()
  await key('F3')
  await look(/石头 8, 0, 8/)
  const xyz = /XYZ\s+8\.50\s+4\.00\s+8\.50/
  await p.locator('.metrics').filter({ hasText: xyz }).waitFor()
  await count(0)
  if (jar) await p.waitForFunction(() => window.pending.length === 1)
  await key('p')
  await frame()
  assert.equal(await p.getByLabel('放置预览 · P').isChecked(), false)
  await look(/石头 8, 0, 8/)
  await locked()
  await tap()
  if (jar) {
    // Place again while the initial texture is still decoding.
    await p.waitForFunction(() => window.pending.length === 2)
    await tap('right')
    await p.waitForFunction(() => window.pending.length === 3)
    await p.evaluate(() => window.resumeTiles())
    await p.waitForFunction((n) => window.tiles > n, tiles)
    await frame()
    assert.equal(await p.evaluate(() => window.tiles), tiles + 1)
    await key('Control+z')
  }
  await look(/石头 · 8, 0, 8 → 石头 8, 1, 8/)
  await key('p')
  await frame()
  assert.ok(await p.getByLabel('放置预览 · P').isChecked())
  await locked()
  await count(1)
  await key('6')
  await look(/侦测器 8, 1, 8 · 下/)
  await tap('right')
  await look(/侦测器 · 8, 1, 8/)
  await count(2)
  await key('Control+z')
  await look(/石头 · 8, 0, 8 → 侦测器/)
  await key('Control+y')
  await look(/侦测器 · 8, 1, 8/)
  await p
    .locator('.metrics')
    .filter({ hasText: /提交方块 2/ })
    .waitFor()
  assert.match(await p.locator('.metrics').innerText(), xyz)
  await locked()
  console.log(
    'PASS first grid pick, texture refresh, undo and redo at a fixed camera',
    await p.evaluate(() => window.tiles),
    'atlas tiles',
  )

  await p.mouse.wheel(0, 120)
  await look(/活塞 8, 2, 8 · 上/)
  assert.equal(await p.getByLabel('漫游速度').inputValue(), '8')
  await tap('middle')
  assert.equal(await p.getByLabel('自动朝向').isChecked(), false)
  await count(2)
  await key('1')
  assert.equal(await p.getByLabel('自动朝向').isChecked(), true)
  await key('7')
  await look(/侦测器 8, 2, 8 · 下/)
  await tap()
  await count(3)
  await key('Control+z')
  await count(2)
  await key('e')
  await locked(false)
  const search = p.getByLabel('搜索方块或物品')
  await search.waitFor()
  await canvas.click()
  await key('w')
  await key('f')
  await count(2)
  await locked(false)
  await search.fill('repeater')
  await p.locator('[data-block="minecraft:repeater"]').click()
  await resume()
  await count(2)
  await look(/8, 2, 8 · 南/)
  await key('r')
  await look(/8, 2, 8 · 西/)
  assert.equal(await p.getByLabel('自动朝向').isChecked(), false)
  await tap('right')
  await count(3)
  await release()
  await p.getByLabel('漫游速度').selectOption('4')
  await click('设置手持方块状态')
  assert.equal(await p.getByLabel('手持 facing').inputValue(), 'west')
  await p.getByLabel('手持 facing').selectOption('east')
  assert.equal(await p.getByLabel('手持 facing').inputValue(), 'east')
  await resume()
  await count(3)
  await look(/右键延迟 1 → 2 档/)
  await tap('right')
  await look(/右键延迟 2 → 3 档/)
  await count(4)
  await key('Control+z')
  await key('1')
  await p.keyboard.down('Space')
  await p.keyboard.down('Shift')
  await look(/石头 8, 3, 8/)
  await tap('right')
  await count(4)
  await look(/石头 · 8, 3, 8/)
  await p.keyboard.up('Shift')
  await p.keyboard.up('Space')
  await key('Control+z')
  await key('7')
  await look(/右键延迟 1 → 2 档/)
  await key('f')
  await locked(false)
  assert.equal(await button('俯视').getAttribute('aria-pressed'), 'true')
  assert.equal(await p.locator('.reticle').count(), 0)
  assert.match(
    await p.locator('.hotbar [aria-pressed=true]').getAttribute('aria-label'),
    /^快捷栏 7 .*中继器$/,
  )
  await count(3)
  const lens = await save('保存编辑副本 .lens')
  const { base, scene } = await decodeRecording(lens.buffer)
  assert.equal(base.parts.length, 0)
  assert.deepEqual(
    scene.parts.map((b) => [b.id, b.pos, b.state.facing]),
    [
      ['minecraft:stone', [8, 0, 8], undefined],
      ['minecraft:observer', [8, 1, 8], 'down'],
      ['minecraft:repeater', [8, 2, 8], 'west'],
    ],
  )
  await open(lens)
  await count(3)
  const exported = await save('导出投影 .litematic')
  const decoded = decode(exported.buffer, exported.name)
  const states = (data) => data.parts.map((b) => [b.id, b.pos, { ...b.state }])
  assert.deepEqual(states(decoded), states(scene))
  console.log(
    'PASS hotbar, pick block, inventory, facing override, view switch and both file formats',
  )
  // Use an independent page for the reverse transition. Chromium rate-limits
  // repeated pointer locks within one document.
  await p.reload()
  await idle()
  const stone = { kind: 'block', pos: [1, 0, 1], id: 'minecraft:stone', state: {} }
  const file = fixture({ name: 'reach', max: [2, 1, 2], parts: [stone] })
  await open(file)
  await click('正视')
  await click('漫游')
  await locked()
  await release()
  await click('编辑')
  await resume()
  await count(0)
  await look(/石头 · 1, 0, 1 → 石头 1, 0, 2/)
  await key('3')
  await look(/1, 0, 2 · 南/)
  await tap('right')
  await count(1)
  await p.keyboard.down('s')
  try {
    await look(/准星范围 5 格/)
  } finally {
    await p.keyboard.up('s')
  }
  await tap()
  await tap('right')
  await count(1)
  await release()
  const wall = await save('保存编辑副本 .lens')
  const attached = (await decodeRecording(wall.buffer)).scene.parts[1]
  assert.equal(attached.state.face, 'wall')
  assert.equal(attached.state.facing, 'south')
  await click('完成编辑')
  assert.equal(await p.locator('.reticle').count(), 1)
  await click('返回')
  console.log('PASS enter edit from flight, wall attachments and reach limit')

  await open(file)
  await click('编辑')
  await click('俯视')
  await p.evaluate(() => {
    HTMLCanvasElement.prototype.requestPointerLock = () => Promise.reject(new Error('disabled'))
  })
  await key('f')
  await p.getByText(/拖动环视 · 单击编辑/).waitFor()
  await look(/1, 1, 1/)
  await canvas.hover()
  await p.mouse.down()
  const { x, y, width, height } = await canvas.boundingBox()
  await p.mouse.move(x + width / 2 + 15, y + height / 2 + 6, { steps: 3 })
  await p.mouse.up()
  await count(0)
  await canvas.click({ button: 'right' })
  await count(1)
  await key('Control+z')
  await click('单层')
  await look(/已超出单层/)
  await canvas.click({ button: 'right' })
  await count(0)
  await click('单层')
  await click('选区编辑')
  await canvas.click()
  await canvas.click()
  await key('Control+c')
  await canvas.click({ button: 'right' })
  await key('Control+v')
  await count(1)
  assert.equal(await p.getByLabel('落点 Y').inputValue(), '1')
  await key('Control+z')
  await click('退出选区')
  await click('实体编辑')
  await canvas.click()
  await count(1)
  await canvas.click()
  assert.match(await p.locator('.editor [role=status]').innerText(), /已选中 矿车/)
  await count(1)
  console.log('PASS single-layer guard, selection, paste, undo and entity picking')
  await click('返回')
  await click('新建')
  p.once('dialog', async (d) => {
    assert.match(d.message(), /未保存.*新建投影/)
    await d.accept()
  })
  await click('创建并编辑')
  await idle()
  await click('正视')
  await key('f')
  await look(/石头 8, 0, 8/)
  await grid.uncheck()
  await look(/开启编辑网格/)
  await canvas.click()
  await canvas.click({ button: 'right' })
  await count(0)
  await grid.check()
  await look(/石头 8, 0, 8/)
  await p.setViewportSize({ width: 375, height: 812 })
  await frame()
  const overflow = await p.evaluate(() =>
    [...document.querySelectorAll('.views,.hotbar,.telemetry,.editor')]
      .filter((e) => {
        const { left, right } = e.getBoundingClientRect()
        return left < 0 || right > innerWidth || e.scrollWidth > e.clientWidth + 1
      })
      .map((e) => e.className),
  )
  assert.deepEqual(overflow, [])
  console.log('PASS drag fallback, click without pointer lock and narrow layout')
  const dir = process.argv[3]
  if (dir) {
    await p.setViewportSize({ width: 1366, height: 850 })
    await p.reload()
    await idle()
    if (jar) await open(jar, 1)
    for (const name of ['clock.litematic', 'MCIMG-11771.litematic']) {
      await open(join(dir, name))
      await click('编辑')
      await click('正视')
      await key('f')
      await locked()
      await look(/ → /)
      const before = await aim.innerText()
      await tap()
      await count(1)
      await key('Control+z')
      await count(0)
      await look(before)
      await locked()
      await key('f')
      await locked(false)
      console.log('PASS real schematic remove and restore', name, before)
    }
  }
  await idle()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
