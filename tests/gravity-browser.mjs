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
  const sand = page.locator('article button.row').filter({ hasText: '下落方块' })
  await page.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await page.locator('.overlay').waitFor({ state: 'hidden' })
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles(fileURLToPath(new URL('../dist/Sand-Cannon.lens', import.meta.url)))
  await tick(79)
  await click('实体')
  await sand.click()
  await page.locator('[data-falling="sand"]').waitFor()
  assert.match(await page.locator('[data-body-pos]').innerText(), /3.636/)
  await click('下一个事件')
  await tick(80)
  assert.match(await page.locator('[data-body-pos]').innerText(), /3.744/)
  await click('模拟')
  assert.match(await page.locator('[data-blasts="1"]').innerText(), /实体受冲击 2 次/)
  await seek(85)
  await page.waitForTimeout(250)
  await page.screenshot({ path: 'test-output/sand-cannon.png' })
  await seek(95)
  await click('实体')
  assert.equal(await sand.count(), 0)
  await click('上一个事件')
  await sand.waitFor()
  await click('下一个事件')
  await tick(95)
  await seek(108)
  await click('模拟')
  await page.locator('[data-blasts="2"]').waitFor()
  await click('回到开头')
  await tick(0)
  await seek(79)
  await click('实体')
  await sand.click()
  assert.match(await page.locator('[data-body-pos]').innerText(), /3.636/)
  assert.deepEqual(errors, [])
  console.log('PASS cannon inspection, next/previous event, landing, two blasts and rewind')
} finally {
  await browser.close()
}
