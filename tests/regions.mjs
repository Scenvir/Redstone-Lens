// Exercise the shipped HTML offline. Pass a 320FTL original for a second, large run.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { regions, stackedRegions } from './region-fixture.mjs'
import { demoBytes, demoName } from './region-demo.mjs'
import { decode } from '../src/litematic.ts'
import { decodeRecording } from '../src/recording.ts'
import { overlappingBlocks } from '../src/editing.ts'
const real = process.argv[2]
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: process.env.LENS_GPU ? [] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  const errors = []
  p.setDefaultTimeout(real ? 90000 : 12000)
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const button = (name, scope = p) => scope.getByRole('button', { name, exact: true }).first()
  const click = (name, scope) => button(name, scope).click()
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const download = async (name) => {
    const ready = p.waitForEvent('download')
    await click(name)
    const buffer = readFileSync(await (await ready).path())
    await idle()
    return buffer
  }
  const row = (name) => p.locator('[data-region="' + name + '"]')
  const panel = p.locator('details.regions')
  const toggle = () => panel.locator(':scope > summary').click()
  const status = async (re) =>
    assert.match(await p.locator('.editor [role=status]').innerText(), re)
  const open = async (file) => {
    await p.locator('input[type=file]').first().setInputFiles(file)
    await idle()
  }
  const fit = async () => {
    assert.equal(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
  }
  const noOverlap = (s) => assert.equal(overlappingBlocks(s.parts).size, 0)
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  const file = regions()
  await open(file)
  await click('检查')
  await click('查看投影分区')
  await row('空分区').waitFor()
  assert.equal(await panel.locator('.regionRow').count(), 3)
  assert.match(await row('乙').innerText(), /7 × 2 × 2 · 方块 4 · 实体 2/)
  assert.match(await row('乙').innerText(), /\(1, 0, 0\) 至 \(7, 1, 1\)/)
  assert.match(await row('空分区').innerText(), /方块 0 · 实体 0/)
  assert.match(await panel.innerText(), /内容相同 2 格 · 冲突 1 格/)
  await p.getByLabel('显示分区边框').uncheck()
  await p.getByLabel('标出重叠位置').uncheck()
  // Compare rendered canvas bytes in memory, without writing any screenshots.
  const pixels = async () =>
    Buffer.from(
      await p.locator('#stage canvas').evaluate(async (canvas) => {
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
        return canvas.toDataURL().split(',')[1]
      }),
      'base64',
    )
  const full = await pixels()
  await click('单独查看', row('空分区'))
  await p.getByText('正在单独查看「空分区」').waitFor()
  assert.equal(await panel.locator('.overlapList').count(), 0)
  assert.ok(!(await pixels()).equals(full))
  assert.equal(await p.locator('.stats strong').first().innerText(), '8')
  await click('显示全部分区')
  assert.ok((await pixels()).equals(full))
  await click('定位分区', row('乙'))
  await click('单独查看', row('乙'))
  await p.getByText('正在单独查看「乙」').waitFor()
  await click('检查')
  await click('图层')
  assert.equal(await button('显示全部分区').count(), 0)
  await click('定位重叠格')
  await click('下一个', panel)
  assert.match(await panel.innerText(), /2 \/ 3/)
  await click('上一个', panel)
  await fit()
  await p.setViewportSize({ width: 390, height: 844 })
  await fit()
  await p.setViewportSize({ width: 1366, height: 900 })
  await click('编辑')
  await toggle()
  await click('合并全部相同重叠格')
  await status(/已合并 2 个相同重叠格 · 1 步/)
  assert.ok(await button('仅保留所选分区的方块').isDisabled())
  const second = panel.locator('.regionSource').nth(1)
  await second.locator('summary').click()
  await second.locator('pre').waitFor()
  assert.match(await second.locator('pre').innerText(), /9 \(Int\)/)
  await second.locator('input').check()
  await click('仅保留所选分区的方块')
  await status(/保留「乙」/)
  await click('撤销')
  await panel.locator('.overlapList').waitFor()
  await click('重做')
  assert.equal(await panel.locator('.overlapList').count(), 0)
  const result = decode(await download('导出投影 .litematic'), file.name)
  noOverlap(result)
  assert.equal(result.parts.find((b) => b.pos.join() === '3,0,0').items[0].count, 9)
  await click('按边界选区', row('甲'))
  await p.locator('.selectionPanel').waitFor()
  await status(/按分区边界/)
  const follow = p.getByLabel('实体随选区变换')
  assert.ok(await follow.isChecked())
  assert.match(await p.locator('.selectionInfo').innerText(), /4 个方块、4 个实体/)
  await follow.uncheck()
  await p.getByLabel('选区旋转').selectOption('1')
  await click('原位变换')
  await status(/已原位变换 4 个方块 · 1 步/)
  await click('撤销')
  await follow.check()
  await p.getByLabel('选区旋转').selectOption('1')
  await click('原位变换')
  await status(/已原位变换 4 个方块、4 个实体 · 1 步/)
  const saved = await download('保存编辑副本 .lens')
  const { scene, record } = await decodeRecording(saved)
  noOverlap(scene)
  assert.deepEqual(
    record.edits.map((e) => e.op),
    ['deduplicate', 'resolve', 'move'],
  )
  assert.equal(record.edits[2].entities, true)
  assert.equal(record.edits[2].order, 'source')
  const cart = (s) => s.parts.find((p) => p.id === 'minecraft:chest_minecart')
  assert.deepEqual(cart(scene).pos, [1.25, 1, 0.25])
  await open({ name: 'regions.lens', mimeType: file.mimeType, buffer: saved })
  await click('撤销')
  assert.deepEqual(
    cart(decode(await download('导出投影 .litematic'), file.name)).pos,
    [0.25, 1, 0.75],
  )
  await click('撤销')
  await click('撤销')
  assert.ok((await download('导出投影 .litematic')).equals(file.buffer))
  console.log(
    'PASS: isolate, focus, restore, narrow screen, merge, inventory conflict, selection, undo and export',
  )
  await open({ name: demoName, mimeType: file.mimeType, buffer: demoBytes })
  await click('图层')
  await row('A · 浅蓝平台').waitFor()
  assert.match(await panel.innerText(), /内容相同 1 格 · 冲突 1 格/)
  const left = row('A · 浅蓝平台'),
    right = row('B · 橙色平台')
  await click('俯视')
  await p.getByLabel('显示分区边框').uncheck()
  await p.getByLabel('标出重叠位置').uncheck()
  const canvas = p.locator('#stage canvas')
  // Look through the transparent canvas at two points on the same wire.
  // Hidden, faded and normal regions must be observably different.
  const sample = async () =>
    canvas.evaluate(async (c) => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      const gl = c.getContext('webgl2')
      const read = (fraction) => {
        const a = new Uint8Array(4)
        gl.readPixels(
          Math.floor(fraction * c.width),
          Math.floor(c.height / 2),
          1,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          a,
        )
        return Array.from(a)
      }
      return [read(0.33), read(0.67), gl.getError()]
    })
  const fullDemo = await sample()
  assert.equal(fullDemo[0][3], 255)
  assert.equal(fullDemo[1][3], 255)
  await click('突出显示', left)
  const dim = await sample()
  assert.deepEqual(dim[0], fullDemo[0])
  assert.ok(Math.abs(dim[1][3] - 61) <= 1, JSON.stringify(dim))
  const slide = p.getByLabel('其他分区不透明度')
  await slide.fill('55')
  const stronger = await sample()
  assert.deepEqual(stronger[0], fullDemo[0])
  assert.ok(Math.abs(stronger[1][3] - 140) <= 1)
  assert.equal(stronger[2], 0)
  // Force a recoverable driver reset in this disposable page only. When the
  // restored context reuses the same camera, the old offscreen image is gone.
  const restored = await canvas.evaluate(async (canvas) => {
    const gl = canvas.getContext('webgl2')
    const ext = gl.getExtension('WEBGL_lose_context')
    if (!ext) return false
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('WebGL did not restore')), 10000)
      canvas.addEventListener(
        'webglcontextlost',
        (e) => {
          e.preventDefault()
          setTimeout(() => ext.restoreContext(), 100)
        },
        { once: true },
      )
      canvas.addEventListener(
        'webglcontextrestored',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true },
      )
      ext.loseContext()
    })
    return true
  })
  if (restored) {
    assert.deepEqual(await sample(), stronger)
    console.log(
      'PASS: restored a lost WebGL context with the same foreground and background pixels',
    )
  }
  const rect = await canvas.boundingBox()
  await canvas.click({ position: { x: rect.width * 0.67, y: rect.height / 2 } })
  assert.ok(await slide.isVisible())
  await click('导出')
  assert.ok((await download('导出投影 .litematic')).equals(demoBytes))
  await click('突出显示', right)
  const otherSide = await sample()
  assert.deepEqual(otherSide[1], fullDemo[1])
  assert.ok(Math.abs(otherSide[0][3] - 140) <= 1)
  await click('单独查看', right)
  assert.equal((await sample())[0][3], 0)
  await click('显示全部分区')
  assert.deepEqual(await sample(), fullDemo)
  await click('定位分区', left)
  const zoomed = await pixels()
  await click('突出显示', right)
  await click('显示全部分区')
  assert.ok(zoomed.equals(await pixels()), 'camera moved while inspecting another region')
  await click('突出显示', right)
  await p.getByLabel('玻璃透明度', { exact: true }).fill('100')
  const glassOff = await pixels()
  await click('恢复默认玻璃透明度')
  assert.ok(!glassOff.equals(await pixels()), 'background glass must redraw')
  await click('单层')
  await click('全部')
  await p.setViewportSize({ width: 390, height: 844 })
  await fit()
  await p.setViewportSize({ width: 1366, height: 900 })
  await toggle()
  await toggle()
  assert.equal(await slide.count(), 0)
  await click('突出显示', left)
  await p.keyboard.press('f')
  await p.locator('.reticle').waitFor()
  await p.keyboard.press('Escape')
  await p.keyboard.press('f')
  await p.locator('.reticle').waitFor({ state: 'hidden' })
  await idle()
  await click('编辑')
  await toggle()
  await click('合并全部相同重叠格')
  await panel.locator('input[name=keepRegion]').nth(1).check()
  await click('仅保留所选分区的方块')
  const demo = await decodeRecording(await download('保存编辑副本 .lens'))
  assert.equal(demo.scene.parts.length, 60)
  assert.equal(demo.scene.parts.find((p) => p.id.endsWith('chest')).items[0].count, 9)
  await click('完成并模拟')
  await idle()
  await p.locator('[data-clock]').filter({ hasText: '0 gt' }).waitFor()
  await click('退出模拟')
  await idle()
  console.log('PASS: packaged schematic, resolve and simulate both regions')
  await open(stackedRegions())
  await click('图层')
  await click('俯视')
  await p.getByLabel('显示分区边框').uncheck()
  const roofs = await sample()
  await click('单独查看', row('地板'))
  const floor = await sample()
  assert.equal(floor[0][3], 255)
  assert.notDeepEqual(roofs[0], floor[0])
  assert.equal(floor[1][3], 0)
  await click('突出显示', row('地板'))
  for (const value of [5, 65]) {
    await slide.fill(String(value))
    const through = await sample()
    assert.deepEqual(through[0], floor[0], 'roofs dimmed the selected floor')
    assert.ok(Math.abs(through[1][3] - (255 * value) / 100) <= 1, 'stacked opacity')
    assert.equal(through[2], 0)
  }
  const bounds = await canvas.boundingBox()
  await canvas.click({ position: { x: bounds.width * 0.33, y: bounds.height / 2 } })
  await p.getByText('minecraft:diamond_block', { exact: true }).first().waitFor()
  console.log('PASS: three roofs stay faint and the underlying diamond floor is pickable')
  if (real) {
    await open(real)
    await click('检查')
    await click('查看投影分区')
    assert.match(await panel.innerText(), /内容相同 1785 格 · 冲突 0 格/)
    await click('突出显示', row('320FTL-BED-A'))
    await p.getByText('正在突出显示「320FTL-BED-A」').waitFor()
    await slide.fill('34')
    await idle()
    await click('单独查看', row('320FTL-BED-B'))
    await p.getByText('正在单独查看「320FTL-BED-B」').waitFor()
    await click('编辑')
    await toggle()
    await click('合并全部相同重叠格')
    await status(/已合并 1785/)
    const { scene, record } = await decodeRecording(await download('保存编辑副本 .lens'))
    assert.deepEqual(record.edits, [{ op: 'deduplicate' }])
    noOverlap(scene)
    assert.equal(scene.parts.length, 131806)
    await click('撤销')
    assert.ok((await download('导出投影 .litematic')).equals(readFileSync(real)))
    console.log('PASS: 320FTL both regions, 1785 duplicate cells, 131806 parts, original restored')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
