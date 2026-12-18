import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
mkdirSync('test-output', { recursive: true })
const browser = await chromium.launch({
  channel: 'chromium',
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 840 }, acceptDownloads: true })
  const errors = []
  page.on('pageerror', (e) => {
    console.log('error', e.message)
    errors.push(e.message)
  })
  page.on('console', (e) => {
    if (e.type() === 'error') {
      console.log(e.text().slice(0, 400))
      errors.push(e.text())
    }
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('network request')
  })
  page.setDefaultTimeout(12000)
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await page.waitForSelector('canvas')
  const click = async (name) => page.getByRole('button', { name, exact: true }).click()
  const shot = async (n) => {
    await page.waitForTimeout(260)
    await page.screenshot({ path: 'test-output/' + n + '.png' })
  }
  const input = async (i, file) => {
    await page.locator('input[type=file]').nth(i).setInputFiles(file)
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    const msg = await page.locator('[role=alert]').allTextContents()
    assert.equal(msg.join(), '', msg.join())
  }
  await shot('demo')
  await page.locator('article .row').first().click()
  await page.locator('.slots button').first().click()
  assert.match(await page.locator('article').innerText(), /槽 0/)
  await click('取消选择')
  await page.locator('.tools [title="容器透视"]').click()
  await shot('storage')
  await page.locator('.tools [title="容器透视"]').click()
  await click('材料')
  assert.match(await page.locator('article').innerText(), /容器填充物/)
  await click('实体')
  assert.match(await page.locator('article').innerText(), /盔甲架/)
  await click('重置视角')
  const [base, jar, second] = process.argv.slice(2)
  if (base) await input(0, base)
  if (jar) await input(1, jar)
  await shot('model')
  await click('材料')
  console.log(
    (await page.locator('.stats').innerText()).replaceAll('\n', ' '),
    await page.locator('.resource').innerText(),
  )
  await click('俯视')
  const canvas = page.locator('canvas')
  await canvas.click()
  await shot('top')
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + 200, box.y + 100)
  await page.mouse.down()
  await page.mouse.move(box.x + 300, box.y + 170, { steps: 5 })
  await page.mouse.up()
  await page.locator('[aria-label="上限"]').press('ArrowLeft')
  await click('区块网格（投影原点对齐）')
  await click('全部')
  await click('导出')
  const download = page.waitForEvent('download')
  await click('透明 PNG')
  const png = readFileSync(await (await download).path())
  assert.equal(png.readUInt32BE(16), 2048)
  await click('导出')
  const csv = page.waitForEvent('download')
  await click('方块与库存 CSV')
  assert.match(readFileSync(await (await csv).path(), 'utf8'), /库存,/)
  if (process.env.RECORD === '1') {
    await click('导出')
    const video = page.waitForEvent('download', { timeout: 90000 })
    await click('旋转视频 WebM')
    const recording = readFileSync(await (await video).path())
    assert.equal(recording.readUInt32BE(0), 0x1a45dfa3)
    assert(recording.length > 10000)
    console.log('WebM', recording.length)
  }
  if (second) {
    await input(2, second)
    console.log('changes', await page.locator('article h3').allTextContents())
    await click('仅显示差异')
    await shot('diff')
  }
  await page.setViewportSize({ width: 390, height: 820 })
  await shot('mobile')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.deepEqual(errors, [])
  console.log('PASS')
} finally {
  await browser.close()
}
