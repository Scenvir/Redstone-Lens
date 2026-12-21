import { resetSession } from './reset.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { fixture, logistics, pullback } from './fixtures.mjs'
const sample = fixture(logistics()),
  pistonSample = fixture(pullback()),
  jar = process.argv[2]
mkdirSync('test-output', { recursive: true })
writeFileSync('test-output/' + sample.name, sample.buffer)
writeFileSync('test-output/' + pistonSample.name, pistonSample.buffer)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } })
  page.setDefaultTimeout(8500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const sw = (pos) =>
    page.locator('.inputRow').filter({ hasText: pos }).locator('.switchInput').click()
  const clock = (n) =>
    page.waitForFunction(
      (n) => document.querySelector('[data-clock]')?.textContent === n + ' gt',
      n,
    )
  const step = async (n, by = 2) => {
    await click('+' + by + ' gt')
    await clock(n)
  }
  const summary = async (counts) =>
    assert.deepEqual(await page.locator('[data-flow] strong').allTextContents(), counts.map(String))
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  }
  const start = async () => {
    await click('模拟当前投影')
    await idle()
    await clock(0)
    await page.locator('.inputRow .switchInput:enabled').first().waitFor()
  }
  const shot = async (name) => {
    await page.waitForTimeout(130)
    await page.screenshot({
      path: 'test-output/transport-' + name + (jar ? '' : '-simple') + '.png',
    })
  }
  const goods = async (n) => {
    await click('材料')
    await page
      .locator('article h3')
      .filter({ hasText: '容器填充物' })
      .locator('b')
      .filter({ hasText: String(n) })
      .waitFor()
  }
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await idle()
  if (jar) {
    await page.locator('input[type=file]').nth(1).setInputFiles(jar)
    await idle()
  }
  await page.locator('input[type=file]').first().setInputFiles(sample)
  await idle()
  await click('模拟')
  assert(await page.getByLabel('模拟物品运输').isChecked())
  assert(await page.getByLabel('模拟实体运动').isChecked())
  await start()
  await summary([0, 0, 0])
  await sw('1, 3, 1')
  await sw('1, 1, 4')
  await step(2)
  await summary([0, 0, 0])
  await step(4)
  await summary([1, 1, 0])
  await goods(6)
  await click('实体')
  const items = page.locator('article .row')
  assert.equal(await items.count(), 1)
  assert.match(await items.first().textContent(), /钻石 × 1/)
  await items.first().click()
  await page.locator('[data-body-pos]').waitFor()
  const hi = page.getByLabel('上限数值')
  await hi.fill('2')
  await hi.press('Enter')
  await shot('drop')
  await click('全部')
  await step(6)
  await click('模拟')
  await sw('2, 1, 0')
  await step(7, 1)
  await summary([1, 1, 1])
  await click('实体')
  assert.equal(await items.count(), 0)
  await goods(7)
  await click('模拟')
  await page.locator('summary').filter({ hasText: '最近变化的容器' }).click()
  await page.locator('details .row').filter({ hasText: '2, 1, 1' }).click()
  const cool = page.locator('[data-cooldown]')
  assert.match(await cool.textContent(), /冷却 8 gt/)
  const n = () =>
    page.locator('article h3').filter({ hasText: '容器库存' }).locator('b').textContent()
  assert.equal(await n(), '1 件')
  await shot('hopper')
  for (const gt of [9, 11, 13]) await step(gt)
  assert.equal(await n(), '1 件')
  await step(15)
  assert.equal(await n(), '0 件')
  await step(17)
  await click('模拟')
  await summary([2, 1, 1])
  await shot('result')
  await resetSession(page)
  await clock(0)
  await summary([0, 0, 0])
  await goods(7)
  await click('实体')
  assert.equal(await items.count(), 0)
  await click('模拟')
  await sw('1, 3, 1')
  await step(2)
  await step(4)
  await click('实体')
  assert.equal(await items.count(), 1)
  await resetSession(page)
  await clock(0)
  assert.equal(await items.count(), 0)
  await click('退出模拟')
  await page.getByLabel('模拟实体运动').uncheck()
  await start()
  await sw('1, 3, 1')
  await sw('1, 1, 4')
  await step(2)
  await step(4)
  await summary([1, 0, 0])
  await goods(7)
  await click('退出模拟')
  await page.getByLabel('模拟物品运输').uncheck()
  await start()
  await sw('1, 1, 4')
  await step(2)
  await step(4)
  assert.equal(await page.locator('[data-flow]').count(), 0)
  await click('退出模拟')
  await goods(7)
  await page.locator('input[type=file]').first().setInputFiles(pistonSample)
  await idle()
  await click('模拟')
  await start()
  await sw('0, 1, 4')
  await sw('0, 1, 10')
  await step(2)
  await click('波形')
  for (const [index, pos] of ['1,1,2', '2,1,6', '1,1,8', '2,1,12'].entries()) {
    const field = page.getByLabel('探针坐标')
    await field.fill(pos)
    await field.press('Enter')
    await page.waitForFunction(
      ([key, value]) =>
        document.querySelector('[data-reading="' + key + '"]')?.textContent === value,
      ['ABCD'[index], '0'],
    )
  }
  // Player input queues the retraction at 1 gt. The observers respond 2 gt later.
  assert.deepEqual(await page.locator('[data-reading]').allTextContents(), ['0', '0', '0', '0'])
  await step(3, 1)
  assert.deepEqual(await page.locator('[data-reading]').allTextContents(), ['15', '15', '15', '0'])
  await shot('probes')
  await click('模拟')
  await shot('pullback')
  await click('退出模拟')
  assert.deepEqual(errors, [])
  console.log(
    'PASS offline transport',
    jar ? 'JAR' : 'simple',
    'live drop, absorption, slots, cooldown, totals, reset, disabled modes and pullback lamps 15/15/15/0',
  )
} finally {
  await browser.close()
}
