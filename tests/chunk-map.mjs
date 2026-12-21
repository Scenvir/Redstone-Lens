import { resetSession } from './reset.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fixture } from './fixtures.mjs'

const parts = []
for (let x = 12; x < 20; x++)
  for (let z = 12; z < 20; z++)
    parts.push({ kind: 'block', id: 'minecraft:stone', pos: [x, 0, z], state: {} })
parts.push({
  kind: 'block',
  id: 'minecraft:lever',
  pos: [16, 1, 16],
  state: { face: 'floor', powered: 'false', facing: 'north' },
})
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1536, height: 1024 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
  const tick = (n) =>
    p.waitForFunction((t) => document.querySelector('[data-clock]')?.textContent === t + ' gt', n)
  p.setDefaultTimeout(9000)
  const map = p.locator('.chunkMap'),
    cell = (id) => map.locator('[data-chunk-cell="' + id + '"]')
  const center = async (el) => {
    const { x, y, width, height } = await el.boundingBox()
    return [x + width / 2, y + height / 2]
  }
  const scroll = () => map.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  const drag = async (from, to) => {
    await scroll()
    await p.mouse.move(...(await center(cell(from))))
    await p.mouse.down()
    await p.mouse.move(...(await center(cell(to))))
    await p.mouse.up()
  }
  const start = async (file) => {
    await p.goto(pathToFileURL(resolve('dist/Redstone-Lens.html')).href)
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    await p.locator('input[type=file]').first().setInputFiles(file)
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    await click('模拟')
    await click('模拟当前投影')
    await tick(0)
    await p.locator('.chunkPanel summary').click()
    await map.waitFor()
    await scroll()
    assert.equal(await map.getAttribute('data-occupied'), '4')
    assert.equal(await map.getAttribute('data-area'), '-1,-1,2,2')
    assert.equal(await map.locator('[data-chunk-cell]').count(), 16)
    assert.match(await p.locator('.chunkStats').innerText(), /空区块 12/)
  }
  await start(fixture({ parts, max: [31, 1, 31], name: '区块联动' }))
  const palette = () =>
    map.locator('canvas').evaluate((canvas) => {
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
      let footprint = 0,
        entities = 0,
        pins = 0
      for (let i = 0; i < pixels.length; i += 4) {
        const rgb = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2]
        if (rgb === 0x246f5f) footprint++
        if (rgb === 0xec4068) entities++
        if (rgb === 0x7146ce) pins++
      }
      return { footprint, entities, pins }
    })
  assert.ok((await palette()).footprint > 100)
  assert.equal((await palette()).entities, 0)
  const stage = p.locator('#stage canvas')
  const hash = () => stage.evaluate((c) => c.toDataURL())
  const before = await hash()
  await cell('1,1').hover()
  assert.match(await p.locator('[data-map-pos]').innerText(), /17 方块/)
  assert.ok(before !== (await hash()), 'hover changes 3D overlay')
  await p.mouse.move(20, 20)
  assert.ok(before === (await hash()), 'hover clears')
  await click('侧视')
  assert.equal(await p.locator('.mapArrow').evaluate((el) => el.style.transform), 'rotate(-90deg)')
  await click('俯视')
  assert.equal(await p.locator('.mapArrow').evaluate((el) => el.style.transform), 'rotate(0deg)')
  const [cx, cy] = await center(stage)
  await p.mouse.click(cx + 10, cy + 10)
  await map.waitFor()
  assert.equal(await cell('1,1').getAttribute('aria-pressed'), 'true')
  await p.mouse.click(cx - 10, cy - 10)
  assert.equal(await cell('0,0').getAttribute('aria-pressed'), 'true')
  await p.keyboard.press('Escape')
  assert.equal(await map.locator('[aria-pressed=true]').count(), 0)
  await drag('0,0', '1,1')
  assert.equal(await map.locator('[aria-pressed=true]').count(), 4)
  await click('边界加载')
  assert.equal(await map.locator('[data-mode=full]').count(), 4)
  assert.ok((await palette()).pins > 0)
  await click('固定范围')
  assert.equal(await map.locator('[data-mode=full]').count(), 4)
  await click('取消所选格的手动设置')
  assert.equal(await map.locator('[data-mode=entity]').count(), 4)
  assert.equal(await map.locator('[data-mode=block]').count(), 12)
  await click('涂抹')
  await click('边界加载')
  await drag('-1,0', '2,0')
  assert.equal(await map.locator('[data-mode=full]').count(), 4)
  await click('自由运行')
  assert.equal(await map.locator('[data-mode=full]').count(), 4)
  await click('全部运行')
  assert.equal(await map.locator('[data-mode=entity]').count(), 16)
  await click('平移')
  await drag('0,0', '2,0')
  await p.locator('.mapOutside').waitFor()
  await click('适应全部')
  await p.locator('.mapOutside').waitFor({ state: 'hidden' })
  await scroll()
  await cell('0,0').hover()
  await p.mouse.wheel(0, -100)
  await p.waitForFunction(() => +document.querySelector('.chunkMap').dataset.scale > 56)
  await p.getByLabel('外围圈数').selectOption('0')
  assert.equal(await map.locator('[data-chunk-cell]').count(), 4)
  assert.match(await p.locator('.chunkStats').innerText(), /空区块 0/)
  await p.getByLabel('外围圈数').selectOption('4')
  assert.equal(await map.locator('[data-chunk-cell]').count(), 100)
  for (const width of [980, 390]) {
    await p.setViewportSize({ width, height: 844 })
    assert.ok(
      await p.evaluate(() => {
        const panel = document.querySelector('.chunkPanel')
        return (
          document.documentElement.scrollWidth <= innerWidth &&
          panel.scrollWidth <= panel.clientWidth + 1
        )
      }),
    )
  }
  console.log('PASS 3D picking, camera, hover, box, stroke, presets, pan, zoom, margins, mobile')
  if (process.argv[2]) {
    await p.setViewportSize({ width: 1536, height: 1024 })
    await start(process.argv[2])
    assert.ok((await palette()).entities > 0)
    await cell('0,1').click()
    assert.match(await p.locator('[data-map-pos]').innerText(), /140 方块 · 1 实体/)
    const scale = await map.getAttribute('data-scale')
    await p.locator('.inputRow').first().locator('.switchInput').click()
    for (let i = 1; i <= 19; i++) {
      await click('+1 gt')
      await tick(i)
      assert.equal(await map.getAttribute('data-occupied'), i === 19 ? '5' : '4', 'tick ' + i)
    }
    assert.equal(await map.getAttribute('data-area'), '-2,-1,2,2')
    assert.equal(await map.getAttribute('data-scale'), scale)
    assert.doesNotMatch(await cell('-1,1').getAttribute('aria-label'), /空区块/)
    await click('固定范围')
    await click('适应全部')
    assert.equal(await map.locator('[data-mode=entity]').count(), 5)
    await resetSession(p)
    await tick(0)
    assert.equal(await map.getAttribute('data-occupied'), '4')
    assert.equal(await map.getAttribute('data-area'), '-1,-1,2,2')
    assert.equal(await cell('-1,1').getAttribute('data-mode'), 'entity')
    await click('固定范围')
    assert.equal(await cell('-1,1').getAttribute('data-mode'), 'block')
    console.log('PASS bomber 4 to 5 chunks at 19 gt, stable viewport, reset')
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
