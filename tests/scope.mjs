import { resetSession } from './reset.mjs'
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fixture, timingDemo, observerClocks } from './fixtures.mjs'

mkdirSync('test-output', { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 840 },
    acceptDownloads: true,
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 250))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const choose = (label, value) => page.getByLabel(label, { exact: true }).selectOption(value)
  const waitText = (selector, value) =>
    page.waitForFunction(
      ([s, t]) => document.querySelector(s)?.textContent === t,
      [selector, value],
    )
  const tick = (n) => waitText('[data-clock]', n + ' gt')
  const shot = (name, fullPage = false) =>
    page.screenshot({
      path: 'test-output/' + name + (process.argv[2] ? '' : '-simple') + '.png',
      fullPage,
    })
  const read = () => page.locator('[data-reading]').allTextContents()
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  }
  const hit = async (t) => {
    await tick(t)
    await page.locator('.breakHit').waitFor()
    await button('运行').waitFor()
    await page.waitForTimeout(150)
    assert.equal(await page.locator('[data-clock]').textContent(), t + ' gt')
    assert.match(
      await page.locator('.breakHit').textContent(),
      new RegExp('命中断点 · ' + t + ' gt'),
    )
  }
  const exportData = async () => {
    const ready = page.waitForEvent('download')
    await click('导出波形 CSV')
    const saved = await ready
    return readFileSync(await saved.path(), 'utf8').split('\r\n')
  }
  const checkWidth = async () => {
    const widths = await page.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll('article,.scope,.probeRow,.transport'),
      ]
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => [node.className, node.scrollWidth, node.clientWidth]),
    )
    assert.deepEqual(widths, [])
  }
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await idle()
  if (process.argv[2]) {
    await page.locator('input[type=file]').nth(1).setInputFiles(process.argv[2])
    await idle()
  }
  await page.locator('input[type=file]').first().setInputFiles(fixture(timingDemo()))
  await idle()
  await click('模拟')
  await click('模拟当前投影')
  await idle()
  await tick(0)
  await click('波形')
  const coord = page.getByLabel('探针坐标')
  for (const pos of ['0,1,0', '6,1,0', '6 1 2', '6，1，4']) {
    await coord.fill(pos)
    await coord.press('Enter')
  }
  await waitText('[data-reading="D"]', '0')
  await click('模拟')
  await click('开启')
  await click('按下')
  await click('开启')
  await click('波形')
  assert.deepEqual(await read(), ['15', '0', '0', '0'])
  assert.equal(await page.locator('.scopePins>div:visible').count(), 4)
  await choose('B 断点', 'rise')
  await choose('C 断点', 'change')
  await choose('D 断点', 'equal')
  await choose('D 目标信号', '15')
  await choose('模拟速度', '40')
  for (const t of [2, 4, 8, 28]) {
    await click('运行')
    await hit(t)
    assert.equal(await page.locator('.updateRow[data-stop=true]').count(), 1)
    assert.equal(await page.locator('.hitDot').count(), 1)
  }
  assert.deepEqual(await read(), ['15', '15', '0', '15'])
  await shot('wave')
  const csv = await exportData()
  assert.equal(csv.length, 30)
  assert.equal(csv[0], 'gt,A [0 1 0],B [6 1 0],C [6 1 2],D [6 1 4]')
  assert.equal(csv[1], '0,15,0,0,0')
  assert.equal(csv[2], '1,15,0,0,0')
  assert.equal(csv[3], '2,15,15,0,0')
  assert.equal(csv[5], '4,15,15,15,0')
  assert.equal(csv[9], '8,15,15,15,15')
  assert.equal(csv[29], '28,15,15,0,15')
  const rect = await page.locator('.plot').first().boundingBox()
  await page.mouse.click(rect.x + (rect.width * 4.5) / 32, rect.y + 12)
  await waitText('[data-cursor]', '4 gt')
  assert.deepEqual(await read(), ['15', '15', '15', '0'])
  assert.equal(await page.locator('[data-clock]').textContent(), '28 gt')
  assert.equal(await page.locator('.updateRow').count(), 4)
  assert.match(await page.locator('.updateRow').last().textContent(), /红石灯/)
  await shot('wave-history')
  await page.locator('.updateRow').last().click()
  await page.locator('[data-level="0"]').waitFor()
  assert.deepEqual(await read(), ['15', '15', '15', '0'])
  await click('回到实时')
  assert.deepEqual(await read(), ['15', '15', '0', '15'])
  await click('重置视角')
  await click('波形')
  await choose('波形窗口', '256')
  await checkWidth()
  await page.setViewportSize({ width: 820, height: 660 })
  await checkWidth()
  await shot('wave-medium')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(200)
  await checkWidth()
  await shot('wave-mobile', true)
  await page.setViewportSize({ width: 1366, height: 840 })
  await resetSession(page)
  await tick(0)
  assert.equal(await page.getByLabel('B 断点').inputValue(), 'rise')
  assert.equal((await exportData()).length, 2)
  assert.deepEqual(await read(), ['0', '0', '0', '0'])
  await click('移除探针 D')
  await click('移除探针 A')
  assert.equal(await page.locator('.traceRow').count(), 2)
  await click('收起波形')
  assert.equal(await page.locator('.scope').count(), 0)
  await click('模拟')
  await page.locator('.inputRow button.row').first().click()
  await click('加入波形')
  await waitText('[data-reading="A"]', '0')
  await click('开启')
  await click('关闭')
  await waitText('[data-reading="A"]', '0')
  await page.locator('.plot [stroke-dasharray]').first().waitFor({ state: 'attached' })
  await click('波形')
  await choose('A 断点', 'fall')
  await click('检查探针 A')
  await page.getByLabel('脉宽').fill('1')
  await click('发送脉冲')
  await waitText('[data-level]', '15')
  // Force several user commands to be queued before the first worker response.
  await button('+2 gt').evaluate((b) => {
    b.click()
    b.click()
    b.click()
  })
  await hit(1)
  await page.locator('.breakHit').click()
  await waitText('[data-cursor]', '1 gt')
  assert.equal(await page.locator('.updateRow[data-stop=true]').count(), 1)
  await click('运行')
  await hit(2)
  await resetSession(page)
  await tick(0)
  await choose('B 断点', 'off')
  await click('运行')
  await page.waitForFunction(
    () => parseInt(document.querySelector('[data-clock]').textContent) >= 9,
  )
  await page.getByLabel('查看历史刻').press('Home')
  await waitText('[data-cursor]', '0 gt')
  await button('运行').waitFor()
  await click('回到实时')
  await click('退出模拟')
  await button('对比').waitFor()
  assert.equal(await page.locator('.scopePins,.scope').count(), 0)
  await click('模拟当前投影')
  await idle()
  await click('波形')
  assert.equal(await page.locator('.probeRow').count(), 0)
  await click('+2 gt')
  await tick(2)
  await click('退出模拟')
  const clocks = fixture(observerClocks())
  writeFileSync(resolve('test-output', clocks.name), clocks.buffer)
  await page.locator('input[type=file]').first().setInputFiles(clocks)
  await idle()
  await click('模拟')
  await click('模拟当前投影')
  await idle()
  await tick(0)
  await click('波形')
  for (const pos of ['1,3,0', '2,3,0', '1,3,3', '2,2,3']) {
    await coord.fill(pos)
    await coord.press('Enter')
  }
  await waitText('[data-reading="D"]', '0')
  await click('模拟')
  await page
    .locator('.inputRow')
    .filter({ hasText: '1, 3, 0' })
    .getByRole('button', { name: '触发', exact: true })
    .click()
  await click('开启')
  await click('波形')
  for (let t = 2; t <= 24; t += 2) {
    await click('+2 gt')
    await tick(t)
  }
  const samples = await exportData()
  assert.equal(samples.length, 26)
  for (let t = 0; t <= 24; t++) {
    const hand = t % 6 < 2 ? [0, 0] : t % 6 < 4 ? [15, 0] : [0, 15]
    const pushed = t < 3 ? [0, 0] : (t - 3) % 4 < 2 ? [15, 0] : [0, 15]
    assert.equal(samples[t + 1], [t, ...hand, ...pushed].join(','))
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS offline scope, breakpoints at 2/4/8/28 gt, history, CSV, queued steps, pinning, reset, small screens, 6/4 gt observer clocks',
  )
} finally {
  await browser.close()
}
