import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { fixture } from './fixtures.mjs'
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 850 } })
  p.setDefaultTimeout(10000)
  const errors = []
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
  const open = async (f, index = 0) => {
    await p.locator('input[type=file]').nth(index).setInputFiles(f)
    await idle()
  }
  const tab = (name) => p.locator('.categories').getByRole('button', { name, exact: true }).click()
  const inv = async () => {
    await p.keyboard.press('e')
    await p.locator('.brushGrid').waitFor()
  }
  const block = (id) => p.locator('[data-block="minecraft:' + id + '"]')
  const item = (id) => p.locator('[data-item="minecraft:' + id + '"]')
  const search = (t) => p.getByLabel('搜索方块或物品').fill(t)
  const file = fixture({
    name: 'barrel',
    max: [2, 0, 2],
    parts: [
      {
        id: 'minecraft:barrel',
        kind: 'block',
        pos: [1, 0, 1],
        state: { facing: 'up', open: 'false' },
        nbt: { Items: [{ Slot: 0, id: 'minecraft:diamond', count: 8 }] },
      },
    ],
  })
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  await open(file)
  await click('编辑')
  await click('俯视')
  await inv()
  for (const name of ['建筑', '自然', '功能', '红石', '运输', '工具', '实体', '杂项', '本投影']) {
    await tab(name)
    assert.ok(await p.locator('.brushCell').count(), name)
  }
  await tab('工具')
  await click('收藏 钻石镐')
  await tab('实体')
  await click('收藏 漏斗矿车')
  await tab('收藏')
  assert.equal(await p.locator('.brushCell').count(), 2)
  await item('hopper_minecart').click()
  await p.locator('#stage canvas').click({ button: 'right' })
  assert.match(await p.locator('.stockRow').innerText(), /将替换 钻石 × 8/)
  assert.ok(await button('撤销').isDisabled())
  await click('编辑槽位 3')
  await click('满组')
  assert.equal(await p.getByLabel('物品数量').inputValue(), '1')
  await click('写入')
  assert.match(await button('编辑槽位 3').getAttribute('title'), /漏斗矿车 × 1/)
  assert.match(await button('编辑槽位 0').getAttribute('title'), /钻石 × 8/)
  await click('撤销')
  assert.match(await button('编辑槽位 3').getAttribute('title'), /空/)
  await p.reload()
  await idle()
  await click('编辑')
  await inv()
  await tab('最近使用')
  assert.equal(await item('hopper_minecart').count(), 1)
  await tab('收藏')
  assert.equal(await p.locator('.brushCell').count(), 2)
  await click('取消收藏 钻石镐')
  assert.equal(await p.locator('.brushCell').count(), 1)
  await tab('红石')
  await search('红石粉')
  await block('redstone_wire').click()
  assert.match(await p.locator('.held').innerText(), /minecraft:redstone_wire/)
  await inv()
  await tab('最近使用')
  assert.equal(
    await p.locator('.brushCell button').first().getAttribute('data-block'),
    'minecraft:redstone_wire',
  )
  await tab('全部')
  const layout = async () => {
    await p.setViewportSize({ width: 375, height: 800 })
    assert.deepEqual(
      await p.evaluate(() =>
        [...document.querySelectorAll('.editor,.categories,.brushGrid,.brushCell,.stockChoice')]
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => n.className),
      ),
      [],
    )
    await p.setViewportSize({ width: 1366, height: 850 })
  }
  console.log('basic', await p.locator('.catalogHint').innerText())
  await layout()
  await click('完成编辑')
  for (const jar of process.argv.slice(2)) {
    await open(jar, 1)
    await click('编辑')
    await inv()
    console.log(jar, await p.locator('.catalogHint').innerText())
    assert.ok(parseInt(await p.locator('.catalogHint').innerText()) > 900)
    await tab('实体')
    await search('chest_boat')
    assert.ok(await item('oak_chest_boat').isVisible())
    await layout()
    await tab('工具')
    await search('netherite_pickaxe')
    assert.equal(await item('netherite_pickaxe').count(), 1)
    await tab('全部')
    await search('crafter')
    assert.match(await block('crafter').innerText(), /部分配方/)
    await search('sculk_sensor')
    assert.match(await block('sculk_sensor').innerText(), /仅静态/)
    await click('完成编辑')
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS offline categories, stock-only pick, favorites, undo, persistence, hotbar, mobile and JAR catalogs',
  )
} finally {
  await browser.close()
}
