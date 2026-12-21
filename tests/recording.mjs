import { resetSession } from './reset.mjs'
import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { fixture, timingDemo } from './fixtures.mjs'
import { decodeRecording, encodeRecording } from '../src/recording.ts'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 900 }, acceptDownloads: true })
  p.setDefaultTimeout(15000)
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
  const idle = () => p.locator('.overlay').waitFor({ state: 'hidden' })
  const tick = (n) =>
    p.waitForFunction((t) => document.querySelector('[data-clock]')?.textContent === t + ' gt', n)
  const open = async (file) => {
    await p.locator('input[type=file]').first().setInputFiles(file)
    await idle()
  }
  const rec = (buffer) => ({
    name: '复现.lens',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(buffer),
  })
  const read = () => p.locator('[data-reading]').allTextContents()
  const save = async () => {
    await click('导出')
    const event = p.waitForEvent('download')
    await click('保存模拟记录')
    const d = await event
    assert.match(d.suggestedFilename(), /gt\.lens$/)
    await idle()
    return readFileSync(await d.path())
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
  const seek = async (n) => {
    await p.getByLabel('目标游戏刻').fill(String(n))
    await click('跳转')
    await tick(n)
  }
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  await click('模拟')
  await click('模拟当前投影')
  await tick(0)
  await click('+1 gt')
  await tick(1)
  const example = await save()
  assert.equal((await decodeRecording(example)).source, undefined)
  const f = fixture(timingDemo())
  await open(f)
  await click('模拟')
  const origin = p.getByLabel('世界原点 X')
  await origin.fill('-16')
  await origin.blur()
  await click('模拟当前投影')
  await tick(0)
  await p.getByLabel('模拟速度').selectOption('40')
  await click('波形')
  const coord = p.getByLabel('探针坐标')
  for (const pos of ['0,1,0', '6,1,0']) {
    await coord.fill(pos)
    await coord.press('Enter')
  }
  await p.getByLabel('A 断点').selectOption('change')
  await click('模拟')
  await click('开启')
  await p.locator('.breakHit').waitFor()
  await advance(4, 4)
  await click('关闭')
  await p.locator('.breakHit').waitFor()
  const atHit = await save()
  await advance(8, 12)
  await seek(2)
  assert.deepEqual(await read(), ['15', '15'])
  const bytes = await save()
  const { record, source, scene } = await decodeRecording(bytes)
  assert.equal(record.tick, 2)
  assert.equal(record.end, 12)
  assert.equal(scene.name, f.name)
  assert.deepEqual([...source], [...f.buffer])
  assert.deepEqual(record.origin, [-16, 0, 0])
  assert.equal(record.actions.length, 2)
  mkdirSync('test-output', { recursive: true })
  writeFileSync('test-output/timing-2gt.lens', bytes)
  await p.getByLabel('查看历史刻').fill('1')
  const cursor = await save()
  await open(rec(cursor))
  await tick(2)
  assert.equal(await p.locator('[data-cursor]').innerText(), '1 gt')
  assert.deepEqual(await read(), ['15', '0'])
  await p.reload()
  await idle()
  await open(rec(bytes))
  await tick(2)
  assert.deepEqual(await read(), ['15', '15'])
  await click('模拟')
  await click('重置模拟…')
  assert.match(await p.getByRole('dialog').innerText(), /12 gt.*2 次操作/)
  await click('取消')
  assert.deepEqual((await decodeRecording(await save())).record.actions, record.actions)
  await click('回到开头')
  await tick(0)
  const again = (await decodeRecording(await save())).record
  assert.equal(again.end, 12)
  assert.deepEqual(again.actions, record.actions)
  await seek(2)
  await click('波形')
  assert.equal(await p.getByLabel('模拟速度').inputValue(), '40')
  assert.equal(await p.getByLabel('A 断点').inputValue(), 'change')
  await click('运行')
  await tick(4)
  await p.locator('.breakHit').waitFor()
  assert.deepEqual(await read(), ['0', '15'])
  await click('末尾 12 gt')
  await tick(12)
  assert.deepEqual(await read(), ['0', '0'])
  await open(rec(atHit))
  await tick(4)
  await p.locator('.breakHit').waitFor()
  assert.deepEqual(await read(), ['0', '15'])
  await click('模拟')
  assert.match(
    await p.locator('.placement summary').filter({ hasText: '世界原点' }).textContent(),
    /-16/,
  )
  const broken = Buffer.from(bytes)
  broken[100] ^= 1
  await open(rec(broken))
  assert.match(await p.locator('[role=alert]').innerText(), /校验失败/)
  await tick(4)
  await click('关闭提示')
  await open(
    rec(
      await encodeRecording(f.name, f.buffer, {
        ...record,
        probes: [{ ...record.probes[0], index: 999999 }],
      }),
    ),
  )
  assert.match(await p.locator('[role=alert]').innerText(), /探针超出/)
  await tick(4)
  await click('关闭提示')
  // Failure to start a replacement must close only the new worker and
  // leave the previously opened simulation ready for the next command.
  await p.evaluate(() => {
    const Native = window.Worker
    window.failedWorkers = 0
    window.Worker = class extends Native {
      constructor(...args) {
        super(...args)
        window.Worker = Native
      }
      postMessage() {
        throw new DOMException('模拟线程通信失败', 'DataCloneError')
      }
      terminate() {
        window.failedWorkers++
        super.terminate()
      }
    }
  })
  await open(rec(bytes))
  assert.match(await p.locator('[role=alert]').innerText(), /模拟线程通信失败/)
  assert.equal(await p.evaluate(() => window.failedWorkers), 1)
  await tick(4)
  await click('关闭提示')
  console.log('PASS failed worker dispatch retained previous session')
  const longRecord = await encodeRecording(f.name, f.buffer, {
    ...record,
    tick: 5000000,
    end: 5000000,
  })
  await p.locator('input[type=file]').first().setInputFiles(rec(longRecord))
  await click('取消恢复')
  await idle()
  await tick(4)
  await click('+1 gt')
  await tick(5)
  await p.setViewportSize({ width: 390, height: 844 })
  await click('导出')
  const bounds = await p.locator('.menu').boundingBox()
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 390, 'recording menu fits the phone')
  await click('导出')
  await p.setViewportSize({ width: 1366, height: 900 })
  await open(rec(example))
  await tick(1)
  await resetSession(p)
  await tick(0)
  assert.equal(await p.getByLabel('模拟时间轴').getAttribute('max'), '0')
  console.log(
    'PASS saved pause, origin, exact projection, future actions, triggers, cancel, rejected files, demo',
  )
  if (process.argv[2]) {
    await open(process.argv[2] + '/clock.litematic')
    await click('模拟')
    await click('模拟当前投影')
    await tick(0)
    await click('波形')
    await coord.fill('6,1,2')
    await coord.press('Enter')
    await p.getByLabel('A 断点').selectOption('change')
    await click('运行')
    await tick(15)
    const clock = await save()
    writeFileSync('test-output/clock-15gt.lens', clock)
    await open(rec(clock))
    await tick(15)
    assert.deepEqual(await read(), ['15'])
    await click('运行')
    await tick(35)
    assert.deepEqual(await read(), ['0'])
    await open(process.argv[2] + '/MCIMG-11771.litematic')
    await click('模拟')
    await p.getByLabel('世界原点 Y').fill('160')
    await p.getByLabel('世界原点 Y').blur()
    await click('模拟当前投影')
    await tick(0)
    await p.getByPlaceholder('搜索拉杆、按钮或坐标').fill('3,11,268')
    await p.locator('.inputRow').filter({ hasText: '3, 11, 268' }).locator('.switchInput').click()
    await advance(112, 112)
    await seek(42)
    const eater = await save()
    await open(rec(eater))
    await tick(42)
    await click('实体')
    const count = async (n) =>
      assert.equal(await p.locator('article h3 b').first().innerText(), String(n))
    await count(46)
    await advance(10, 52)
    await count(92)
    await seek(112)
    await count(368)
    console.log('PASS clock and world eater', clock.length, eater.length)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
