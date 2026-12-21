import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 890 }, offline: true })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const tick = (t) =>
    page.waitForFunction(
      (t) => document.querySelector('[data-clock]')?.textContent === t + ' gt',
      t,
    )
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const seek = async (t) => {
    await page.getByLabel('目标游戏刻').fill(String(t))
    await click('跳转')
    await tick(t)
  }

  await page.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await page.locator('.overlay').waitFor({ state: 'hidden' })
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(fileURLToPath(new URL('../test-output/Distance.lens', import.meta.url)))
  await tick(0)
  const probes = page.locator('.probeRow button[aria-label^="检查探针"] span > b')
  async function check(expected) {
    await probes.nth(5).waitFor()
    assert.deepEqual((await probes.allTextContents()).map(Number), expected)
  }
  await seek(8)
  await check([1, 7, 0, 1, 1, 15])
  await click('上一个事件')
  await tick(7)
  await check([1, 7, 0, 1, 1, 0])
  await click('下一个事件')
  await tick(8)
  await check([1, 7, 0, 1, 1, 15])
  await seek(11)
  await check([1, 6, 15, 1, 1, 0])
  await seek(25)
  await check([7, 7, 15, 0, 0, 15])
  await seek(4)
  await check([1, 7, 0, 1, 0, 0])
  await click('检查探针 D')
  await page.locator('.probe [data-level="1"]').waitFor()
  assert.match(await page.locator('.probe').innerText(), /支撑距离/)
  assert.deepEqual(errors, [])
  await page.screenshot({ path: 'test-output/distance.png' })
  console.log('PASS distance demo, leaf and scaffold waveforms, event rewind and probe panel')
} finally {
  await browser.close()
}
