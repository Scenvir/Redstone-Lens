import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { Lens } from '../dist/lens.mjs'
import { blastDemo, fixture } from './fixtures.mjs'
import { unzipSync } from 'fflate'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 900 }, offline: true })
  p.setDefaultTimeout(12000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const button = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const tick = (n) =>
    p.waitForFunction((t) => document.querySelector('[data-clock]')?.textContent === t + ' gt', n)
  async function idle() {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  async function upload(file, index = 0) {
    await p.locator('input[type=file]').nth(index).setInputFiles(file)
    await idle()
  }
  async function fresh() {
    await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
    await idle()
  }
  async function download(name) {
    const saved = p.waitForEvent('download')
    await click(name)
    const file = await saved
    return readFileSync(await file.path())
  }
  await fresh()
  await upload(resolve('dist/Sand-Cannon.lens'))
  await tick(79)
  await p.getByText('多种子实验', { exact: true }).click()
  await p.getByLabel('样本数').fill('513')
  assert.ok(await button('开始实验').isDisabled())
  await p.getByLabel('样本数').fill('32')
  await p.getByLabel('实验条件').selectOption('clear')
  await p.getByLabel('起点 X,Y,Z').fill('6,1,7')
  await click('开始实验')
  const report = p.locator('[data-seed-results="32"]')
  await report.waitFor()
  assert.match(await report.innerText(), /满足条件 16\/32/)
  await tick(79)
  await p.getByLabel('爆坑高度').selectOption({ label: 'Y = 1' })
  const map = report.locator('.damageMap')
  await map.scrollIntoViewIfNeeded()
  await p.screenshot({ path: 'test-output/seed-scan.png' })
  assert.ok((await map.locator('rect').count()) > 4)
  await map.locator('rect').nth(1).click()
  assert.match((await download('坐标 CSV')).toString(), /16,1,2,19,32/)
  assert.match((await download('结果 CSV')).toString(), /2654435761,112,2,44,1,1,6,1,7/)
  await click('实体')
  await click('模拟')
  await report.waitFor()
  await p.getByLabel('仅未满足').check()
  assert.equal(await p.locator('[data-trial]').count(), 16)
  const sample = await Lens.from(await download('另存 .lens'))
  assert.equal(sample.tick, 112)
  assert.equal(sample.at(6, 1, 7).id, 'sand')
  assert.equal(sample.info().seed, 2654435761)
  await tick(79)
  await p.getByLabel('检查刻 (gt)').fill('100000')
  await click('开始实验')
  await p.getByRole('button', { name: /停止实验/ }).click()
  await click('下一个事件')
  await tick(80)
  console.log('PASS seed sampling, heat map, CSV, failure recording, cancellation and live cursor')
  await fresh()
  await upload(fixture(blastDemo()))
  await click('模拟')
  await p.getByLabel('模拟爆炸破坏').check()
  const option = p.getByLabel('破坏不生成掉落物', { exact: true })
  assert.equal(await option.isChecked(), false)
  await option.check()
  await p.getByLabel('模拟种子', { exact: true }).fill('0')
  await click('模拟当前投影')
  await tick(0)
  await p.locator('.inputRow .switchInput').first().click()
  await p.getByLabel('步进刻数').fill('80')
  await click('步进')
  await tick(80)
  const suppressed = await download('保存模拟记录 .lens')
  const quiet = await Lens.from(suppressed)
  assert.equal(quiet.info().noDrops, true)
  assert.equal(quiet.entities().filter((e) => e.item).length, 0)
  const normal = await Lens.from(suppressed, { noDrops: false })
  assert.ok(normal.entities().some((e) => e.item))
  assert.deepEqual(quiet.info().blasts, normal.info().blasts)
  await upload({ name: 'quiet.lens', mimeType: 'application/octet-stream', buffer: suppressed })
  await tick(80)
  await p.getByText(/破坏不生成掉落物 · 含容器内的物品/).waitFor()
  console.log('PASS noDrops saved, reopened and overridden without losing TNT damage')
  // Observe the decoded bitmap actually painted by the drop sprite. Use
  // local jars only and never persist their texture bytes or screenshots.
  for (const path of process.argv.slice(2)) {
    await fresh()
    const png = unzipSync(readFileSync(path), {
      filter: (f) => f.name === 'assets/minecraft/textures/item/redstone.png',
    })
    const bytes = Object.values(png)[0]
    assert.ok(bytes)
    await p.evaluate(
      (expected) => {
        const decode = window.createImageBitmap.bind(window)
        const original = CanvasRenderingContext2D.prototype.drawImage
        const icons = new WeakSet()
        window.drawnDust = 0
        window.createImageBitmap = async (source, ...args) => {
          const bitmap = await decode(source, ...args)
          if (source instanceof Blob && source.size === expected.length && bitmap.width === 64) {
            const input = new Uint8Array(await source.arrayBuffer())
            if (input.every((v, i) => v === expected[i])) icons.add(bitmap)
          }
          return bitmap
        }
        CanvasRenderingContext2D.prototype.drawImage = function (img, ...args) {
          if (icons.has(img)) window.drawnDust++
          return original.call(this, img, ...args)
        }
      },
      [...bytes],
    )
    await upload(resolve(path), 1)
    await upload(resolve('dist/Break-Recover.lens'))
    await tick(0)
    assert.equal(await p.evaluate(() => window.drawnDust), 0)
    await p.getByLabel('目标游戏刻').fill('5')
    await click('跳转')
    await tick(5)
    await p.waitForFunction(() => window.drawnDust > 0)
    console.log('PASS vanilla redstone bitmap on newly washed dust from', path)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
