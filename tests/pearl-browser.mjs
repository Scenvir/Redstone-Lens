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

  const loadShot = async (suffix = '') => {
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles(
        fileURLToPath(new URL('../dist/Pearl-Cannon' + suffix + '.lens', import.meta.url)),
      )
    await tick(79)
    await click('查看珍珠弹道')
    await page.locator('[data-pearl="0"]').waitFor()
    assert.equal(await page.locator('[data-pearl-hit]').count(), 0)
  }
  await page.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await page.locator('.overlay').waitFor({ state: 'hidden' })
  await loadShot()
  await click('下一个事件')
  await tick(80)
  await page.locator('[data-pearl="7"]').waitFor()
  assert.match(await page.locator('[data-body-velocity]').innerText(), /4\.578/)
  const boost = page.locator('[data-pearl-boost="80"]')
  assert.match(await boost.innerText(), /冲击前\s+0 · 0\.127916 · 0/)
  assert.match(await boost.innerText(), /冲击后\s+4\.578293 · 1\.502056/)
  await click('下一个事件')
  await tick(91)
  const impact = page.locator('[data-pearl-hit="91"]')
  await impact.waitFor()
  assert.match(await impact.innerText(), /方块 \(50, 15, 4\)/)
  assert.match(await impact.innerText(), /4\.099/)
  assert.match(await page.locator('[data-range]').innerText(), /45\.500/)
  await page.waitForTimeout(350)
  await page.screenshot({ path: 'test-output/pearl-cannon.png' })
  await click('回到最近冲击 · 80 gt')
  await tick(80)
  assert.equal(await impact.count(), 0)
  await click('上一个事件')
  await tick(75) // The pearl enters the bubble column, then stays in it through 79 gt.
  await page.locator('[data-pearl="0"]').waitFor()
  await click('下一个事件')
  await tick(80)
  await seek(90)
  await click('+1 gt')
  await tick(91)
  await impact.waitFor()
  await loadShot('-Miss')
  await seek(82)
  await page.locator('[data-pearl="5"]').waitFor()
  assert.match(await page.locator('[data-pearl-hit="82"]').innerText(), /方块 \(9, 0, 4\)/)
  await loadShot('-Drift')
  await seek(91)
  assert.match(await boost.innerText(), /3\.33e-5/)
  assert.match(await impact.innerText(), /方块 \(50, 13, 4\)/)
  if (process.argv.includes('--inlet')) {
    page.setDefaultTimeout(30000)
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles(fileURLToPath(new URL('../test-output/QQDT1794-Inlet.lens', import.meta.url)))
    await tick(12)
    await click('查看珍珠弹道')
    await click('+1 gt')
    await tick(13)
    assert.match(await page.locator('[data-pearl-hit="13"]').innerText(), /方块 \(35, 6, 39\)/)
    console.log('PASS QQDT1794 test inlet')
  }
  if (process.argv.includes('--player')) {
    page.setDefaultTimeout(30000)
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles(fileURLToPath(new URL('../test-output/QQDT1794-Up.lens', import.meta.url)))
    await tick(4)
    await click('查看珍珠弹道')
    const velocity = page.locator('[data-body-velocity]')
    await page.locator('[data-pearl="0"]').waitFor()
    assert.match(await velocity.innerText(), /0 · 0 · 0/)
    await seek(15)
    assert.match(await velocity.innerText(), /0 · 1 · 0/)
    await seek(0)
    assert.match(await velocity.innerText(), /1\.502/)
    await click('下一个事件')
    await tick(1)
    await seek(4)
    assert.match(await velocity.innerText(), /0 · 0 · 0/)
    await page.screenshot({ path: 'test-output/pearl-player.png' })
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles(fileURLToPath(new URL('../test-output/QQDT1794-Upper.lens', import.meta.url)))
    await tick(61)
    await click('查看珍珠弹道')
    await page.locator('[data-pearl="0"]').waitFor()
    assert.match(await velocity.innerText(), /0 · -0\.441 · 0/)
    await click('下一个事件')
    await tick(62)
    assert.match(await velocity.innerText(), /0 · 1 · 0/)
    await click('上一个事件')
    await tick(61)
    assert.match(await velocity.innerText(), /0 · -0\.441 · 0/)
    await seek(71)
    assert.match(await velocity.innerText(), /0 · 1 · 0/)
    await seek(129)
    const landing = page.locator('[data-pearl-hit="129"]')
    await landing.waitFor()
    assert.match(await landing.innerText(), /方块 \(35, 22, 40\)/)
    await seek(128)
    assert.equal(await landing.count(), 0)
    await click('下一个事件')
    await tick(129)
    await landing.waitFor()
    console.log('PASS dynamic player pearl, upper lifts, time travel and scaffolding hit')
  }
  if (process.argv.includes('--panel')) {
    page.setDefaultTimeout(30000)
    const load = async (name, at) => {
      const file = new URL('../test-output/QQDT1794-' + name + '.lens', import.meta.url)
      await page.locator('input[type=file]').first().setInputFiles(fileURLToPath(file))
      await tick(at)
    }
    await load('Panel', 59)
    await seek(172)
    await click('查看珍珠弹道')
    await click('下一个事件')
    await tick(173)
    await page.locator('[data-pearl="1"]').waitFor()
    assert.match(
      await page.locator('[data-pearl-boost="173"]').innerText(),
      /0\.602595 · 0\.549046 · -0\.602595/,
    )
    await load('Blocked', 112)
    await click('查看珍珠弹道')
    await click('下一个事件')
    await tick(113)
    await page.locator('[data-pearl="14"]').waitFor()
    await click('下一个事件')
    await tick(114)
    assert.match(await page.locator('[data-pearl-hit="114"]').innerText(), /方块 \(32, 30, 39\)/)
    await load('Flight', 112)
    await click('查看珍珠弹道')
    await click('下一个事件')
    await tick(113)
    await page.locator('[data-pearl="14"]').waitFor()
    await seek(180)
    assert.equal(await page.locator('[data-pearl-hit]').count(), 0)
    assert.match(await page.locator('[data-range]').innerText(), /445\.260/)
    await click('缩放到轨迹')
    // The teal trail must stay clear of the viewport edges, including the
    // end of this 445-block flight which starts well outside the camera.
    const extent = await page.locator('#stage canvas').evaluate((canvas) => {
      const gl = canvas.getContext('webgl2')
      const w = canvas.width,
        h = canvas.height
      const data = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data)
      let left = w,
        right = 0,
        top = h,
        bottom = 0
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 3 || Math.abs(data[i + 1] - 126) > 3 || Math.abs(data[i + 2] - 121) > 3)
          continue
        const x = (i / 4) % w,
          y = Math.floor(i / 4 / w)
        left = Math.min(left, x)
        right = Math.max(right, x)
        top = Math.min(top, y)
        bottom = Math.max(bottom, y)
      }
      return [left / w, right / w, top / h, bottom / h]
    })
    const [l, r, t, b] = extent
    assert.ok(
      l > 0.05 && r < 0.95 && t > 0.05 && b < 0.95 && Math.max(r - l, b - t) > 0.65,
      extent.join(),
    )
    await page.screenshot({ path: 'test-output/pearl-flight.png' })
    await click('立体')
    await click('回到最近冲击 · 113 gt')
    await tick(113)
    await click('上一个事件')
    await tick(112)
    await page.locator('[data-pearl="0"]').waitFor()
    assert.equal(await page.getByRole('button', { name: '缩放到轨迹' }).count(), 0)
    console.log('PASS QQDT1794 panel, blocked shot, open shot, 14 impulses and rewind')
  }
  assert.deepEqual(errors, [])
  console.log('PASS pearl cannon, event rewind, high speed, impact, miss and range')
} finally {
  await browser.close()
}
