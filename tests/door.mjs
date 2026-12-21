// Optional integration check for Cupperum29's 3x3 door. The test file stays outside the repository.
import { resetSession } from './reset.mjs'
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdirSync, readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Circuit } from '../src/simulator.ts'
import { decode } from '../src/litematic.ts'
import { describeCircuit } from '../src/circuit.ts'
import { network } from '../src/inspection.ts'

const [file, jar] = process.argv.slice(2)
if (!file) throw Error('Pass the 3x3 door .litematic and optionally a local client JAR')
const raw = readFileSync(file)
const hash = createHash('sha1')
  .update('blob ' + raw.length + '\0')
  .update(raw)
  .digest('hex')
assert.equal(
  hash,
  'd23ec93666b93b59dc9c6c9990d2a63a66a30ff0',
  'This test expects the original 3x3 door projection',
)
const scene = decode(raw, 'door')
const { cells } = describeCircuit(scene.parts, network(scene.parts))
const sim = new Circuit(cells)
const doors = () =>
  sim.cells.filter(
    (p) =>
      !p.hidden && p.pos[0] === 4 && p.pos[1] >= 5 && p.pos[1] <= 7 && p.pos[2] >= 2 && p.pos[2] <= 4,
  )
const pistons = cells.flatMap((c, i) => (c.id === 'sticky_piston' ? [i] : []))
const before = structuredClone(sim.cells)
assert.equal(before.length, 130)
assert.equal(pistons.length, 3)
assert.equal(doors().length, 9)
assert.equal(sim.frame().pending, 0)
for (let cycle = 0; cycle < 10; cycle++) {
  const far = cycle % 2,
    offset = far ? 4 : 0
  const control = cells.findIndex((p) => p.pos.join() === (far ? '4,6,0' : '4,6,6'))
  const start = sim.tick
  const events = []
  sim.onWrite = (i, a, b, props, detail) => {
    if (pistons.includes(i) && a !== b) events.push([sim.tick - start, pistons.indexOf(i), b])
  }
  sim.input(control, 'toggle')
  for (let t = 1; t <= 70; t++) {
    sim.step()
    const f = sim.frame()
    const occupied = sim.cells.filter((c) => !c.hidden)
    assert.equal(
      new Set(occupied.map((c) => c.pos.join())).size,
      occupied.length,
      'overlapping positions',
    )
    if (t >= 24 + offset && t < 46 + offset) assert.equal(doors().length, 0, 'blocked doorway at ' + t)
    if (t === 24 + offset) {
      assert.deepEqual(
        pistons.map((i) => sim.cells[i].pos[1]),
        [1, 1, 1],
      )
      assert.equal(occupied.filter((c) => c.id === 'piston_head').length, 0)
    }
    if (t >= 54 + offset) {
      assert.equal(doors().length, 9)
      assert.equal(f.pending, 0)
      for (const [i, c] of sim.cells.entries()) {
        assert.deepEqual(c.pos, before[i].pos)
        assert.equal(c.id, before[i].id)
        if (c.id !== 'note_block') assert.deepEqual(c.state, before[i].state)
        else assert.equal(c.state.powered, 'false')
      }
    }
  }
  assert.deepEqual(
    events,
    [
      [14, 2, 0],
      [18, 1, 0],
      [22, 0, 0],
      [46, 0, 15],
      [49, 1, 15],
      [52, 2, 15],
    ].map(([t, i, v]) => [t + offset, i, v]),
  )
}
console.log('PASS 10 alternating cycles: 130 blocks; 9 open cells at 24/28 gt, restored at 54/58 gt')
if (process.env.CORE_ONLY) process.exit(0)
mkdirSync('test-output', { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 930 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 150))
  })
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push('network request')
  })
  page.setDefaultTimeout(10000)
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const idle = async () => {
    await page.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
  }
  const tick = (t) =>
    page.waitForFunction((t) => document.querySelector('[data-clock]')?.textContent === t + ' gt', t)
  const shot = async (name) => {
    await page.waitForTimeout(120)
    await page.screenshot({ path: 'test-output/door-' + name + (jar ? '' : '-simple') + '.png' })
  }
  const hit = async (n) => {
    await click('运行')
    await tick(n)
    await page.locator('.breakHit').waitFor()
    assert.match(await page.locator('.breakHit').textContent(), new RegExp('断点 · ' + n + ' gt'))
  }
  const read = () => page.locator('[data-reading]').allTextContents()
  const positions = () =>
    page.locator('.pistonRow').evaluateAll((rows) => rows.map((e) => e.dataset.pos))
  const image = () => page.locator('canvas').evaluate((c) => c.toDataURL())
  await page.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await idle()
  if (jar) {
    await page.locator('input[type=file]').nth(1).setInputFiles(jar)
    await idle()
  }
  await page.locator('input[type=file]').first().setInputFiles(file)
  await idle()
  await click('模拟')
  await click('模拟当前投影')
  await idle()
  await tick(0)
  const closed = ['4,1,3', '4,2,4', '4,3,2']
  assert.deepEqual(await positions(), closed)
  for (let i = 0; i < 3; i++) await page.locator('.pistonRow .switchInput').nth(i).click()
  await click('波形')
  await page.getByLabel('波形窗口').selectOption('64')
  await page.getByLabel('模拟速度').selectOption('40')
  await page.getByLabel('A 断点').selectOption('fall')
  await page.getByLabel('C 断点').selectOption('rise')
  await click('侧视')
  await click('X')
  for (const label of ['下限数值', '上限数值']) {
    await page.getByLabel(label).fill('4')
    await page.getByLabel(label).press('Enter')
  }
  await shot('closed')
  const initial = await image()
  for (const [pos, d] of [
    ['4, 6, 6', 0],
    ['4, 6, 0', 4],
  ]) {
    await click('模拟')
    const control = page.locator('.inputRow').filter({ hasText: pos })
    await control.getByRole('button', { name: '调音' }).click()
    await click('波形')
    await hit(22 + d)
    assert.deepEqual(await read(), ['0', '0', '0'])
    assert.match(await page.locator('.updateRow[data-stop=true]').textContent(), /收回.*11 块/)
    const halfway = await image()
    assert(halfway !== initial)
    await click('+2 gt')
    await tick(24 + d)
    await click('模拟')
    assert.deepEqual(await positions(), ['4,1,3', '4,1,4', '4,1,2'])
    const open = await image()
    assert(open !== halfway && open !== initial)
    await click('波形')
    if (!d) await shot('open')
    await hit(52 + d)
    await click('+2 gt')
    await tick(54 + d)
    assert.deepEqual(await read(), ['15', '15', '15'])
    await click('模拟')
    assert.deepEqual(await positions(), closed)
    assert((await image()) === initial, 'door must restore all visible pixels')
    await click('波形')
    if (!d) await shot('restored')
    await resetSession(page)
    await tick(0)
    assert((await image()) === initial)
  }
  await click('模拟')
  await page
    .locator('.inputRow')
    .filter({ hasText: '4, 6, 6' })
    .getByRole('button', { name: '调音' })
    .click()
  await hit(22)
  await resetSession(page)
  await tick(0)
  assert.deepEqual(await positions(), closed)
  assert((await image()) === initial, 'mid-motion reset restores all original pixels')
  await click('退出模拟')
  assert.equal(await page.locator('.stats strong').first().innerText(), '130')
  assert.deepEqual(errors, [])
  console.log(
    'PASS browser: both controls, motion, breakpoints, positions, pixel restoration, mid-motion reset',
  )
} finally {
  await browser.close()
}
