// Small offline replays. A breaking, imported cart needs dynamic slots even
// when the scene contains neither a dropper nor a dispenser.
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import { sorter } from './sorter.mjs'
import { encodeRecording, decodeRecording, lensVersion } from '../src/recording.ts'

const block = (id, pos, state = {}) => ({ kind: 'block', id: 'minecraft:' + id, pos, state })
const { buffer } = fixture({
  name: 'Cart',
  max: [4, 9, 9],
  parts: [
    block('lava_cauldron', [2, 6, 6]),
    block('powered_rail', [2, 6, 7], {
      shape: 'ascending_north',
      powered: 'false',
      waterlogged: 'true',
    }),
    {
      ...block('chest', [2, 7, 7], { type: 'single', facing: 'north', waterlogged: 'true' }),
      nbt: { Items: [] },
    },
    {
      kind: 'entity',
      id: 'minecraft:hopper_minecart',
      pos: [2.5, 7.98, 7.1775],
      nbt: { Motion: [0, 0, 0], Items: [{ Slot: 0, id: 'minecraft:iron_ingot', count: 64 }] },
    },
  ],
})
const imported = fixture({
  name: 'Box',
  max: [3, 2, 1],
  parts: [
    block('lever', [0, 1, 0], { powered: 'false', face: 'floor', facing: 'north' }),
    block('piston', [1, 1, 0], { facing: 'east', extended: 'false' }),
    {
      ...block('blue_shulker_box', [2, 1, 0], { facing: 'up' }),
      nbt: {
        id: 'minecraft:shulker_box',
        Items: [{ Slot: 3, id: 'minecraft:diamond', count: 5 }],
      },
    },
  ],
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
mkdirSync('test-output', { recursive: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  page.setDefaultTimeout(15000)
  await page.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await page.locator('#stage canvas').first().waitFor()
  await page.locator('.overlay').waitFor({ state: 'hidden' })
  const wait = async (tick) => {
    await page.waitForFunction(
      (t) =>
        document.querySelector('[data-clock]')?.textContent === t + ' gt' &&
        document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
      tick,
    )
    assert.deepEqual(await page.locator('[role=alert]').allTextContents(), [])
    assert.deepEqual(errors, [])
    return (await page.locator('[data-flow] strong').allTextContents()).map(Number)
  }
  for (const [name, raw, tick, end] of [
    ['Cart', buffer, 2, 2],
    ['Box', imported.buffer, 4, 4],
    ['Sort', sorter(), 182, 400],
  ]) {
    const record = {
      tick,
      end,
      speed: 20,
      origin: [0, 0, 0],
      physics: true,
      transport: true,
      daylight: false,
      refreshOnLoad: false,
      throwChoice: 'auto',
      initialChunks: {},
      actions:
        name === 'Box' ? [{ type: 'input', tick: 1, index: 0, control: 'toggle', value: 0 }] : [],
      probes: [],
      scopeOpen: false,
    }
    const data = await encodeRecording(name + '.litematic', raw, record)
    assert.equal((await decodeRecording(data)).record.tick, tick)
    const file = 'test-output/' + name + '-' + lensVersion + '.lens'
    writeFileSync(file, data)
    await page.locator('input[type=file]').first().setInputFiles(file)
    const flow = await wait(tick)
    if (name === 'Cart') assert.deepEqual(flow, [0, 65, 0])
    else if (name === 'Box') assert.deepEqual(flow, [0, 1, 0])
    else assert.ok(flow[0] > 0 && !flow[1] && !flow[2])
    for (const t of [0, tick]) {
      await page.getByLabel('目标游戏刻').fill(String(t))
      await page.getByRole('button', { name: '跳转', exact: true }).click()
      assert.deepEqual(await wait(t), t ? flow : [0, 0, 0])
    }
    console.log(name, 'PASS', flow)
  }
} finally {
  await browser.close()
}
