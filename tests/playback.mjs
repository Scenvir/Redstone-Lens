import { resetSession } from './reset.mjs'
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fixture, timingDemo } from './fixtures.mjs'
mkdirSync('test-output', { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 200))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const shot = (name) => page.screenshot({ path: 'test-output/sim-' + name + '.png' })
  const tick = (n) =>
    page.waitForFunction((n) => document.querySelector('[data-clock]')?.textContent === n + ' gt', n)
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  }
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await idle()
  const [jar, file] = process.argv.slice(2)
  const input = async (i, path) => {
    await page.locator('input[type=file]').nth(i).setInputFiles(path)
    await idle()
  }
  if (jar) await input(1, jar)
  await input(0, fixture(timingDemo()))
  const original = await page.locator('.filename').innerText()
  await click('模拟')
  assert.equal(await page.getByText(/体验延[时迟]电路/).count(), 0)
  await click('模拟当前投影')
  await idle()
  await tick(0)
  await page.getByText('已暂停', { exact: false }).waitFor()
  const image = async () =>
    Buffer.from(await page.locator('canvas').evaluate((c) => c.toDataURL().split(',')[1]), 'base64')
  const off = await image()
  await click('开启')
  await click('按下')
  await click('开启')
  await click('+1 gt')
  await tick(1)
  await shot('inputs')
  const t1 = await image()
  assert(!t1.equals(off))
  await click('+1 gt')
  await tick(2)
  const t2 = await image()
  assert(!t2.equals(t1))
  await click('+2 gt')
  await tick(4)
  const t4 = await image()
  assert(!t4.equals(t2))
  await shot('timing')
  await click('+2 gt')
  await tick(6)
  await click('+2 gt')
  await tick(8)
  assert(!(await image()).equals(t4))
  await resetSession(page)
  await tick(0)
  assert((await image()).equals(off), 'reset should restore the original pixels')
  await page.locator('.inputRow button.row').first().click()
  const box = await page.locator('canvas').boundingBox()
  // Focus targets the block center. The lever base is near the floor.
  const toggle = () =>
    page.mouse.click(box.x + box.width / 2, box.y + box.height / 2 + 35, { button: 'right' })
  await toggle()
  await page.locator('[data-level="15"]').waitFor()
  await toggle()
  await page.locator('[data-level="0"]').waitFor()
  await click('发送脉冲')
  await page.locator('[data-level="15"]').waitFor()
  await shot('probe')
  await page.selectOption('[aria-label="模拟速度"]', '20')
  await click('运行')
  await page.waitForFunction(() => parseInt(document.querySelector('[data-clock]').textContent) >= 10)
  await click('暂停')
  await page.locator('[data-level="0"]').waitFor()
  await page.waitForTimeout(150)
  const frozen = await page.locator('[data-clock]').innerText()
  await page.waitForTimeout(240)
  assert.equal(await page.locator('[data-clock]').innerText(), frozen)
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('small')
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.setViewportSize({ width: 1366, height: 840 })
  await click('退出模拟')
  assert.equal(await page.locator('.filename').innerText(), original)
  if (file) await input(0, file)
  const stats = await page.locator('.stats').innerText()
  await click('模拟')
  await click('模拟当前投影')
  await idle()
  await click('+2 gt')
  await tick(2)
  await shot('real')
  if (process.env.PROFILE) {
    const rows = page.locator('.inputRow:not(.pistonRow,.budRow)')
    const channels = Math.min(8, await rows.count())
    for (let i = 0; i < channels; i++) {
      await rows.nth(i).locator('button.row').click()
      await click('加入波形')
      await click('模拟')
    }
    if (channels === 8 && (await rows.count()) > 8) {
      await rows.nth(8).locator('button.row').click()
      assert(await page.getByRole('button', { name: '探针已满' }).isDisabled())
      await click('模拟')
    }
    await click('重置视角')
    if (channels) {
      await rows.first().locator('.switchInput').click()
      await click('波形')
      assert.equal(await page.locator('.probeRow').count(), channels)
      await page.selectOption('[aria-label="波形窗口"]', '256')
    }
    await page.selectOption('[aria-label="模拟速度"]', '20')
    await click('运行')
    const start = Date.now()
    const ticks = await page.evaluate(async () => {
      const read = () => parseInt(document.querySelector('[data-clock]').textContent)
      const init = read()
      await new Promise((r) => setTimeout(r, 5000))
      return read() - init
    })
    console.log('20 TPS target, probes / elapsed ms / ticks', channels, Date.now() - start, ticks)
    await click('暂停')
    if (channels) {
      assert.equal(await page.locator('.traceRow').count(), channels)
      const rects = await page
        .locator('.scopePins .probeId:visible')
        .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()))
      assert.equal(rects.length, channels)
      for (const [i, a] of rects.entries())
        for (const b of rects.slice(i + 1))
          assert(
            a.left > b.right || b.left > a.right || a.top > b.bottom || b.top > a.bottom,
            'probe labels overlap',
          )
      assert(
        await page.locator('.traces').evaluate((n) => n.scrollHeight <= n.clientHeight + 1),
        'all eight rows fit',
      )
      await shot('profile')
    }
  }
  await resetSession(page)
  await tick(0)
  await click('退出模拟')
  assert.equal(await page.locator('.stats').innerText(), stats)
  assert.deepEqual(errors, [])
  console.log(
    'PASS offline worker, inputs, delay, reset, pulse, run, pause, exit, mobile',
    stats.replaceAll('\n', ' '),
  )
} finally {
  await browser.close()
}
