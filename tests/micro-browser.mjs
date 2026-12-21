import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { lensVersion, encodeRecording, decodeRecording } from '../src/recording.ts'
import { readFileSync } from 'node:fs'
import { fixture } from './fixtures.mjs'
import { decode } from '../src/litematic.ts'
import './micro-demo.mjs'
import './entity-interactions.mjs'
import './water-pulses.mjs'
import './contact-demo.mjs'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1320, height: 830 } })
  p.setDefaultTimeout(15000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const btn = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => btn(name).click()
  const open = async (name) => {
    await p
      .locator('input[type=file]')
      .first()
      .setInputFiles(resolve('test-output/' + name + '-' + lensVersion + '.lens'))
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    await click('波形')
  }
  const at = async (t) =>
    p.waitForFunction((t) => document.querySelector('[data-clock]')?.textContent === t + ' gt', t)
  const rows = p.locator('.microRow')
  const wait = async (text) => rows.filter({ hasText: text }).first().waitFor()
  const width = async () =>
    assert.deepEqual(
      await p.evaluate(() =>
        [
          ...document.querySelectorAll(
            'article,.micro,.microList,.microRow,.microBar,.scope,.triggerPath,.triggerSteps',
          ),
        ]
          .filter((a) => a.clientWidth + 1 < a.scrollWidth)
          .map((a) => [a.className, a.scrollWidth, a.clientWidth]),
      ),
      [],
    )
  // Keep one diagnostic worker pending to exercise cancel/retry deterministically.
  await p.addInitScript(() => {
    const post = Worker.prototype.postMessage
    Worker.prototype.postMessage = function (message, ...rest) {
      if (message?.type === 'micro' && window.holdOnce) {
        window.holdOnce = false
        return
      }
      return post.call(this, message, ...rest)
    }
  })
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await p.locator('#stage canvas').first().waitFor()
  await p.locator('.overlay').waitFor({ state: 'hidden' })
  await open('MicroTiming')
  await at(5)
  await p.evaluate(() => {
    window.holdOnce = true
  })
  await click('微时序')
  await click('取消追踪')
  await p.getByText('追踪已取消。').waitFor()
  await at(5)
  await click('重新追踪')
  // Only 14 rows are rendered at once. The 15th is checked via End below.
  await wait('移动到位')
  assert.equal(await p.locator('[data-cursor]').textContent(), '3 gt')
  assert.deepEqual(
    await p
      .locator('.microRow[data-kind=queue]')
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.phase)),
    ['NTE', 'TE'],
  )
  await click('下一事件')
  await p.locator('.microDetail[data-phase=NTE]').waitFor()
  await click('追溯触发')
  await p.getByText(/追溯到手动输入/).waitFor()
  const steps = p.locator('.triggerSteps button')
  await steps.last().click()
  assert.match(await steps.last().innerText(), /0 gt.*手动操作/s)
  assert.equal(await steps.last().getAttribute('aria-pressed'), 'true')
  await at(5)
  await p.setViewportSize({ width: 390, height: 844 })
  await width()
  await p.setViewportSize({ width: 1320, height: 830 })
  await click('收起溯源')
  await click('下一阶段')
  await p.locator('.microDetail[data-phase=E]').waitFor()
  await click('下一阶段')
  await p.locator('.microDetail[data-phase=TE]').waitFor()
  await click('上一事件')
  await p.locator('.microDetail[data-phase=E]').waitFor()
  await p.getByLabel('刻内事件序号').press('End')
  await p.locator('.microDetail[data-phase=TE]').waitFor()
  const last = await p.getByLabel('刻内事件序号').getAttribute('max')
  assert.equal(last, '15')
  assert.ok((await p.locator('.microDetail').textContent()).includes('#' + last + ' '))
  assert.ok((await p.locator('.microDetail').textContent()).includes('伸出到位'))
  await click('方块实体')
  assert.ok((await rows.count()) > 2)
  assert.ok(await rows.evaluateAll((ns) => ns.every((n) => n.dataset.phase === 'TE')))
  await click('方块实体')
  await p.getByLabel('筛选微时序事件').fill('NC')
  assert.equal(await rows.count(), 2)
  await p.getByLabel('筛选微时序事件').fill('')
  await p.getByLabel('追踪坐标').fill('2,3,4')
  await click('应用')
  await p.waitForFunction(
    () =>
      document.querySelectorAll('.microRow[data-kind=queue]').length === 1 &&
      !document.querySelector('.microRow[data-kind=ticker]'),
  )
  await wait('下降沿')
  assert.equal(await p.locator('.microRow[data-kind=queue]').count(), 1)
  await click('清除')
  await wait('移动到位')
  await p.getByLabel('仅探针').check()
  await p.waitForFunction(
    () => document.querySelector('.microRow') && !document.querySelector('.microRow[data-phase=E]'),
  )
  await p.getByLabel('仅探针').uncheck()
  await wait('移动到位')
  await p.getByLabel('深度追踪').uncheck()
  await p.waitForFunction(
    () => document.querySelector('.microRow') && !document.querySelector('.microRow[data-kind=nc]'),
  )
  await p.getByLabel('深度追踪').check()
  await wait('NC')
  for (const [widthPx, height] of [
    [1320, 830],
    [820, 700],
    [390, 844],
  ]) {
    await p.setViewportSize({ width: widthPx, height })
    await p.waitForTimeout(160)
    await width()
  }
  await p.setViewportSize({ width: 1320, height: 830 })
  await at(5)
  await click('返回更新列表')
  await p.locator('.updateRow').first().waitFor()
  await click('+2 gt')
  await at(7)
  for (let t = 9; t <= 17; t += 2) {
    await click('+2 gt')
    await at(t)
  }
  const clock = p.locator('.plot').first()
  const bounds = await clock.boundingBox()
  await clock.click({ position: { x: (16.5 / 32) * bounds.width, y: 10 } })
  await click('微时序')
  await p.locator('.microRow[data-kind=write]').filter({ hasText: '3, 1' }).first().click()
  await click('追溯触发')
  await btn('可能的反馈 · 展开更早记录').waitFor()
  const folded = await steps.count()
  await click('可能的反馈 · 展开更早记录')
  assert.ok((await steps.count()) > folded)
  await p.getByText(/追溯到手动输入/).waitFor()
  await steps.last().click()
  await click('折叠可能的反馈')
  assert.equal(await steps.count(), folded)
  assert.equal(await steps.first().getAttribute('aria-pressed'), 'true')
  await at(17)
  await click('返回更新列表')
  for (let t = 19; t <= 23; t += 2) {
    await click('+2 gt')
    await at(t)
  }
  await p.evaluate(() => {
    window.holdOnce = true
  })
  await click('探针历史')
  await click('取消采集')
  await click('重新采集')
  await p.getByText(/观测周期 6 gt · 高 2 gt · 占空比 33.3%/).waitFor()
  await p.getByLabel('查看历史刻').press('End')
  await click('上个有记录的游戏刻')
  await p.locator('.probeEvents button[data-kind=write]').first().click()
  await click('追溯触发')
  await click('可能的反馈 · 展开更早记录')
  await click('从末步继续向前')
  await p.getByText(/追溯到手动输入/).waitFor()
  await click('返回上一段')
  await btn('可能的反馈 · 展开更早记录').waitFor()
  await at(23)
  await click('返回更新列表')
  // An initially unprobed lamp is supplied by two levers in one tick.
  const handoff = fixture({
    name: '交接',
    max: [2, 0, 0],
    parts: ['lever', 'redstone_lamp', 'lever'].map((id, i) => ({
      kind: 'block',
      id: 'minecraft:' + id,
      pos: [i, 0, 0],
      state:
        id === 'lever' ? { facing: 'east', face: 'floor', powered: 'false' } : { lit: 'false' },
    })),
  })
  const { record } = await decodeRecording(
    readFileSync('test-output/MicroTiming-' + lensVersion + '.lens'),
  )
  const handoffParts = decode(handoff.buffer, handoff.name).parts
  const buffer = await encodeRecording(handoff.name, handoff.buffer, {
    ...record,
    probes: [],
    tick: 1,
    cursor: 1,
    actions: [0, 2, 0].map((x) => ({
      type: 'input',
      tick: 1,
      index: handoffParts.findIndex((p) => p.pos[0] === x),
      control: 'toggle',
      value: 0,
    })),
  })
  await p
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'handoff.lens',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(buffer),
    })
  await at(1)
  await click('波形')
  await p.getByLabel('探针坐标').fill('1,0,0')
  await click('按坐标添加')
  await click('探针历史')
  await p.locator('.probeEvents button').filter({ hasText: '2 路' }).click()
  assert.equal(await p.locator('.probeSupply').count(), 2)
  const exported = p.waitForEvent('download')
  await click('导出探针历史 JSON')
  const report = JSON.parse(readFileSync(await (await exported).path()))
  assert.equal(report.format, 'lens-probe-1')
  assert.deepEqual(
    report.events.filter((e) => e.inputs).map((e) => e.inputs.length),
    [1, 2, 1],
  )
  for (const x of [0, 2]) {
    await p
      .locator('.probeSupply')
      .filter({ hasText: '(' + x + ', 0, 0)' })
      .click()
    await click('追溯触发')
    await p.getByText(/追溯到手动输入/).waitFor()
    assert.match(await steps.last().innerText(), new RegExp(x + ', 0, 0'))
    await click('返回本次检查')
  }
  await p.getByLabel('探针刻内事件').press('End')
  await p.getByText(/已断开/).waitFor()
  await p.setViewportSize({ width: 375, height: 812 })
  await width()
  await p.setViewportSize({ width: 1320, height: 830 })
  await at(1)
  await click('返回更新列表')
  await open('WaterPulses')
  await at(12)
  const plot = p.locator('.plot').first()
  if (await plot.count()) throw Error('unexpected probes')
  await p.getByLabel('探针坐标').fill('2,1,7')
  await click('按坐标添加')
  await plot.waitFor()
  const r = await plot.boundingBox()
  await p.mouse.click(r.x + (3.5 / 32) * r.width, r.y + 10)
  await click('微时序')
  await wait('保留含水')
  assert.ok(await p.locator('.microRow[data-phase=BE]').filter({ hasText: '保留含水' }).count())
  await p.getByLabel('筛选微时序事件').fill('未含水')
  assert.ok(await p.locator('.microRow[data-phase=TE]').count())
  await at(12)
  for (const [version, count] of [
    ['1.21.4', 3],
    ['26.4', 1],
  ]) {
    await click('返回更新列表')
    await open('EntityHits-' + version)
    await at(2)
    await click('微时序')
    await wait('命中 armor_stand')
    await p.getByLabel('筛选微时序事件').fill('命中 armor_stand')
    assert.equal(await rows.count(), count)
    await p.getByLabel('筛选微时序事件').fill('NC')
    assert.ok(await rows.filter({ hasText: '14, 5, 12' }).count())
    await at(2)
  }
  await click('返回更新列表')
  await open('Contact')
  await at(2)
  await click('微时序')
  const filter = p.getByLabel('筛选微时序事件')
  await filter.fill('压力板首次采样')
  await wait('2 个实体')
  assert.equal(await rows.count(), 6)
  assert.ok(await rows.evaluateAll((ns) => ns.every((n) => n.dataset.phase === 'E')))
  await filter.fill('活塞破盒')
  assert.equal(await rows.count(), 2)
  assert.ok(await rows.evaluateAll((ns) => ns.every((n) => n.dataset.phase === 'BE')))
  await filter.fill('活塞临时方块实体')
  await rows.first().click()
  await p.locator('.microDetail[data-phase=TE]').filter({ hasText: 'moving_piston' }).waitFor()
  await width()
  await filter.fill('蜂蜜块携带')
  await wait('向东 0.5 格')
  await filter.fill('压力板首次采样')
  const select = async (tick) => {
    const wave = p.locator('.plot').first()
    await wave.scrollIntoViewIfNeeded()
    const { width } = await wave.boundingBox()
    await wave.click({ position: { x: ((tick + 0.5) / 32) * width, y: 10 } })
  }
  await select(2)
  await p.locator('.microRow[data-phase=TE]').filter({ hasText: '6, 6, 26' }).waitFor()
  assert.equal(await rows.count(), 1)
  await select(0)
  await filter.fill('伸出受阻')
  await wait('chest (21, 6, 26)')
  assert.equal(await rows.count(), 5)
  await at(2)
  console.log('PASS contact order, piston ticker explanation, drops and blockers.')
  console.log('PASS cancel/retry, version-specific entity hits and NC through air.')
  assert.deepEqual(errors, [])
  console.log('PASS phase navigation, focus, NC, probes, 3 sizes, live timeline, 2/3 gt water.')
} finally {
  await browser.close()
}
