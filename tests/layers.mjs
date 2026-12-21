import { resetSession } from './reset.mjs'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync } from 'node:fs'
import { zipSync, strToU8 } from 'fflate'
mkdirSync('test-output', { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('external request')
  })
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const shot = async (name) => {
    await page.waitForTimeout(180)
    await page.screenshot({ path: 'test-output/' + name + '.png' })
  }
  async function idle() {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  }
  async function input(i, value) {
    await page.locator('input[type=file]').nth(i).setInputFiles(value)
    await idle()
  }
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await idle()
  const canvas = page.locator('canvas'),
    box = await canvas.boundingBox()
  // Compare the actual WebGL image. Clicking the canvas can change the
  // browser focus ring and DOM controls without changing the camera.
  const photo = () => canvas.evaluate((c) => c.toDataURL())
  async function drag(button) {
    await page.mouse.move(box.x + 305, box.y + 160)
    await page.mouse.down({ button })
    await page.mouse.move(box.x + 406, box.y + 240, { steps: 6 })
    await page.mouse.up({ button })
  }
  // Finish the initial WebGL draw before comparing the canvas pixels.
  await canvas.evaluate(async (c) => {
    const gl = c.getContext('webgl2')
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4))
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  })
  const a = await photo()
  await drag('right')
  assert.ok((await photo()) === a, 'Right drag moved the scene')
  await drag('middle')
  assert.ok((await photo()) !== a, 'Middle drag did not pan')
  await click('重置视角')
  const value = (name) => page.locator('[aria-label="' + name + '数值"]')
  const set = async (k, n) => {
    await value(k).fill(String(n))
    await value(k).press('Enter')
    assert.equal(await value(k).inputValue(), String(n))
  }
  await set('下限', 1)
  await set('上限', 2)
  await click('X')
  await set('上限', 6)
  await click('Z')
  await set('下限', 2)
  await click('Y')
  assert.equal(await value('下限').inputValue(), '1')
  await click('单层')
  await page.locator('.hint').click()
  await page.keyboard.press('ArrowUp')
  // The numeric editor synchronizes its draft in an effect after the layer changes.
  await page.waitForFunction(() => document.querySelector('[aria-label="下限数值"]').value === '2')
  assert.equal(await value('下限').inputValue(), '2')
  await click('全部')
  assert.equal(await value('上限').inputValue(), '3')
  await click('图层')
  await click('中继器档位、锁定与比较器模式')
  await click('红石粉强度与堆肥桶等级')
  await click('漏斗、投掷器与发射器方向')
  await shot('layers')
  await click('容器物品图标')
  await page.selectOption('select', 'minecraft:redstone')
  await click('容器信号强度')
  await shot('filtered')
  await page.reload()
  await idle()
  await page.locator('.tools [title="容器透视"]').click()
  await shot('icons')
  await click('实体')
  await page.locator('article .row').first().click()
  assert.match(await page.locator('article').innerText(), /偏航/)
  await page.keyboard.press('Escape')
  await page.locator('article .row').first().click()
  assert.equal(await page.locator('.slots button').count(), 9)
  assert.match(await page.locator('article').innerText(), /比较器输出/)
  await click('高亮上下游路径')
  await shot('routing')
  await page.keyboard.press('Escape')
  await click('重置视角')
  const [jar, schematic] = process.argv.slice(2)
  if (jar) {
    await click('材质管理')
    await page.getByLabel('记住接下来导入的材质').check()
    await input(1, jar)
    await page.reload()
    await page.getByText('本地材质', { exact: true }).waitFor()
    await idle()
    if (schematic) await input(0, schematic)
    await page.locator('.tools [title="容器透视"]').click()
    await shot('packicons')
    await click('材质管理')
    await shot('library')
    await click('移除')
    await click('切换到简化模型')
    await idle()
    await page.reload()
    await idle()
    await page.getByText('简化模型', { exact: true }).waitFor()
  }
  const fixture = zipSync({
    'assets/minecraft/blockstates/stone.json': strToU8('{}'),
    'version.json': strToU8('{"world_version":42}'),
  })
  await input(1, { name: 'fixture.jar', mimeType: 'application/zip', buffer: Buffer.from(fixture) })
  await click('材质管理')
  const waitChooser = page.waitForEvent('filechooser')
  await click('叠加资源包 ZIP')
  const chooser = await waitChooser
  await chooser.setFiles({
    name: 'test.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from(
      zipSync({
        'assets/minecraft/lang/zh_cn.json': strToU8('{"block.minecraft.dropper":"测试叠加"}'),
      }),
    ),
  })
  await idle()
  assert.match(await page.locator('article').innerText(), /测试叠加/)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('small')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  // Isolate the demo drop and give it a narrow, transparent test texture.
  await page.setViewportSize({ width: 1366, height: 840 })
  for (const [axis, n] of [
    ['X', 5],
    ['Y', 2],
    ['Z', 5],
  ]) {
    await click(axis)
    await set('下限', n)
    await set('上限', n)
  }
  await click('正视')
  await click('实体')
  await page.locator('article .row').last().click()
  await page.keyboard.press('Escape')
  const pixels = () =>
    canvas.evaluate((source) => {
      const c = document.createElement('canvas')
      c.width = source.width
      c.height = source.height
      const ctx = c.getContext('2d')
      ctx.drawImage(source, 0, 0)
      const data = ctx.getImageData(0, 0, c.width, c.height).data
      let ink = 0,
        other = 0,
        sx = 0,
        sy = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue
        if (data[i] > 200 && data[i + 1] < 20 && data[i + 2] > 200) {
          ink++
          sx += (i / 4) % c.width
          sy += Math.floor(i / 4 / c.width)
        } else other++
      }
      const r = source.getBoundingClientRect()
      return { ink, other, x: r.x + sx / (ink || 1), y: r.y + sy / (ink || 1) }
    })
  assert((await pixels()).other > 0, 'missing texture should keep the fallback')
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = c.height = 16
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#ff00ff'
    ctx.fillRect(6, 1, 4, 14)
    return c.toDataURL().split(',')[1]
  })
  await input(1, {
    name: 'drop.jar',
    mimeType: 'application/zip',
    buffer: Buffer.from(
      zipSync({
        'assets/minecraft/blockstates/stone.json': strToU8('{}'),
        'assets/minecraft/textures/item/diamond.png': Buffer.from(png, 'base64'),
      }),
    ),
  })
  const { ink, other, x, y } = await pixels()
  assert(ink > 0 && other === 0, 'textured drop must have no cube behind it')
  await page.mouse.click(x + 16, y)
  assert.equal(
    await page.locator('article code').count(),
    0,
    'transparent border should not select',
  )
  await page.mouse.click(x, y)
  assert.equal(await page.locator('article code').first().innerText(), 'minecraft:item')
  await page.keyboard.press('Escape')
  await page.mouse.wheel(0, -1500)
  await page.waitForTimeout(180)
  assert((await pixels()).ink > ink * 2, 'item should scale with the world')
  await page.mouse.wheel(0, 5000)
  await page.waitForTimeout(180)
  const small = await pixels()
  assert(small.ink > 0 && small.ink < ink, 'a distant item must survive label culling')
  // Update the same sprite at runtime, including slice exits and reset.
  await click('模拟')
  await click('模拟当前投影')
  await idle()
  await click('实体')
  await page.locator('article .row').last().click()
  await page.getByLabel('X 速度').fill('0.25')
  await click('设置速度')
  await page.locator('[data-body-state="air"]').waitFor()
  await page.keyboard.press('Escape')
  await click('正视')
  const tick = (n) =>
    page.waitForFunction(
      (n) => document.querySelector('[data-clock]')?.textContent === n + ' gt',
      n,
    )
  const origin = await pixels()
  assert(origin.ink > 0 && origin.other === 0)
  await click('+1 gt')
  await tick(1)
  const moved = await pixels()
  assert(
    moved.x > origin.x + 1 && moved.ink > 0 && moved.other === 0,
    'only the moving sprite should be visible',
  )
  await click('+2 gt')
  await tick(3)
  assert.equal((await pixels()).ink, 0, 'a drop leaving the selected X slice must disappear')
  await resetSession(page)
  await tick(0)
  assert.deepEqual(await pixels(), origin, 'reset must restore the same sprite in the slice')
  await click('退出模拟')
  await page.locator('.tools [title="显示实体"]').click()
  const hidden = await pixels()
  assert.equal(hidden.ink + hidden.other, 0)
  assert.deepEqual(errors, [])
  console.log('PASS: mouse, slices, filters, route, entities, cache, overlays and dropped items')
} finally {
  await browser.close()
}
