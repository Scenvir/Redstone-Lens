import { chromium } from 'playwright-core'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { decode, inflate, parseNBT } from '../src/litematic.ts'
import { decodeRecording } from '../src/recording.ts'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 900 }, acceptDownloads: true })
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  p.setDefaultTimeout(7500)
  const btn = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => btn(name).click()
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const save = async (name) => {
    const dl = p.waitForEvent('download')
    await click(name)
    const d = await dl
    const buffer = readFileSync(await d.path())
    await idle()
    return { name: d.suggestedFilename(), mimeType: 'application/octet-stream', buffer }
  }
  const open = async (file) => {
    await p.locator('input[type=file]').first().setInputFiles(file)
    await idle()
  }
  const fill = (name, v) => p.getByLabel(name, { exact: true }).fill(String(v))
  const canvas = p.locator('#stage canvas')
  const status = p.locator('.editor [role=status]')
  const layout = async () => {
    const overflow = await p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll(
          '.editor,dialog,.editModes,.editCoords,header,.actions,.entityPanel',
        ),
      ]
        .filter((e) => e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
    )
    assert.deepEqual(overflow, [])
  }
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  await click('新建')
  await fill('宽 X', 0)
  assert.ok(await btn('创建并编辑').isDisabled())
  await fill('宽 X', 2000000)
  assert.ok(await btn('创建并编辑').isDisabled())
  await click('取消')
  assert.match(await p.locator('.filename').innerText(), /示例/)
  await click('新建')
  await p.setViewportSize({ width: 375, height: 812 })
  await layout()
  // Some Linux fallback fonts make the three size presets wider than the dialog.
  const wider = await p.addStyleTag({
    content: '.newProject .editModes button { letter-spacing: 3px }',
  })
  await layout()
  await wider.evaluate((style) => style.remove())
  await p.setViewportSize({ width: 1366, height: 900 })
  await fill('投影名称', '空白🔧.litematic')
  await fill('作者', '离线测试')
  await p.getByLabel('目标版本').selectOption('4189')
  for (const [key, v] of [
    ['宽 X', 7],
    ['高 Y', 4],
    ['长 Z', 7],
  ])
    await fill(key, v)
  await click('创建并编辑')
  await idle()
  assert.equal(await p.locator('.filename strong').innerText(), '空白🔧.litematic')
  assert.ok(await p.getByLabel(/编辑网格/).isChecked())
  const blank = await save('导出投影 .litematic')
  assert.equal(blank.name, '空白🔧.litematic')
  assert.deepEqual(decode(blank.buffer, blank.name).parts, [])
  assert.deepEqual(decode(blank.buffer, blank.name).max, [6, 3, 6])
  await open(blank)
  await click('俯视')
  await canvas.click()
  assert.match(await status.innerText(), /石头 · 3, 0, 3/)
  await click('撤销')
  await click('重做')
  await click('新建')
  assert.match(await p.locator('dialog').innerText(), /替换当前工作区/)
  await p.keyboard.press('Escape')
  await p.locator('dialog').waitFor({ state: 'hidden' })
  assert.ok(await btn('撤销').isEnabled())
  await click('新建')
  await fill('投影名称', '只下载')
  const separate = await save('仅下载空白文件')
  assert.equal(separate.name, '只下载.litematic')
  assert.equal(decode(separate.buffer, 'separate').parts.length, 0)
  assert.ok(await btn('撤销').isEnabled())
  assert.equal(await p.locator('.filename strong').innerText(), '空白🔧.litematic')
  await p.keyboard.press('e')
  await fill('搜索方块或物品', 'rail')
  await p.locator('[data-block="minecraft:rail"]').click()
  await canvas.click({ button: 'right' })
  assert.match(await status.innerText(), /铁轨 · 3, 1, 3/)
  await p.keyboard.press('e')
  await fill('搜索方块或物品', 'hopper_minecart')
  await p.locator('[data-item="minecraft:hopper_minecart"]').click()
  await click('作为实体放置')
  await canvas.click()
  assert.match(await status.innerText(), /漏斗矿车 · 3.5, 1.0625, 3.5/)
  await fill('初速度 X', 5)
  await click('应用修改')
  assert.match(await status.innerText(), /速度/)
  await fill('初速度 X', 0.25)
  await fill('旋转角度 偏航', 35)
  await click('应用修改')
  await click('编辑槽位 3')
  await p.getByPlaceholder('搜索容器物品名称或 ID').fill('diamond')
  await p.locator('.stockResults button').first().click()
  await fill('物品数量', 5)
  await click('写入')
  await click('新增实体')
  await p.getByLabel('实体类型').selectOption('minecraft:armor_stand')
  await fill('实体坐标 X', 1.25)
  await p.getByLabel('小型').check()
  await click('坐标放置实体')
  await click('移除实体')
  await click('撤销')
  await canvas.click()
  assert.match(await status.innerText(), /已选中 漏斗矿车/)
  await p.setViewportSize({ width: 375, height: 812 })
  await layout()
  await p.setViewportSize({ width: 1366, height: 900 })
  const lens = await save('保存编辑副本 .lens')
  const orig = await decodeRecording(lens.buffer)
  assert.equal(orig.base.parts.length, 0)
  assert.equal(orig.scene.parts.length, 4)
  assert.equal(orig.scene.version, 4189)
  await open(lens)
  await click('撤销')
  await click('重做')
  const result = await save('导出投影 .litematic')
  const data = decode(result.buffer, result.name)
  assert.equal(data.author, '离线测试')
  assert.equal(data.parts.length, 4)
  const cart = data.parts.find((p) => p.id.endsWith('minecart'))
  assert.deepEqual(cart.pos, [3.5, 1.0625, 3.5])
  assert.equal(cart.items[0].count, 5)
  assert.equal(cart.items[0].slot, 3)
  assert.equal(cart.items[0].id, 'minecraft:diamond')
  assert.deepEqual(cart.nbt.Motion, [0.25, 0, 0])
  assert.deepEqual(cart.nbt.Rotation, [35, 0])
  assert.equal(data.parts.at(-1).nbt.Small, 1)
  mkdirSync('test-output', { recursive: true })
  writeFileSync('test-output/blank.litematic', blank.buffer)
  writeFileSync('test-output/project.litematic', result.buffer)
  await open(result)
  assert.deepEqual(await p.locator('.stats strong').allTextContents(), ['2', '1', '2'])
  await click('编辑')
  await click('完成并模拟')
  await idle()
  await p.locator('[data-clock]').waitFor()
  await click('+1 gt')
  await click('导出')
  const start = await save('导出模拟初态 .litematic')
  assert.deepEqual(start.buffer, result.buffer)
  assert.equal(parseNBT(inflate(result.buffer)).Metadata.TotalBlocks, 2)
  assert.deepEqual(errors, [])
  console.log(
    'PASS create, cancel, grid picking, rail placement, cart velocity and cargo, stand, undo, mobile, .lens, .litematic, simulation initial state',
  )
} finally {
  await browser.close()
}
