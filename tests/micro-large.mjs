// Requires final-furnaces.mjs. Verify capture boundaries against the offline Worker.
import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { simulationEdge } from './fixtures.mjs'
import { decodeRecording, lensVersion } from '../src/recording.ts'
import { traceLimit } from '../src/micro.ts'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const stats = { lensVersion }
  const p = await browser.newPage({ viewport: { width: 1320, height: 860 } })
  p.setDefaultTimeout(90000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
  const tick = async (t) =>
    p.waitForFunction(
      (t) =>
        document.querySelector('[data-clock]')?.textContent === t + ' gt' &&
        document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
      t,
    )
  const load = async (file) => {
    await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    await p.locator('input[type=file]').first().setInputFiles(file)
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const stem = 'test-output/Furn3456DecoratedFull-' + lensVersion
  const last = JSON.parse(readFileSync(stem + '.json')).ignition.at(-1)[1]
  await load(resolve(stem + '.lens'))
  await tick(240)
  await click('波形')
  await p.getByLabel('查看历史刻').fill('200')
  await click('微时序')
  const deep = p.getByLabel('深度追踪')
  assert.ok(!(await deep.isChecked()))
  await p.locator('.microRow').filter({ hasText: '烧炼完成' }).first().waitFor()
  await deep.check()
  const cap = p.locator('.micro .simWarning').filter({ hasText: '已截取' })
  await cap.waitFor()
  stats.warning = await cap.innerText()
  assert.ok(stats.warning.includes(String(traceLimit)))
  await p.getByLabel('追踪坐标').fill(last)
  await click('应用')
  await cap.waitFor({ state: 'hidden' })
  const match = p.locator('.microRow').filter({ hasText: '烧炼完成' }).first()
  await match.click()
  stats.filtered = await p.locator('.microDetail').innerText()
  assert.ok(stats.filtered.replaceAll(' ', '').includes(last))
  assert.ok(Number(stats.filtered.match(/#(\d+)/)[1]) > traceLimit)
  await tick(240)
  const edge = simulationEdge()
  await load(edge)
  assert.ok(await p.getByRole('button', { name: '编辑', exact: true }).first().isEnabled())
  const quickSave = async (ext) => {
    const next = p.waitForEvent('download')
    await p.keyboard.press('Control+s')
    const download = await next
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.ok(download.suggestedFilename().endsWith(ext))
    return readFileSync(await download.path())
  }
  const draft = await decodeRecording(await quickSave('.lens'))
  assert.equal(draft.record.editing, true)
  assert.equal(draft.scene.parts.length, 200000)
  assert.ok(Buffer.from(draft.source).equals(edge.buffer))
  await click('模拟')
  await click('模拟当前投影')
  await tick(0)
  await p.locator('.inputRow .switchInput').click()
  await click('波形')
  await click('微时序')
  await p.locator('.microRow[data-kind=input]').first().click()
  stats.edge = await p.locator('.microDetail').innerText()
  assert.ok(stats.edge.includes('99, 19, 99'))
  await tick(0)
  await click('返回更新列表')
  await click('+2 gt')
  await tick(2)
  const bytes = await quickSave('.lens')
  const saved = await decodeRecording(bytes)
  assert.equal(saved.record.editing, undefined)
  assert.equal(saved.record.tick, 2)
  assert.equal(saved.scene.parts.length, 200000)
  await load({ name: 'edge.lens', mimeType: 'application/octet-stream', buffer: bytes })
  await tick(2)
  stats.fullSizeSave = {
    original: true,
    reopenedParts: saved.scene.parts.length,
    tick: saved.record.tick,
  }
  assert.deepEqual(errors, [])
  writeFileSync('test-output/micro-large-' + lensVersion + '.json', JSON.stringify(stats, null, 2))
  console.log('PASS', stats)
} finally {
  await browser.close()
}
