import { resetSession } from './reset.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { writeFileSync, mkdirSync } from 'node:fs'
import { fixture } from './fixtures.mjs'
const parts = []
const put = (id, x, y, z, state = {}, nbt) =>
  parts.push({ kind: 'block', id: 'minecraft:' + id, pos: [x, y, z], state, nbt })
for (const x of [6, 22, 38]) {
  function rail(a, z, shape, id = 'rail') {
    put('stone', a, 0, z)
    put(id, a, 1, z, {
      waterlogged: 'false',
      shape,
      ...(id === 'rail' ? {} : { powered: 'false' }),
    })
  }
  rail(x, 4, 'south_east')
  for (let n = 1; n <= 5; n++) {
    rail(x - n, 4, 'east_west', 'activator_rail')
    rail(x + n, 4, 'east_west')
    rail(x, 4 + n, 'north_south')
  }
  put('stone', x, 0, 3)
  put('lever', x, 1, 3, { face: 'floor', powered: 'false', facing: 'north' })
  put('hopper', x + 3, 0, 8, { enabled: 'true', facing: 'down' }, { Items: [] })
  put(
    'barrel',
    x + 3,
    1,
    8,
    { facing: 'up', open: 'false' },
    { Items: [{ Slot: 0, id: 'minecraft:diamond', count: 32 }] },
  )
  parts.push({
    kind: 'entity',
    id: 'minecraft:minecart',
    pos: [x + 0.5, 1.0625, 6.5],
    nbt: { Motion: [0, 0, -0.35] },
  })
}
const f = fixture({ parts, max: [47, 1, 9], name: '三组道岔与区块运算' })
mkdirSync('test-output', { recursive: true })
writeFileSync('test-output/' + f.name, f.buffer)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1380, height: 840 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  p.setDefaultTimeout(9000)
  const click = async (name) => p.getByRole('button', { name, exact: true }).first().click()
  const tick = (n) =>
    p.waitForFunction((t) => document.querySelector('[data-clock]')?.textContent === t + ' gt', n)
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const getRail = async (shape) => {
    await click('材料')
    await p.locator('button[title="minecraft:rail"]').first().click()
    await p.locator('[data-rail-shape]').filter({ hasText: shape }).waitFor()
    await click('模拟')
  }
  const moved = async (n) =>
    assert.equal(await p.locator('[data-flow] strong').first().textContent(), String(n))
  const panel = async () => {
    if (!(await p.locator('.chunkPanel[open]').count()))
      await p.locator('.chunkPanel summary').click()
  }
  await p.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
  await idle()
  if (process.argv[2]) {
    await p.locator('input[type=file]').nth(1).setInputFiles(process.argv[2])
    await idle()
  }
  await p.locator('input[type=file]').first().setInputFiles(f)
  await idle()
  await click('模拟')
  await click('模拟当前投影')
  await tick(0)
  await getRail('south_east')
  await click('开启')
  await getRail('south_west')
  await panel()
  await click('设为运算中心')
  for (const [mode, n] of [
    ['entity', 1],
    ['block', 8],
    ['full', 6],
  ])
    assert.equal(await p.locator('.chunkMap [data-mode=' + mode + ']').count(), n)
  await click('+1 gt')
  await tick(1)
  await moved(2)
  await click('实体')
  await p.locator('article button.row').nth(1).click()
  const pos = p.locator('[data-body-pos]')
  assert.match(await pos.innerText(), /22.5 · 1.063 · 6.5/)
  await p.locator('.chunkPanel summary').click()
  await click('实体运算')
  await click('+1 gt')
  await tick(2)
  assert.match(await pos.innerText(), /22.5 · 1.063 · 6.15/)
  await click('模拟')
  await resetSession(p)
  await tick(0)
  await getRail('south_east')
  await panel()
  assert.equal(await p.locator('.chunkMap [data-mode=entity]').count(), 2)
  await click('全部运行')
  await click('+1 gt')
  await tick(1)
  await moved(3)
  await p.getByLabel('区块 X', { exact: true }).fill('-1')
  await click('仅方块运算')
  await p.locator('.chunkMap [data-mode=block][aria-pressed=true]').waitFor()
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await p.evaluate(
      () =>
        document.documentElement.scrollWidth <= innerWidth &&
        document.querySelector('.chunkPanel').scrollWidth <=
          document.querySelector('.chunkPanel').clientWidth + 1,
    ),
  )
  assert.deepEqual(errors, [])
  console.log(
    'PASS turnout, center preset, hopper counts, cart suspension/resume, reset, negative override, mobile, offline',
  )
} finally {
  await browser.close()
}
