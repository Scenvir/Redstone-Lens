import { resetSession } from './reset.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { mechanics, fixture, routes } from './fixtures.mjs'

mkdirSync('test-output', { recursive: true })
const jar = process.argv[2]
const sample = fixture(mechanics())
writeFileSync('test-output/' + sample.name, sample.buffer)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  }
  const screenshot = async (name) => {
    await page.waitForTimeout(120)
    await page.screenshot({
      path: 'test-output/mechanics-' + name + (jar ? '' : '-simple') + '.png',
    })
  }
  const tick = (n) =>
    page.waitForFunction(
      (n) => document.querySelector('[data-clock]')?.textContent === n + ' gt',
      n,
    )
  const image = () => page.locator('canvas').evaluate((c) => c.toDataURL())
  const advance = async (n) => {
    await click('运行')
    await tick(n)
    await button('运行').waitFor()
    assert.match(
      await page.locator('.breakHit').textContent(),
      new RegExp('命中断点 · ' + n + ' gt'),
    )
  }
  const read = () => page.locator('[data-reading]').allTextContents()
  const add = async (pos, tag) => {
    const field = page.getByLabel('探针坐标')
    await field.fill(pos)
    await field.press('Enter')
    await page.locator('[data-reading="' + tag + '"]').waitFor()
    await page.waitForFunction(
      (tag) => document.querySelector('[data-reading="' + tag + '"]')?.textContent === '0',
      tag,
    )
  }
  const chooseEntity = async (n) => {
    await click('实体')
    await page.locator('article .row').nth(n).click()
    await page.locator('article code').first().waitFor()
  }
  const bud = page.locator('.budRow')
  const input = (pos) => page.locator('.inputRow:not(.pistonRow,.budRow)').filter({ hasText: pos })
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await idle()
  if (jar) {
    await page.locator('input[type=file]').nth(1).setInputFiles(jar)
    await idle()
  }
  await page.locator('input[type=file]').first().setInputFiles(sample)
  await idle()
  await click('模拟')
  assert.equal(await page.getByText(/体验延[时迟]电路/).count(), 0)
  assert(await page.getByLabel('模拟实体运动').isChecked())
  await click('模拟当前投影')
  await idle()
  await tick(0)
  await bud.first().waitFor()
  assert.equal(await bud.count(), 2)
  await screenshot('overview')
  await click('波形')
  for (const [i, pos] of ['0,1,0', '1,1,0', '1,1,3', '2,1,4', '3,1,5', '4,1,9', '2,1,7'].entries())
    await add(pos, 'ABCDEFG'[i])
  const trigger = (tag, value) => page.getByLabel(tag + ' 断点').selectOption(value)
  await trigger('B', 'fall')
  await trigger('F', 'rise')
  await trigger('G', 'rise')
  await click('检查探针 A')
  const width = page.getByLabel('脉宽')
  await width.fill('')
  assert(await button('发送脉冲').isDisabled())
  await width.fill('0')
  await click('发送零刻脉冲')
  await page.locator('.breakHit').waitFor()
  await tick(0)
  assert.equal(await page.locator('.multiCount').count(), 2)
  await page.locator('.breakHit').click()
  assert.match(await page.locator('.updateRow[data-stop=true]').textContent(), /零刻吐块/)
  assert.deepEqual(await read(), Array(7).fill('0'))
  await click('重置视角')
  await screenshot('zero')
  await click('模拟')
  await input('1, 3, 3').locator('.switchInput').click()
  const qc = page.locator('[data-bud="1,1,3"]')
  await qc.waitFor()
  assert.equal(await bud.count(), 3)
  await qc.locator('button.row').click()
  await page.getByText('准连接供电 · BUD 待更新').waitFor()
  await button('更新此方块').waitFor()
  await button('通知相邻方块').waitFor()
  await click('重置视角')
  await click('模拟')
  await screenshot('bud')
  await input('0, 1, 3').locator('.switchInput').click()
  await qc.waitFor({ state: 'detached' })
  await click('+1 gt')
  await tick(1)
  assert.equal(await bud.count(), 0)
  assert.deepEqual(await read(), ['0', '0', '15', '15', '15', '0', '0'])
  await click('+2 gt')
  await tick(3)
  await click('+2 gt')
  await tick(5)
  await click('波形')
  await page.getByText('计划刻到达 · 空槽').waitFor()
  await click('图层')
  await click('运动向量')
  await click('波形')
  await advance(9)
  assert.equal((await read())[5], '15')
  await advance(10)
  assert.equal((await read())[6], '15')
  await click('+1 gt')
  await tick(11)
  await chooseEntity(2)
  await page.locator('[data-body-state="hit"]').waitFor()
  assert.match(await page.locator('[data-body-pos]').textContent(), /位置\s+6(?:\.000)? ·/)
  await chooseEntity(0)
  await page.locator('[data-body-state="ground"]').waitFor()
  const x = page.getByLabel('X 速度')
  await x.fill('5')
  assert(await button('设置速度').isDisabled())
  await x.fill('-.6')
  await page.getByLabel('Y 速度').fill('.4')
  await click('设置速度')
  await page.getByText(/速度\s+-0\.6 · 0\.4 · 0/).waitFor()
  await click('重置视角')
  await screenshot('motion')
  await click('收起波形')
  await page.waitForTimeout(150)
  const before = await image()
  await click('+2 gt')
  await tick(13)
  assert.notEqual(await image(), before)
  await page.locator('[data-body-state="air"]').waitFor()
  await screenshot('launch')
  await page.setViewportSize({ width: 390, height: 844 })
  assert(
    await page.evaluate(() =>
      ['article', '.probe', '.velocity'].every((s) => {
        const el = document.querySelector(s)
        return el.scrollWidth <= el.clientWidth + 1
      }),
    ),
  )
  await x.scrollIntoViewIfNeeded()
  await screenshot('small')
  await page.setViewportSize({ width: 1366, height: 840 })
  await resetSession(page)
  await tick(0)
  await page.locator('[data-body-state="still"]').waitFor()
  assert.match(await page.locator('[data-body-pos]').textContent(), /3\.25/)
  await click('波形')
  await page.locator('[data-reading="D"]').waitFor()
  await click('模拟')
  const waiting = page.locator('[data-bud="2,1,4"]')
  await waiting.locator('.switchInput').click()
  await waiting.waitFor({ state: 'detached' })
  await click('+1 gt')
  await tick(1)
  assert.equal((await read())[3], '15')
  await click('退出模拟')
  await page.getByLabel('模拟实体运动').uncheck()
  await click('模拟当前投影')
  await idle()
  await chooseEntity(0)
  await page.getByText('该实体保持静止。').waitFor()
  const still = await image()
  await click('+2 gt')
  await tick(2)
  assert.equal(await image(), still)
  await click('退出模拟')
  await page.getByLabel('模拟实体运动').check()
  const route = fixture(routes())
  writeFileSync('test-output/' + route.name, route.buffer)
  await page.locator('input[type=file]').first().setInputFiles(route)
  await idle()
  await click('模拟')
  await click('模拟当前投影')
  await tick(0)
  await chooseEntity(6)
  const stock = async (n) =>
    page.waitForFunction(
      (n) =>
        Number(document.querySelector('[data-cart-stock]')?.textContent.match(/\d+/)?.[0]) === n,
      n,
    )
  await stock(0)
  for (let t = 2; t <= 10; t += 2) {
    await click('+2 gt')
    await tick(t)
  }
  await stock(8)
  await chooseEntity(5)
  await page.locator('[data-body-state="rail"]').waitFor()
  assert.match(await page.locator('[data-body-pos]').textContent(), /6\.267 · 4\.063 · 5\.767/)
  await chooseEntity(3)
  await page.locator('[data-body-state="water"]').waitFor()
  assert.match(await page.locator('[data-body-pos]').textContent(), /3\.775/)
  await chooseEntity(7)
  await stock(8)
  for (let t = 12; t <= 18; t += 2) {
    await click('+2 gt')
    await tick(t)
  }
  await stock(20)
  await resetSession(page)
  await tick(0)
  await stock(0)
  await chooseEntity(6)
  await stock(0)
  await click('退出模拟')
  console.log('PASS water, corner, hopper minecart live inventory and reset')
  assert.deepEqual(errors, [])
  console.log(
    'PASS offline imported fixture, 0 gt fall, QC cascade, 4 gt event, detector 9 gt, pressure 10 gt, body controls, reset and disabled physics',
  )
} finally {
  await browser.close()
}
