import { chromium } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 850 } })
  p.setDefaultTimeout(9000)
  const errors = []
  p.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const press = (k) => p.keyboard.press(k)
  const button = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const open = async (file, index = 0) => {
    await p.locator('input[type=file]').nth(index).setInputFiles(file)
    await idle()
  }
  const canvas = p.locator('#stage canvas')
  const reticle = p.locator('.reticle')
  const hud = p.locator('.metrics')
  const frame = () =>
    p.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    )
  const pixels = async () => {
    await frame()
    return canvas.evaluate((c) => c.toDataURL())
  }
  const stats = async () => {
    await p.waitForTimeout(650)
    return hud.innerText()
  }
  const move = async (key) => {
    await p.keyboard.down(key)
    await p.waitForTimeout(340)
    await p.keyboard.up(key)
    await frame()
  }
  const pageURL = new URL('../dist/Redstone-Lens.html', import.meta.url).href
  await p.goto(pageURL)
  await idle()
  const file = fixture({
    name: 'flight',
    max: [2, 1, 2],
    parts: [
      {
        kind: 'block',
        id: 'minecraft:lever',
        pos: [1, 1, 1],
        state: { face: 'floor', powered: 'false', facing: 'east' },
      },
      { kind: 'block', id: 'minecraft:stone', pos: [1, 0, 1], state: {} },
    ],
  })
  await open(file)
  await click('俯视')
  await canvas.hover()
  await p.mouse.wheel(0, -135)
  const before = await pixels()
  const lower = p.getByLabel('下限数值')
  await lower.focus()
  await press('f')
  assert.equal(await reticle.count(), 0)
  await lower.blur()
  await press('f')
  await reticle.waitFor()
  await p.waitForFunction(
    () => document.pointerLockElement === document.querySelector('#stage canvas'),
  )
  console.log('PASS F locks without an extra click')
  await press('F3')
  assert.match(await stats(), /提交方块 2/)
  const start = await pixels()
  await p.keyboard.down('d')
  await p.waitForFunction(() => document.querySelector('.metrics')?.textContent.includes(' FPS'))
  await p.keyboard.up('d')
  await frame()
  assert.ok((await pixels()) !== start)
  await p.mouse.wheel(0, -120)
  await p.getByText('16 格/秒').waitFor()
  await press('f')
  assert.equal(await reticle.count(), 0)
  assert.ok((await pixels()) === before, 'restored zoom and orthographic view')
  await click('编辑')
  await press('f')
  await reticle.waitFor()
  await p.waitForFunction(() => !!document.pointerLockElement)
  await press('f')
  await reticle.waitFor({ state: 'hidden' })
  assert.equal(await reticle.count(), 0)
  await click('完成编辑')
  await click('模拟')
  await click('模拟当前投影')
  await idle()
  await button('运行').waitFor()
  await click('俯视')
  await click('漫游')
  await reticle.waitFor()
  await frame()
  await p.waitForFunction(
    () =>
      document.pointerLockElement ||
      document.querySelector('.flightHelp')?.textContent.includes('单击检查'),
  )
  const locked = await p.evaluate(() => !!document.pointerLockElement)
  assert.equal(locked, true)
  console.log('PASS button locks without an extra click')
  await p.mouse.down({ button: 'right' })
  await p.mouse.up({ button: 'right' })
  await button('关闭').waitFor()
  await p.mouse.down()
  await p.mouse.up()
  await p.locator('article code').filter({ hasText: 'minecraft:lever' }).first().waitFor()
  const old = await pixels()
  if (locked)
    await p.evaluate(() =>
      document.dispatchEvent(new MouseEvent('mousemove', { movementX: 60, movementY: 55 })),
    )
  assert.ok(!locked || (await pixels()) !== old)
  await move('Space')
  assert.equal(await p.locator('[data-clock]').innerText(), '0 gt')
  await press('Escape')
  await p.waitForFunction(() => !document.pointerLockElement)
  await p.getByLabel('鼠标灵敏度').selectOption('50')
  await canvas.click()
  await p.waitForFunction(() => !!document.pointerLockElement)
  await press('Escape')
  await p.waitForFunction(() => !document.pointerLockElement)
  assert.equal(await reticle.count(), 1)
  await click('运行')
  await p.waitForFunction(() =>
    document.querySelector('.metrics')?.textContent.match(/[1-9].* TPS/),
  )
  await click('暂停')
  console.log('Paused', await stats())
  await press('f')
  await p.reload()
  await idle()
  await open(file)
  await p.evaluate(() => {
    HTMLCanvasElement.prototype.requestPointerLock = () => Promise.reject(new Error('disabled'))
  })
  await click('漫游')
  await p.getByText(/拖动环视 · 单击检查/).waitFor()
  assert.equal(await p.getByLabel('鼠标灵敏度').inputValue(), '50')
  const orig = await pixels()
  await canvas.hover()
  await p.mouse.down()
  await p.mouse.move(580, 350, { steps: 4 })
  await p.mouse.up()
  assert.ok((await pixels()) !== orig)
  await click('返回')
  const [dir, jar] = process.argv.slice(2)
  if (jar) await open(jar, 1)
  if (dir) {
    await open(join(dir, 'clock.litematic'))
    await press('f')
    await press('F3')
    console.log('Clock', await stats())
    await open(join(dir, 'MCIMG-11771.litematic'))
    assert.equal(await reticle.count(), 0)
    await click('正视')
    await press('f')
    const range = p.getByLabel('漫游视距')
    await range.selectOption('32')
    const near = await stats()
    await range.selectOption('1000000')
    const far = await stats()
    console.log('World eater', near, far)
    const tris = (t) => Number(t.match(/三角形 (\d+)/)[1])
    assert.ok(tris(near) > 0 && tris(near) < tris(far))
    await click('返回')
    await click('模拟')
    await p.getByLabel('世界原点 Y').fill('160')
    await p.getByLabel('世界原点 Y').blur()
    await click('模拟当前投影')
    await idle()
    await button('运行').waitFor()
    await click('正视')
    await click('漫游')
    await range.selectOption('32')
    await p.getByPlaceholder('搜索拉杆、按钮或坐标').fill('3,11,268')
    await p.locator('.inputRow').filter({ hasText: '3, 11, 268' }).locator('.switchInput').click()
    // The clock already shows 0 while the worker is still preparing. Native click() ignores disabled buttons.
    await p.getByRole('button', { name: '+2 gt', exact: true, disabled: false }).evaluate((el) => {
      for (let i = 0; i < 21; i++) el.click()
    })
    await p.waitForFunction(
      () => document.querySelector('[data-clock]')?.textContent === '42 gt',
      undefined,
      { timeout: 30000 },
    )
    await click('实体')
    assert.equal(await p.locator('article h3 b').first().innerText(), '46')
    assert.equal(await range.inputValue(), '32')
    console.log('PASS 46 entities at 42 gt with 32-block far plane')
  }
  await p.setViewportSize({ width: 375, height: 740 })
  await frame()
  assert.ok(
    await p
      .locator('.views')
      .evaluate(
        (el) =>
          el.getBoundingClientRect().left >= 0 && el.getBoundingClientRect().right <= innerWidth,
      ),
  )
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 375)
  await idle()
  assert.deepEqual(errors, [])
  console.log('Flight passed')
} finally {
  await browser.close()
}
