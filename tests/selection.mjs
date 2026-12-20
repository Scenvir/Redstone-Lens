import { chromium } from 'playwright-core'
import { fixture } from './fixtures.mjs'
import { readFileSync } from 'node:fs'
import { decodeRecording } from '../src/recording.ts'
import assert from 'node:assert/strict'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 900 } })
  const errors = []
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const button = (name) => p.getByRole('button', { name, exact: true }).first()
  const click = (name) => button(name).click()
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
  }
  const open = async (file, n = 0) => {
    await p.locator('input[type=file]').nth(n).setInputFiles(file)
    await idle()
  }
  const save = async () => {
    const dl = p.waitForEvent('download')
    await click('保存编辑副本 .lens')
    const buffer = readFileSync(await (await dl).path())
    await idle()
    return { buffer, ...(await decodeRecording(buffer)) }
  }
  const canvas = p.locator('#stage canvas')
  const status = async (re) =>
    assert.match(await p.locator('.editor [role=status]').innerText(), re)
  const point = async (field, pos) => {
    for (const [i, n] of pos.entries())
      await p.getByLabel(field + ' ' + 'XYZ'[i], { exact: true }).fill(String(n))
  }
  const block = (x, type, count = 7, id = 'chest') => ({
    kind: 'block',
    pos: [x, 0, 1],
    id: 'minecraft:' + id,
    state: { facing: 'south', type, waterlogged: 'false' },
    nbt: { Items: [{ Slot: 1, id: 'minecraft:diamond', count }] },
  })
  const file = fixture({ name: 'test-chests', max: [2, 0, 2], parts: [block(1, 'single')] })
  const pair = fixture({
    name: 'pair',
    max: [4, 0, 2],
    parts: [block(1, 'right', 4), block(2, 'left', 11)],
  })
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  await open(file)
  await click('编辑')
  await click('俯视')
  await click('选区编辑')
  await canvas.click()
  await canvas.click()
  await status(/角点 B · 1, 0, 1/)
  await p.keyboard.press('Control+c')
  await status(/已复制 1/)
  await canvas.click()
  await p.keyboard.press('Control+v')
  await status(/被占用/)
  await canvas.click({ button: 'right' })
  await p.keyboard.press('Control+v')
  await status(/已粘贴 1/)
  await click('撤销')
  assert.ok(await button('撤销').isDisabled())
  await click('重做')
  assert.equal((await save()).scene.parts[1].pos[1], 1)
  await open(pair)
  await click('编辑')
  await click('选区编辑')
  await point('角点 A', [2, 0, 1])
  await point('角点 B', [1, 0, 1])
  await click('复制选区')
  await point('落点', [3, 0, 0])
  await p.getByLabel('选区旋转').selectOption('1')
  await p.getByLabel('选区镜像').selectOption('x')
  await click('粘贴副本')
  await status(/已粘贴 2/)
  const copy = await save()
  assert.equal(copy.record.edits[0].op, 'copy')
  assert.equal(copy.record.edits[0].snapshot, 0)
  assert.deepEqual(
    copy.scene.parts.slice(-2).map((p) => [p.pos, p.state.type, p.state.facing, p.items[0].count]),
    [
      [[3, 0, 1], 'left', 'west', 4],
      [[3, 0, 0], 'right', 'west', 11],
    ],
  )
  await click('原位变换')
  await status(/已原位变换 2/)
  await p.locator('.selectionInfo').filter({ hasText: '1 × 1 × 2' }).waitFor()
  await p.getByText(/绿框表示移动范围/).waitFor()
  await click('撤销')
  await point('落点', [0, 1, 0])
  await p.getByLabel('选区旋转').selectOption('1')
  await p.getByLabel('选区镜像').selectOption('x')
  await click('移动选区到落点')
  await status(/已移动 2 个方块 · 1 步/)
  const moved = await save()
  assert.deepEqual(
    moved.record.edits.map((e) => e.op),
    ['copy', 'move'],
  )
  assert.ok(!moved.record.edits.some((e) => 'batch' in e))
  assert.deepEqual(
    moved.scene.parts
      .filter((p) => p.pos[1] === 1)
      .map((p) => [p.pos, p.state.type, p.state.facing, p.items[0].count]),
    [
      [[0, 1, 1], 'left', 'west', 4],
      [[0, 1, 0], 'right', 'west', 11],
    ],
  )
  await click('撤销')
  await p.locator('.selectionInfo').filter({ hasText: '2 × 1 × 1' }).waitFor()
  await click('重做')
  await p.locator('.selectionInfo').filter({ hasText: '1 × 1 × 2' }).waitFor()
  await click('撤销')
  await p.locator('.selectionInfo').filter({ hasText: '2 × 1 × 1' }).waitFor()
  await point('角点 A', [1, 0, 1])
  await point('角点 B', [2, 0, 1])
  await p.getByLabel('替换来源').selectOption('minecraft:chest')
  await click('替换 2 格')
  const replaced = await save()
  assert.equal(replaced.record.edits.at(-1).op, 'replace')
  assert.equal(replaced.scene.parts.filter((p) => p.id === 'minecraft:stone').length, 2)
  await p.setViewportSize({ width: 390, height: 844 })
  await p.waitForTimeout(120)
  assert.deepEqual(
    await p.evaluate(() =>
      [...document.querySelectorAll('.editor,.regionCoords,.selectionPanel,.editModes,.replaceRow')]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className),
    ),
    [],
  )
  await p.setViewportSize({ width: 1366, height: 900 })
  await open({ name: 'copy.lens', mimeType: 'application/octet-stream', buffer: copy.buffer })
  await click('撤销')
  assert.ok(await button('撤销').isDisabled())
  await click('重做')
  await click('完成并模拟')
  await idle()
  await click('+1 gt')
  await p.waitForFunction(() => document.querySelector('[data-clock]').textContent === '1 gt')
  await click('退出模拟')
  console.log(
    'PASS selection picking, collision, rotation, mirror, inventory, replacement, undo, save, simulation and mobile',
  )
  const sample = async () =>
    canvas.evaluate((el) => {
      const gl = el.getContext('webgl2'),
        w = el.width,
        h = el.height
      const side = Math.floor(Math.min(w, h) / 4)
      const buf = new Uint8Array(side * side * 4)
      gl.readPixels(
        Math.floor((w - side) / 2),
        Math.floor((h - side) / 2),
        side,
        side,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        buf,
      )
      const colors = new Set()
      for (let i = 0; i < buf.length; i += 4)
        if (buf[i + 3] === 255) colors.add(buf[i] * 65536 + buf[i + 1] * 256 + buf[i + 2])
      return colors.size
    })
  for (const jar of process.argv.slice(2)) {
    await open(file)
    await open(jar, 1)
    await click('正视')
    const shades = await sample()
    assert.ok(shades > 8, 'expected chest texture, got ' + shades + ' colors')
    await click('模拟')
    await click('模拟当前投影')
    await idle()
    await click('正视')
    await click('+1 gt')
    await p.waitForFunction(() => document.querySelector('[data-clock]').textContent === '1 gt')
    assert.equal(await sample(), shades)
    await click('退出模拟')
    await open(pair)
    await click('正视')
    assert.ok((await sample()) > 8)
    console.log('PASS textured single/double chest, static/live', shades, jar)
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
