// Use real saved records. Pass a legacy simulation followed by a current one.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { decodeRecording, lensVersion } from '../src/recording.ts'
const [legacy, current] = process.argv.slice(2)
assert.ok(legacy && current)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1280, height: 840 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  const note = p.locator('[data-record-version]')
  for (const file of [legacy, current]) {
    const { record, version } = await decodeRecording(readFileSync(file))
    assert.equal(version === lensVersion, file === current)
    await p.locator('input[type=file]').first().setInputFiles(file)
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    await p.waitForFunction(
      (t) =>
        document.querySelector('[data-clock]')?.textContent === t + ' gt' &&
        document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
      record.tick,
    )
    await p.getByRole('button', { name: '模拟', exact: true }).first().click()
    if (file === legacy) {
      assert.equal(await note.getAttribute('data-record-version'), version)
      assert.ok((await note.innerText()).includes('v' + lensVersion))
    } else assert.equal(await note.count(), 0)
    assert.equal(await p.locator('[role=alert]').count(), 0)
    assert.deepEqual(errors, [])
    console.log('PASS saved in', version, 'at', record.tick, 'gt')
  }
} finally {
  await browser.close()
}
