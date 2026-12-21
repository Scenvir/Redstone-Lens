// Offline regression for single-dimension boats, saved-format warnings and seeking.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import { encodeRecording } from '../src/recording.ts'
const block = (id, pos, state = {}, nbt) => ({
  kind: 'block',
  id: 'minecraft:' + id,
  pos,
  state,
  nbt,
})
const src = fixture({
  name: 'Portal',
  max: [5, 5, 4],
  parts: [
    block('lever', [0, 1, 1], { face: 'floor', powered: 'false', facing: 'north' }),
    block(
      'dispenser',
      [1, 1, 1],
      { facing: 'up', triggered: 'false' },
      { Items: [{ Slot: 0, id: 'minecraft:oak_boat', count: 1 }] },
    ),
    block('stone_brick_stairs', [1, 2, 1], {
      shape: 'straight',
      facing: 'west',
      half: 'bottom',
      waterlogged: 'true',
    }),
    block('obsidian', [1, 3, 1]),
    block('nether_portal', [2, 3, 1], { axis: 'x' }),
    block('oak_shelf', [4, 3, 1]),
    block(
      'barrel',
      [4, 2, 1],
      { facing: 'up', open: 'false' },
      { Items: [{ Slot: 0, id: 'minecraft:brown_egg', count: 1 }] },
    ),
  ],
})
const data = await encodeRecording('Portal.litematic', src.buffer, {
  tick: 10,
  end: 20,
  speed: 20,
  origin: [0, 0, 0],
  physics: true,
  transport: true,
  daylight: false,
  refreshOnLoad: false,
  throwChoice: 'auto',
  initialChunks: {},
  actions: [{ type: 'input', tick: 0, index: 0, control: 'toggle', value: 0 }],
  probes: [],
  scopeOpen: false,
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 850 } })
  p.setDefaultTimeout(25000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await p.locator('#stage canvas').first().waitFor()
  await p.locator('.overlay').waitFor({ state: 'hidden' })
  await p
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'Portal.lens',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(data),
    })
  await p.locator('[data-portal-boats="1"] summary').waitFor()
  const review = p.locator('[data-review=portal]')
  assert.equal(await p.locator('.runSummary').getAttribute('data-health'), 'warning')
  assert.match(await review.textContent(), /未跨维度运输 · 1 次/)
  const jump = review.getByRole('button', { name: /查看波形/ })
  const tick = (await jump.textContent()).match(/(\d+) gt/)[1]
  await jump.click()
  await p.locator('[data-cursor]').waitFor()
  assert.equal(await p.locator('[data-cursor]').textContent(), tick + ' gt')
  await p.getByRole('button', { name: '模拟', exact: true }).first().click()
  await review.getByText('定位实体').click()
  await p.locator('[data-body-state="portal"]').waitFor()
  await p.getByRole('button', { name: '模拟', exact: true }).first().click()
  const warning = await p.locator('.confidence').textContent()
  assert.match(await p.locator('.confidence summary').innerText(), /需复核/)
  assert.match(await p.locator('[data-assessment=limit]').textContent(), /跨维度/)
  assert.match(
    await p.locator('[data-assessment=setting]').textContent(),
    /动态水流与熔岩已关闭/,
  )
  assert.match(await p.locator('[data-assessment=version]').textContent(), /筛选样本/)
  assert.match(await p.locator('[data-assessment=scope]').textContent(), /发射器/)
  for (const text of ['投影保存版本', '跨维度', '筛选样本', '置物架'])
    assert.ok(warning.includes(text), text)
  await p.locator('[data-portal-boats] summary').click()
  await p.locator('[data-portal-boats] button').click()
  await p.locator('[data-body-state="portal"]').waitFor()
  assert.match(await p.locator('[data-body-pos]').textContent(), /3\.585/)
  await p.getByRole('button', { name: '模拟', exact: true }).first().click()
  for (const t of [0, 10]) {
    await p.getByLabel('目标游戏刻').fill(String(t))
    await p.getByRole('button', { name: '跳转', exact: true }).click()
    await p.waitForFunction(
      (n) =>
        document.querySelector('[data-clock]')?.textContent === n + ' gt' &&
        document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
      t,
    )
    assert.equal(await p.locator('[data-portal-boats]').count(), t ? 1 : 0)
    assert.equal(await review.count(), t ? 1 : 0)
    assert.equal(
      await p.locator('.runSummary').getAttribute('data-health'),
      t ? 'warning' : 'normal',
    )
  }
  assert.deepEqual(errors, [])
  console.log('PASS offline portal body, risk messages, rewind and replay')
} finally {
  await browser.close()
}
