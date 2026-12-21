import { resetSession } from './reset.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { fixture, timingDemo, playlistDemo, sluice, blastDemo } from './fixtures.mjs'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  p.setDefaultTimeout(16000)
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const button = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const tick = async (n) => {
    await p.waitForFunction(
      (t) => document.querySelector('[data-clock]')?.textContent === t + ' gt',
      n,
    )
    console.log(n + ' gt')
  }
  const start = async (file) => {
    await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    await p.locator('input[type=file]').first().setInputFiles(file)
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    await click('模拟')
  }
  const run = async () => {
    await click('模拟当前投影')
    await tick(0)
    await button('运行').waitFor()
  }
  const seek = async (n) => {
    await p.getByLabel('目标游戏刻').fill(String(n))
    await click('跳转')
    await tick(n)
  }
  const advance = async (n, target) => {
    // The clock already shows 0 while the worker is still preparing. Native click() ignores disabled buttons.
    await p
      .getByRole('button', { name: '+2 gt', exact: true, disabled: false })
      .evaluate((el, count) => {
        for (let i = 0; i < count; i++) el.click()
      }, n / 2)
    await tick(target)
  }
  await start(fixture(blastDemo()))
  const seed = p.getByLabel('模拟种子', { exact: true })
  await p.getByLabel('模拟爆炸破坏').check()
  await seed.fill('4294967296')
  assert.ok(await button('模拟当前投影').isDisabled())
  await click('换种子')
  assert.ok(Number(await seed.inputValue()) <= 4294967295)
  await seed.fill('0')
  await run()
  await p.locator('.inputRow .switchInput').first().click()
  await advance(80, 80)
  await p.locator('[data-blasts="1"]').waitFor()
  await click('下一个事件')
  await tick(92)
  await p.locator('[data-blasts="2"]').waitFor()
  await click('上一个事件')
  await tick(80)
  await p.locator('[data-blasts="1"]').waitFor()
  await seek(79)
  await p.locator('[data-blasts="0"]').waitFor()
  assert.equal(await p.locator('.transport').getByText(/重置/).count(), 0)
  await click('重置模拟…')
  const dialog = p.getByRole('dialog')
  await dialog.waitFor()
  assert.match(await dialog.innerText(), /92 gt.*1 次操作/)
  assert.equal(await p.locator(':focus').innerText(), '取消')
  await p.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await tick(79)
  await click('回到开头')
  await tick(0)
  assert.equal(await p.getByLabel('模拟时间轴').getAttribute('max'), '92')
  await seek(92)
  await p.locator('[data-blasts="2"]').waitFor()
  console.log('PASS TNT seed, chain, destruction and rewind')
  await start(fixture(sluice()))
  await p.getByLabel('动态水流与熔岩').check()
  await run()
  for (const n of [5, 10, 15]) {
    await click('下一个事件')
    await tick(n)
  }
  await click('上一个事件')
  await tick(10)
  await click('下一个事件')
  await tick(15)
  await seek(0)
  await click('下一个事件')
  await tick(5)
  console.log('PASS water flow event steps, rewind and reset')
  await start(fixture(timingDemo()))
  await run()
  const amount = p.getByLabel('步进刻数')
  for (const width of [990, 1366]) {
    await p.setViewportSize({ width, height: 900 })
    const row = p.locator('.transport .advance')
    assert.ok(await row.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await p.locator('.transport').screenshot({ path: 'test-output/step-' + width + '.png' })
  }
  for (const invalid of ['', '0', '-1', '1.5', '1000001']) {
    await amount.fill(invalid)
    assert.equal(await button('步进').isDisabled(), true)
  }
  await amount.fill('47')
  await amount.press('Enter')
  await tick(47)
  await click('下一个事件')
  await p.locator('.transport [role=status]').waitFor()
  await tick(47)
  await click('开启')
  await click('下一个事件')
  await tick(49)
  await seek(0)
  await amount.fill('50')
  await click('步进')
  await tick(50)
  await click('上一个事件')
  await tick(49)
  await click('上一个事件')
  await tick(47)
  await click('上一个事件')
  await tick(0)
  await amount.fill('1000000')
  await click('步进')
  await click('暂停')
  await p.waitForFunction(() =>
    document.querySelector('.transport .timeRow span').textContent.includes('已暂停'),
  )
  assert.ok(parseInt(await p.locator('[data-clock]').textContent()) < 1000000)
  await resetSession(p)
  await tick(0)
  await amount.fill('47')
  await button('运行').waitFor()
  console.log('PASS custom step, validation, idle event and rewind')
  await click('波形')
  const coord = p.getByLabel('探针坐标')
  for (const pos of ['0,1,0', '6,1,0']) {
    await coord.fill(pos)
    await coord.press('Enter')
  }
  await p.getByLabel('A 断点').selectOption('change')
  const read = () => p.locator('[data-reading]').allTextContents()
  await click('模拟')
  await click('开启')
  await p.locator('.breakHit').waitFor()
  await click('下一个事件')
  await tick(2)
  assert.deepEqual(await read(), ['15', '15'])
  await advance(2, 4)
  await click('关闭')
  await p.locator('.breakHit').waitFor()
  await advance(8, 12)
  assert.deepEqual(await read(), ['0', '0'])
  for (const t of [10, 6, 4, 2, 0]) {
    await click('上一个事件')
    await tick(t)
  }
  await click('步进')
  await tick(4)
  await p.locator('.breakHit').waitFor()
  assert.equal(await amount.inputValue(), '47')
  for (const t of [6, 10]) {
    await click('下一个事件')
    await tick(t)
  }
  await click('末尾 12 gt')
  await tick(12)
  console.log('PASS previous/next event, replayed input and interrupted manual step')
  await p.getByLabel('查看历史刻').fill('2')
  await tick(12)
  await click('回到此刻')
  await tick(2)
  assert.deepEqual(await read(), ['15', '15'])
  await click('运行')
  await tick(4)
  await p.locator('.breakHit').waitFor()
  assert.deepEqual(await read(), ['0', '15'])
  await click('末尾 12 gt')
  await tick(12)
  assert.deepEqual(await read(), ['0', '0'])
  // Cancel before the worker can deliver its first message.
  await button('−1 gt').evaluate(async (el) => {
    el.click()
    await Promise.resolve()
    Array.from(document.querySelectorAll('.transport button'))
      .find((b) => b.textContent === '取消重放')
      .click()
  })
  await tick(12)
  await click('−1 gt')
  await tick(11)
  await seek(0)
  assert.deepEqual(await read(), ['15', '0'])
  await advance(2, 2)
  await click('模拟')
  await click('关闭')
  await p.locator('.breakHit').waitFor()
  await p.locator('.branch').waitFor({ state: 'hidden' })
  assert.equal(await p.getByLabel('模拟时间轴').getAttribute('max'), '2')
  await advance(6, 8)
  assert.deepEqual(await read(), ['0', '0'])
  await p.locator('.chunkPanel summary').click()
  const tile = p.locator('[data-chunk-cell="0,0"]')
  await tile.click()
  await click('边界加载')
  await advance(2, 10)
  await seek(7)
  assert.equal(await tile.getAttribute('data-mode'), 'entity')
  await click('+1 gt')
  await tick(8)
  assert.equal(await tile.getAttribute('data-mode'), 'full')
  await resetSession(p)
  await tick(0)
  assert.equal(await p.getByLabel('模拟时间轴').getAttribute('max'), '0')
  assert.deepEqual(await read(), ['0', '0'])
  console.log('PASS waveform restore, breakpoint, branching, chunk replay and reset')
  const hopper = (y, Items) => ({
    kind: 'block',
    id: 'minecraft:hopper',
    pos: [0, y, 0],
    state: { facing: 'down', enabled: 'true' },
    nbt: { Items },
  })
  await start(
    fixture({
      name: 'compost',
      max: [1, 3, 1],
      parts: [
        hopper(2, [{ Slot: 0, id: 'minecraft:pumpkin_pie', count: 1 }]),
        { kind: 'block', id: 'minecraft:composter', pos: [0, 1, 0], state: { level: '6' } },
        hopper(0, []),
      ],
    }),
  )
  await run()
  await click('波形')
  await coord.fill('0,1,0')
  await coord.press('Enter')
  for (const [action, time, level] of [
    ['下一个事件', 1, '7'],
    ['下一个事件', 21, '0'],
    ['上一个事件', 1, '7'],
    ['下一个事件', 21, '0'],
  ]) {
    await click(action)
    await tick(time)
    assert.deepEqual(await read(), [level])
  }
  console.log('PASS composter feed, ripening, extraction and rewind')
  await start(playlistDemo())
  await run()
  await click('波形')
  for (const pos of ['0,1,0', '1,1,0']) {
    await coord.fill(pos)
    await coord.press('Enter')
  }
  for (const [action, time, signal] of [
    ['下一个事件', 1, '0'],
    ['下一个事件', 3, '11'],
    ['下一个事件', 1442, '11'],
    ['下一个事件', 1444, '7'],
    ['上一个事件', 1442, '11'],
    ['上一个事件', 3, '11'],
    ['下一个事件', 1442, '11'],
    ['下一个事件', 1444, '7'],
  ]) {
    await click(action)
    await tick(time)
    assert.deepEqual(await read(), ['15', signal])
  }
  console.log('PASS 26.4 jukebox playlist, comparator and long event rewind')
  const parts = [
    { kind: 'block', id: 'minecraft:stone', pos: [10, 4, 2], state: {} },
    { kind: 'block', id: 'minecraft:stone', pos: [10, 8, 1], state: {} },
    {
      kind: 'entity',
      id: 'minecraft:ender_pearl',
      pos: [2.5, 20, 1.5],
      nbt: { Motion: [0.25, 0.15, 0] },
    },
  ]
  await start(fixture({ parts, name: 'trajectory', max: [12, 22, 3] }))
  await p.locator('.confidence summary').click()
  await p.locator('.confidence button').filter({ hasText: '末影珍珠仅模拟轨迹' }).click()
  await p
    .locator('article')
    .getByText(/末影珍珠|ender_pearl/)
    .first()
    .waitFor()
  await click('模拟')
  await p.getByLabel('投掷物规则').selectOption('1.21.1')
  await run()
  await click('下一个事件')
  await tick(1) // still -> air
  await click('下一个事件')
  await tick(36)
  await click('下一个事件')
  await p.locator('.transport [role=status]').waitFor()
  await tick(36)
  await advance(4, 40)
  await click('实体')
  await p.locator('article .row').first().click()
  const body = (state) => p.locator('[data-body-state="' + state + '"]').waitFor()
  await body('hit')
  await seek(35)
  await body('air')
  await click('+1 gt')
  await tick(36)
  await body('hit')
  await click('退出模拟')
  await p.getByLabel('投掷物规则').selectOption('modern')
  await run()
  await advance(40, 40)
  await click('实体')
  await p.locator('article .row').first().click()
  await body('air')
  console.log('PASS risk location and old/modern throw selection')
  if (process.argv[2]) {
    await start(process.argv[2] + '/clock.litematic')
    await run()
    await click('波形')
    await coord.fill('6,1,2')
    await coord.press('Enter')
    await advance(82, 82)
    for (const t of [14, 15, 35, 48, 81]) {
      await seek(t)
      assert.deepEqual(await read(), [t % 33 === 15 ? '15' : '0'])
    }
    console.log('PASS clock')
    // Replay the same track with a plate that ignores minecarts, then undo.
    await click('退出模拟')
    await click('编辑')
    await p.keyboard.press('e')
    await p.getByLabel('搜索方块或物品').fill('stone_pressure_plate')
    await p.locator('.brushGrid button').first().click()
    for (const [i, value] of ['6', '1', '2'].entries())
      await p.getByLabel('编辑坐标 ' + 'XYZ'[i]).fill(value)
    await click('坐标替换')
    assert.match(await p.locator('[data-edit-cell]').innerText(), /石质压力板/)
    for (const power of ['0', '15']) {
      if (power === '15') {
        await click('退出模拟')
        await click('编辑')
        await click('撤销')
      }
      await click('完成并模拟')
      await tick(0)
      await click('波形')
      await coord.fill('6,1,2')
      await coord.press('Enter')
      await advance(14, 14)
      await click('+1 gt')
      await tick(15)
      assert.deepEqual(await read(), [power])
    }
    console.log('PASS edited stone plate and restored oak plate at 15 gt')
    await start(process.argv[2] + '/MCIMG-11771.litematic')
    await p.getByLabel('世界原点 Y').fill('160')
    await p.getByLabel('世界原点 Y').blur()
    await run()
    await p.getByPlaceholder('搜索拉杆、按钮或坐标').fill('3,11,268')
    await p.locator('.inputRow').filter({ hasText: '3, 11, 268' }).locator('.switchInput').click()
    await advance(112, 112)
    await click('实体')
    const count = async (n) =>
      assert.equal(await p.locator('article h3 b').first().innerText(), String(n))
    await count(368)
    await seek(42)
    await count(46)
    await advance(10, 52)
    await count(92)
    await seek(112)
    await count(368)
    await seek(0)
    await count(0)
    console.log('PASS world eater')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
