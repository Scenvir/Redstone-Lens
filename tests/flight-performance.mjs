// Sample the shipped F3 panel. This measures the cadence of submitted frames in
// a headless browser, not display latency, GPU memory or simulation TPS.
import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { lensVersion } from '../src/recording.ts'

const root = resolve('../lens_final_test')
const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.litematic'))
const find = (re) =>
  resolve(
    root,
    files.find((f) => re.test(basename(f))),
  )
const scenes = [find(/^MIS010/), find(/^3456.*普通版/), find(/^960FTL-HyperPro\.litematic$/)]
const viewport = { width: 1280, height: 800 }
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
})
try {
  const page = await browser.newPage({ viewport })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const open = async (path, i = 0) => {
    await page.locator('input[type=file]').nth(i).setInputFiles(path)
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
    assert.deepEqual(errors, [])
  }
  await page.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  if (process.argv[2]) await open(process.argv[2], 1)
  const display = await page.locator('#stage canvas').evaluate((c) => {
    const gl = c.getContext('webgl2')
    const renderer = gl.getParameter(
      gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
    )
    return { width: c.width, height: c.height, renderer }
  })
  const report = {
    lensVersion,
    sha256: createHash('sha256').update(readFileSync('dist/Redstone-Lens.html')).digest('hex'),
    browser: browser.version(),
    viewport,
    display,
    pack: basename(process.argv[2]),
    results: [],
  }
  console.log(display)
  const panel = page.locator('.telemetry .metrics')
  for (const scene of scenes) {
    await open(scene)
    if (!(await panel.count())) await page.keyboard.press('F3')
    await panel.waitFor()
    await page.keyboard.press('f')
    await page.locator('.flightBar').waitFor()
    assert.equal(await page.getByLabel('漫游视距').inputValue(), '64')
    await panel.filter({ hasText: 'XYZ' }).waitFor()
    await panel.evaluate((el) => {
      window.readings = []
      window.collectFPS = new MutationObserver(() => window.readings.push(el.textContent))
      window.collectFPS.observe(el, { childList: true, subtree: true, characterData: true })
    })
    for (const key of ['d', 'a', 'd', 'a']) {
      await page.keyboard.down(key)
      await page.waitForTimeout(1500)
      await page.keyboard.up(key)
    }
    const readings = await page.evaluate(() => {
      window.collectFPS.disconnect()
      return window.readings
    })
    await page.keyboard.press('f')
    await page.locator('.flightBar').waitFor({ state: 'hidden' })
    const sample = readings.slice(1, -1).filter((line) => line.includes(' FPS'))
    assert.ok(sample.length >= 5, readings.join('\n'))
    assert.ok(new Set(sample.map((line) => line.split('XYZ')[1])).size >= 3)
    const nums = sample.map(parseFloat).sort((a, b) => a - b)
    const summary = {
      scene: basename(scene),
      samples: nums.length,
      min: nums[0],
      median: (nums[Math.floor(nums.length / 2)] + nums[Math.ceil(nums.length / 2) - 1]) / 2,
      max: nums.at(-1),
    }
    console.log(summary)
    report.results.push({ ...summary, readings })
    writeFileSync(
      'test-output/flight-performance-' + lensVersion + '.json',
      JSON.stringify(report, null, 2),
    )
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
