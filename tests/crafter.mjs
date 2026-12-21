// Offline playback with normal, partial and blocked output, including the
// independent TNT and entity budgets. The exported demo requires no pack.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import { encodeRecording, lensVersion } from '../src/recording.ts'
import { entityLimit, primedLimit } from '../src/motion.ts'

const block = (id, pos, state = {}, nbt) => ({
  kind: 'block',
  id: 'minecraft:' + id,
  pos,
  state,
  nbt,
})
const trigger = block('stone_button', [0, 1, 1], { face: 'wall', facing: 'west', powered: 'false' })
const input = block(
  'crafter',
  [1, 1, 1],
  { orientation: 'east_up', crafting: 'false', triggered: 'false' },
  { Items: [{ Slot: 0, id: 'minecraft:oak_log', count: 2 }] },
)
const sink = block(
  'barrel',
  [2, 1, 1],
  { facing: 'up' },
  {
    Items: Array.from({ length: 27 }, (_, Slot) => ({
      Slot,
      id: Slot ? 'minecraft:stone' : 'minecraft:oak_planks',
      count: Slot ? 64 : 63,
    })),
  },
)
const stands = Array.from({ length: entityLimit + 1 }, (_, i) => ({
  kind: 'entity',
  id: 'minecraft:armor_stand',
  pos: [4.5 + (i % 24), 1, 2.5 + Math.floor(i / 24)],
  nbt: { NoGravity: 1 },
}))
const tnt = Array.from({ length: primedLimit + 1 }, (_, i) => {
  const x = (i % 24) * 2,
    z = 2 * Math.floor(i / 24)
  return [block('tnt', [x, 1, z], { unstable: 'false' }), block('redstone_block', [x, 0, z])]
}).flat()
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1420, height: 920 } })
  const errors = []
  p.setDefaultTimeout(25000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const wait = (t) =>
    p.waitForFunction(
      (n) =>
        document.querySelector('[data-clock]')?.textContent === n + ' gt' &&
        document.querySelector('.transport .timeRow span')?.textContent.includes('已暂停'),
      t,
    )
  const goto = async (n) => {
    await p.getByLabel('目标游戏刻').fill(String(n))
    await p.getByRole('button', { name: '跳转', exact: true }).click()
    await wait(n)
  }
  async function load(name, parts, physics = true, refreshOnLoad = false) {
    await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
    await p.locator('#stage canvas').first().waitFor()
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    const { buffer } = fixture({
      name,
      max: refreshOnLoad ? [48, 2, 48] : parts.length > 4 ? [30, 3, 26] : [3, 3, 3],
      parts,
    })
    const record = {
      tick: 4,
      end: 12,
      speed: 20,
      origin: [0, 0, 0],
      physics,
      transport: true,
      refreshOnLoad,
      daylight: false,
      throwChoice: 'auto',
      initialChunks: {},
      actions: refreshOnLoad
        ? []
        : [{ type: 'input', index: 0, tick: 0, control: 'toggle', value: 0 }],
      probes: [],
      scopeOpen: false,
    }
    const data = await encodeRecording(name + '.litematic', buffer, record)
    if (['CraftPartial', 'CraftDisabled', 'CraftLimit', 'TntLimit'].includes(name))
      writeFileSync('test-output/' + name + '-' + lensVersion + '.lens', data)
    await p
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: name + '.lens',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(data),
      })
    await wait(4)
    await p.locator('[data-capacity]').waitFor()
    assert.deepEqual(errors, [])
  }
  const text = (sel) => p.locator(sel).textContent()
  const count = (sel) => p.locator(sel).count()
  await load('CraftPartial', [trigger, input, sink])
  assert.match(await text('[data-crafted]'), /1 次/)
  assert.deepEqual((await p.locator('[data-flow] strong').allTextContents()).map(Number), [1, 3, 0])
  assert.equal(await count('[data-simulation-error]'), 0)
  await goto(0)
  assert.equal(await count('[data-crafted]'), 0)
  await goto(4)
  assert.equal(await count('[data-crafted]'), 1)
  console.log('PASS normal overflow, one inserted and three dropped, rewind')
  for (const physics of [false, true]) {
    await load(
      physics ? 'CraftLimit' : 'CraftDisabled',
      [trigger, input, sink, ...(physics ? stands.slice(0, entityLimit) : [])],
      physics,
    )
    assert.equal(await count('[data-simulation-error]'), 1)
    const issue = await text('[data-craft-failure]')
    assert.match(issue, /4 gt/)
    assert.match(issue, /原版应抛出 3 件/)
    assert.match(issue, physics ? /运动实体已达上限/ : /实体运动已关闭/)
    assert.equal(await count('[data-entity-limit]'), Number(physics))
    assert.equal(await count('[data-crafted]'), 0)
    assert.deepEqual(
      (await p.locator('[data-flow] strong').allTextContents()).map(Number),
      [0, 0, 0],
    )
    await goto(0)
    assert.equal(await count('[data-craft-failure]'), 0)
    assert.equal(await count('[data-simulation-error]'), 0)
    if (physics) assert.match(await text('[data-capacity]'), /运动实体已满/)
    await goto(4)
    assert.equal(await text('[data-craft-failure]'), issue)
    assert.equal(await p.locator('.runSummary').getAttribute('data-health'), 'error')
    await p
      .locator('[data-craft-failure]')
      .getByText(/定位合成器/)
      .click()
    await p.locator('[data-crafter]').waitFor()
    console.log('PASS skipped craft', physics ? 'capacity' : 'physics off')
  }
  await load('Overflow', [
    trigger,
    input,
    block('barrel', [2, 1, 1], { facing: 'up' }, { Items: [] }),
    ...stands,
  ])
  assert.match(await text('[data-static-overflow]'), /另有 1 个/)
  assert.match(await text('[data-crafted]'), /1 次/)
  assert.equal(await count('[data-craft-failure]'), 0)
  await load('TntLimit', tnt, true, true)
  assert.match(await text('[data-capacity]'), /TNT 已满/)
  assert.match(await text('[data-tnt-limit]'), /失败 1 次/)
  assert.equal(await count('[data-simulation-error]'), 1)
  assert.deepEqual(errors, [])
  console.log('PASS', stands.length, 'imported entities and', tnt.length, 'TNT')
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await p.locator('#stage canvas').first().waitFor()
  await p.locator('.overlay').waitFor({ state: 'hidden' })
  const edit = fixture({ name: 'Mask', max: [2, 0, 2], parts: [{ ...input, pos: [1, 0, 1] }] })
  const click = async (name) => p.getByRole('button', { name, exact: true }).first().click()
  await p.locator('input[type=file]').first().setInputFiles(edit)
  await p.locator('.overlay').waitFor({ state: 'hidden' })
  await click('编辑')
  await click('俯视')
  await click('调整')
  await p.locator('#stage canvas').click()
  await click('编辑槽位 4')
  await click('禁用槽位 4')
  const slot = p.getByRole('button', { name: '编辑槽位 4', exact: true })
  assert.match(await slot.getAttribute('title'), /禁用/)
  await click('撤销')
  assert.match(await slot.getAttribute('title'), /空/)
  await click('重做')
  await click('编辑槽位 4')
  await click('启用槽位 4')
  assert.match(await slot.getAttribute('title'), /空/)
  assert.deepEqual(errors, [])
  console.log('PASS crafter slot mask, undo and redo')
} finally {
  await browser.close()
}
