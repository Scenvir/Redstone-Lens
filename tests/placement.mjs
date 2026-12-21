import { resetSession } from './reset.mjs'
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { fixture, positionRace } from './fixtures.mjs'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).first().click()
  const xyz = (axis) => page.getByLabel('世界原点 ' + axis)
  const set = async (axis, v) => {
    const field = xyz(axis)
    await field.fill(String(v))
    await field.blur()
  }
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  }
  const upload = async () => {
    await page.locator('input[type=file]').first().setInputFiles(fixture(positionRace()))
    await idle()
  }
  const clock = (n) =>
    page.waitForFunction(
      (t) =>
        document.querySelector('[data-clock]')?.textContent === t + ' gt' &&
        document.querySelector('.timeRow')?.textContent.includes('已暂停'),
      n,
    )
  const pixels = () =>
    page
      .locator('#stage canvas')
      .first()
      .evaluate((c) => c.toDataURL())
  const grid = page.locator('.tools [title^=区块网格]')
  const first = async (y) => {
    await click('开启')
    await click('+1 gt')
    await clock(1)
    await page.locator('[data-pos="12,' + y + ',4"][data-extended=true]').waitFor()
    assert.equal(await page.locator('.pistonRow[data-extended=true]').count(), 1)
  }
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await idle()
  await upload()
  await grid.click()
  await click('图层')
  const zero = await pixels()
  await set('X', -1)
  assert.notEqual(await pixels(), zero)
  await set('X', 64)
  await set('Y', 179)
  assert.equal(await pixels(), zero)
  await click('模拟')
  assert.equal(await xyz('X').inputValue(), '64')
  assert.equal(await page.getByLabel('载入时更新全部元件').isChecked(), false)
  await page.getByLabel('载入时更新全部元件').check()
  await click('模拟当前投影')
  await idle()
  await clock(0)
  await first(6)
  await page.getByText('位置性扫描', { exact: true }).click()
  await page.getByLabel('扫描间隔').fill('23')
  await click('开始扫描')
  await page.getByText(/已比较 15\/15/).waitFor()
  await page.getByText(/Y = 202 · 首次差异 1 gt/).waitFor()
  assert.equal(await page.locator('[data-clock]').innerText(), '1 gt')
  await click('波形')
  const probe = page.getByLabel('探针坐标')
  await probe.fill('13,7,4')
  await probe.press('Enter')
  await click('检查探针 A')
  assert.equal(await page.locator('[data-world]').innerText(), '77, 186, 4')
  assert.equal(await page.locator('[data-chunk]').innerText(), '4, 0')
  assert.equal(
    await page.locator('[data-centers]').textContent(),
    '上 → 北 → 西 → 自身 → 下 → 南 → 东',
  )
  await click('模拟')
  const origin = page.locator('.placement > summary').filter({ hasText: /^世界原点/ })
  await origin.click()
  await xyz('Y').fill('2.5')
  assert(await button('应用并重置模拟').isDisabled())
  await set('Y', 202)
  await click('应用并重置模拟')
  await click('取消')
  assert.equal(await origin.innerText(), '世界原点 · 64, 179, 0')
  await click('应用并重置模拟')
  await click('清空记录并重置')
  await clock(0)
  await first(7)
  await resetSession(page)
  await clock(0)
  await first(7)
  await click('波形')
  await click('检查探针 A')
  assert.equal(await page.locator('[data-world]').innerText(), '77, 209, 4')
  assert.equal(
    await page.locator('[data-centers]').textContent(),
    '自身 → 下 → 南 → 东 → 上 → 北 → 西',
  )
  await click('退出模拟')
  assert.equal(await xyz('Y').inputValue(), '202')
  await page.setViewportSize({ width: 390, height: 844 })
  await set('X', -29999999)
  await set('Z', -17)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await upload()
  await click('模拟')
  assert.equal(await page.getByLabel('载入时更新全部元件').isChecked(), false)
  for (const k of 'XYZ') assert.equal(await xyz(k).inputValue(), '0')
  assert.deepEqual(errors, [])
  console.log(
    'PASS world origin, grid, inspector, scan, reset, probe stability, mobile and offline playback',
  )
} finally {
  await browser.close()
}
