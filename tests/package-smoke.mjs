// Load the actual ZIP in an offline browser, including its embedded worker.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { unzipSync } from 'fflate'
import { chromium } from 'playwright-core'
import { lensVersion, decodeRecording } from '../src/recording.ts'

const bundle = 'Redstone-Lens-' + lensVersion
const zip = readFileSync('dist/' + bundle + '.zip')
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const files = unzipSync(zip)
for (const name of ['README.md', 'api.md']) {
  const doc = new TextDecoder().decode(files[name])
  for (const [, target] of doc.matchAll(/\]\(([^)#]+)/g)) {
    if (!target.startsWith('https://')) assert.ok(files[target], name + ' links to ' + target)
  }
}
const html = files['Redstone-Lens.html']
assert.deepEqual(
  readFileSync('dist/' + bundle + '.sha256', 'utf8')
    .trim()
    .split('\n'),
  [sha256(zip) + '  ' + bundle + '.zip', sha256(html) + '  Redstone-Lens.html'],
)
assert.equal(sha256(html), sha256(readFileSync('dist/Redstone-Lens.html')))
const report = JSON.parse(readFileSync('test-output/acceptance-' + lensVersion + '.json'))
assert.equal(sha256(html), report.sha256)
const folder = 'test-output/package-' + lensVersion
mkdirSync(folder, { recursive: true })
const path = folder + '/Redstone-Lens.html'
writeFileSync(path, html)
for (const name of [
  'lens.mjs',
  'lens-cli.mjs',
  'door-report.mjs',
  'example.mjs',
  'ProbeHandoff.lens',
  'DoorBench.litematic',
  'api.md',
  'lens.d.mts',
]) {
  assert.ok(files[name]?.length, name)
  writeFileSync(folder + '/' + name, files[name])
}
const node = (...args) =>
  execFileSync(process.execPath, args, { cwd: folder, encoding: 'utf8', windowsHide: true })
assert.match(node('example.mjs'), /1 → 0 → 1/)
assert.equal(node('lens-cli.mjs', '--version').trim(), lensVersion)
const trial = basename(mkdtempSync(folder + '/trial-')) + '/results'
const scan = JSON.parse(
  node(
    'lens-cli.mjs',
    'DoorBench.litematic',
    '--at',
    '0,1,0',
    '--door',
    '3,1,0:3,1,1',
    '--axis',
    'x',
    '--widths',
    '0,6',
    '--out',
    trial,
  ),
)
assert.equal(scan.fastest.period, 6)
assert.equal(scan.tolerant.width, 4)
const checks = JSON.parse(node('lens-cli.mjs', 'ProbeHandoff.lens', '--at', '1,1,3', '--history'))
assert.deepEqual(
  checks.events.filter((e) => e.inputs).map((e) => e.inputs.length),
  [1, 0, 1, 1],
)
const { Lens } = await import(pathToFileURL(folder + '/lens.mjs').href)
const api = await Lens.open(folder + '/ProbeHandoff.lens')
api.at(2, 1, 3).toggle()
api.step(4)
assert.equal(api.at(1, 1, 3).power, 0)
const apiReplay = await api.serialize()
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: process.env.LENS_GPU ? [] : ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, offline: true })
  const errors = []
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const load = async (name, bytes = files[name]) => {
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name,
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(bytes),
      })
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  }
  await page.goto(pathToFileURL(folder + '/' + trial + '/index.html').href)
  await page.getByRole('button', { name: '3 通过', exact: true }).click()
  assert.match(await page.locator('#descr').innerText(), /完整周期 6 gt/)
  await page.getByRole('button', { name: '0 未达到全闭', exact: true }).click()
  assert.match(await page.locator('#title').innerText(), /未达到全闭/)
  await page.goto(pathToFileURL(path).href)
  await page.locator('#stage canvas').first().waitFor()
  await page.locator('.overlay').waitFor({ state: 'hidden' })
  await load('fastest.lens', readFileSync(folder + '/' + trial + '/fastest.lens'))
  await page.waitForFunction(() => document.querySelector('[data-clock]')?.textContent === '60 gt')
  await click('退出模拟')
  await page.locator('[data-clock]').waitFor({ state: 'hidden' })
  console.log('PASS interactive door scan and ten cycles in the offline viewer')
  await load('Regions-' + lensVersion + '.litematic')
  await click('图层')
  await click('突出显示')
  assert.equal(await page.getByLabel('其他分区不透明度').inputValue(), '24')
  await click('显示全部分区')
  const replays = Object.keys(files).filter((name) => name.endsWith('.lens'))
  assert.equal(replays.length, 14)
  for (const name of replays) {
    const { record, version } = await decodeRecording(files[name])
    const run = await Lens.from(files[name])
    assert.equal(run.tick, record.tick)
    assert.deepEqual(
      run.probes.map((p) => p.index),
      record.probes.map((p) => p.index),
    )
    assert.equal(version, lensVersion)
    await load(name)
    await page.waitForFunction(
      (tick) =>
        document.querySelector('[data-clock]')?.textContent === tick + ' gt' &&
        document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
      record.tick,
    )
    assert.deepEqual(await page.locator('.transport .simWarning').allTextContents(), [])
    await click('退出模拟')
    await page.locator('[data-clock]').waitFor({ state: 'hidden' })
    console.log('PASS', name, record.tick, 'gt')
  }
  await load('from-api.lens', apiReplay)
  await page.waitForFunction(() => document.querySelector('[data-clock]')?.textContent === '9 gt')
  for (const [slot, p] of api.probes.entries()) {
    const reading = page.locator('[data-reading=' + String.fromCharCode(65 + slot) + ']')
    await reading.waitFor()
    assert.equal(await reading.innerText(), String(p.power))
  }
  console.log(
    'PASS bundled CLI, example, all SDK replays and browser readings for API-generated replay',
  )
  assert.deepEqual(errors, [])
  console.log('PASS offline ZIP, region focus, all replays', sha256(zip))
} finally {
  await browser.close()
}
