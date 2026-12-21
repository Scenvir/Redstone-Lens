// Run after generating test-output/{stone,concrete} with the matching scripts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 890 }, offline: true })
  page.setDefaultTimeout(16000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const tick = (t) =>
    page.waitForFunction(
      (t) => document.querySelector('[data-clock]')?.textContent === t + ' gt',
      t,
    )
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const view = () => page.locator('canvas').first().screenshot({ animations: 'disabled' })
  const seek = async (t) => {
    await page.getByLabel('目标游戏刻').fill(String(t))
    await click('跳转')
    await tick(t)
  }
  const open = async (name, t) => {
    await page.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles(
        fileURLToPath(new URL('../test-output/' + name + '.lens', import.meta.url)),
      )
    await tick(t)
    await click('材料')
    await page.getByRole('heading', { name: /当前方块/ }).waitFor()
  }
  const counts = async (expected, heading = '当前方块') => {
    const actual = await page
      .locator('article section')
      .filter({ hasText: heading })
      .locator('button.row[title]')
      .evaluateAll((rows) =>
        Object.fromEntries(
          rows.map((row) => [row.title, Number(row.querySelector('b').innerText)]),
        ),
      )
    for (const [id, n] of Object.entries(expected))
      assert.equal(
        actual['minecraft:' + id] ?? 0,
        n,
        id + ' at ' + (await page.locator('[data-clock]').innerText()),
      )
    assert.equal(await page.locator('[data-simulation-error]').count(), 0)
    return actual
  }
  const verify = async (file, t, before, after, end, final) => {
    await open(file, t)
    const start = await counts(before)
    const initialView = await view()
    await click('下一个事件')
    await tick(t + 1)
    const product = await counts(after)
    const productView = await view()
    assert.ok(!initialView.equals(productView), file + ' should show the new product')
    await seek(t)
    assert.deepEqual(await counts(before), start)
    assert.ok(initialView.equals(await view()), file + ' rewind view')
    await click('+1 gt')
    await tick(t + 1)
    assert.deepEqual(await counts(after), product)
    assert.ok(productView.equals(await view()), file + ' repeated step view')
    await seek(end)
    const atEnd = await counts(final)
    await click('导出')
    const download = page.waitForEvent('download')
    await click('方块与库存 CSV')
    const rows = readFileSync(await (await download).path(), 'utf8').split(/\r?\n/)
    const csv = Object.fromEntries(
      rows
        .filter((s) => s.startsWith('方块,'))
        .map((s) => {
          const [, id, n] = s.split(',')
          return [JSON.parse(id), Number(n)]
        }),
    )
    assert.deepEqual(csv, atEnd)
    await page.screenshot({ path: 'test-output/' + file + '.png' })
    await seek(t)
    assert.deepEqual(await counts(before), start)
    assert.ok(initialView.equals(await view()), file + ' rewind view from end')
    console.log('PASS ' + file + ' events, rewind, replay, final block counts and CSV')
  }
  await verify('stone/Stone16', 29, { stone: 16 }, { stone: 32 }, 400, { stone: 208, lava: 16 })
  for (const v of ['1.21.4', '26.4'])
    await verify(
      'concrete/Concrete-Line-' + v,
      23,
      { white_concrete: 0, red_concrete: 0 },
      { white_concrete: 1, red_concrete: 1 },
      352,
      { white_concrete: 5, red_concrete: 5, gray_concrete: 5, yellow_concrete: 5 },
    )
  if (process.argv.includes('--machines')) {
    page.setDefaultTimeout(60000)
    for (const [number, start, broken] of [
      [1, 102, 650],
      [2, 110, 495],
    ]) {
      const file = 'stone/Reden-chaibao1-' + number
      await open(file, start)
      const initial = await counts({})
      await click('模拟')
      await page.locator('[data-blasts="0"]').waitFor()
      await click('下一个事件')
      await tick(start + 1)
      const first = await page.locator('[data-blasts="1"]').innerText()
      await seek(400)
      assert.match(
        await page.locator('[data-blasts="10"]').innerText(),
        new RegExp('破坏 ' + broken + ' 格'),
      )
      await seek(start)
      await page.locator('[data-blasts="0"]').waitFor()
      await click('材料')
      assert.deepEqual(await counts({}), initial)
      await click('+1 gt')
      await tick(start + 1)
      await click('模拟')
      assert.equal(await page.locator('[data-blasts="1"]').innerText(), first)
      await page.screenshot({ path: 'test-output/' + file + '.png' })
      console.log('PASS ' + file + ' first blast, ten blasts and rewind')
    }
    await open('smelter/Liuyun-1728', 459)
    await counts({ furnace: 1728 })
    const stock = await counts({}, '容器填充物')
    const glass = stock['minecraft:glass'] ?? 0
    await page.getByLabel('目标游戏刻').fill('1200')
    await click('跳转')
    await click('取消重放')
    await tick(459)
    assert.deepEqual(await counts({}, '容器填充物'), stock)
    await click('下一个事件')
    await tick(460)
    await counts({ glass: glass + 1 }, '容器填充物')
    await page.screenshot({ path: 'test-output/smelter/Liuyun-1728.png' })
    await seek(459)
    assert.deepEqual(await counts({}, '容器填充物'), stock)
    await seek(1200)
    await counts({ furnace: 1728 })
    console.log('PASS Liuyun-1728 cancelled seek, first glass, rewind and final tick')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
