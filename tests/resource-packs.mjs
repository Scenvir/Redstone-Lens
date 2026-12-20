// Offline local assets only. No game resources are stored in test output.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { basename, join } from 'node:path'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { zipSync } from 'fflate'
import { resourceFiles } from '../src/assets.ts'
import { fixture } from './fixtures.mjs'

const root = process.argv[2]
assert.ok(root, 'Pass your local .minecraft directory as the first argument')
const versions = process.argv.slice(3)
const folder = join(root, 'versions')
const zip = (name, buffer) => ({ name, mimeType: 'application/zip', buffer: Buffer.from(buffer) })
let packages = 0,
  recognized = 0,
  blockPacks = 0
for (const version of readdirSync(folder)) {
  const packs = join(folder, version, 'resourcepacks')
  if (!existsSync(packs)) continue
  for (const name of readdirSync(packs).filter((n) => /\.zip$/i.test(n))) {
    const files = Object.keys(resourceFiles(readFileSync(join(packs, name)), true))
    packages++
    if (files.length) recognized++
    if (files.some((n) => n.includes('/textures/block/'))) blockPacks++
  }
}
console.log({ packages, recognized, blockPacks })
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  for (const v of versions.length ? versions : ['1.20.1', '1.21.4-Fabric', '26.4-Fabric']) {
    const p = await browser.newPage({ viewport: { width: 1366, height: 850 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('request', (r) => {
      if (/^https?:/.test(r.url())) errors.push(r.url())
    })
    const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
    const idle = async () => {
      await p.locator('.overlay').waitFor({ state: 'hidden' })
      assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
      assert.deepEqual(errors, [])
      await p.evaluate(
        () =>
          new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
      )
    }
    const open = async (f, i = 0) => {
      await p.locator('input[type=file]').nth(i).setInputFiles(f)
      await idle()
    }
    const overlay = async (file, bad = false) => {
      await click('材质管理')
      const chooser = p.waitForEvent('filechooser')
      await click('叠加资源包 ZIP')
      await (await chooser).setFiles(file)
      if (bad) {
        await p
          .getByRole('alert')
          .filter({ hasText: /没有可用的材质数据/ })
          .waitFor()
        await click('关闭提示')
        await click('关闭材质管理')
      }
      await idle()
    }
    const stone = fixture({
      name: 'stone',
      max: [0, 0, 0],
      parts: [{ kind: 'block', id: 'minecraft:stone', pos: [0, 0, 0], state: {} }],
    })
    // Read only the rendered block inside the viewport, without any DOM text.
    const pixels = async () =>
      p.locator('#stage canvas').evaluate((c) => {
        const gl = c.getContext('webgl2')
        const buf = new Uint8Array(128 * 128 * 4)
        gl.readPixels(
          Math.floor(c.width / 2) - 64,
          Math.floor(c.height / 2) - 64,
          128,
          128,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          buf,
        )
        if (gl.isContextLost() || !buf.some((v, i) => i % 4 === 3 && v)) throw Error('empty frame')
        return Array.from(buf)
      })
    const delta = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / (128 * 128 * 3)
    const equal = async (expected) => {
      const diff = delta(await pixels(), expected)
      assert.ok(diff < 0.5, 'Unexpected mean channel difference ' + diff)
    }
    const jar = join(folder, v, v + '.jar')
    const index = JSON.parse(readFileSync(join(folder, v, v + '.json'))).assetIndex.id
    const hash = JSON.parse(readFileSync(join(root, 'assets/indexes', index + '.json'))).objects[
      'minecraft/resourcepacks/programmer_art.zip'
    ].hash
    const art = readFileSync(join(root, 'assets/objects', hash.slice(0, 2), hash))
    const files = resourceFiles(art, true)
    const path = 'assets/minecraft/textures/block/stone.png'
    assert.ok(files[path])
    await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
    await idle()
    await open(stone)
    await open(jar, 1)
    await click('俯视')
    await idle()
    const original = await pixels()
    await overlay(zip('programmer_art.zip', art))
    const replaced = await pixels()
    const diff = delta(replaced, original)
    console.log(v, 'stone mean channel difference', diff)
    assert.ok(diff > 2)
    await click('材质管理')
    await click('恢复基础材质')
    await idle()
    await equal(original)
    await overlay(zip('wrapped.zip', zipSync({ ['pack/' + path]: files[path] })))
    await equal(replaced)
    await overlay(
      zip('unrelated.zip', zipSync({ 'assets/other/textures/block/stone.png': files[path] })),
      true,
    )
    await equal(replaced)
    await click('材质管理')
    await click('记住当前材质')
    await p.getByText('已记住当前材质', { exact: true }).waitFor()
    await p.reload()
    await p.getByText('本地材质', { exact: true }).waitFor()
    await idle()
    await open(stone)
    await click('俯视')
    await idle()
    await equal(replaced)
    console.log(
      'PASS overlay, restore, wrapped zip, rejected unsupported pack, cached reload',
      basename(jar),
      Object.keys(files).length,
      'resources',
    )
    const extra = join(folder, '1.5.4/resourcepacks/FreshAnimations_v1.9.2.zip')
    if (v === '1.20.1' && existsSync(extra)) {
      // The offline page disallows fetch, including blob URLs. Capture the
      // bitmap passed to the icon URL and check the rendered CSS uses it.
      await p.evaluate(() => {
        const create = URL.createObjectURL
        window.icons = new Map()
        URL.createObjectURL = (file) => {
          const url = create.call(URL, file)
          if (file.type === 'image/png') window.icons.set(url, file)
          return url
        }
      })
      await open(jar, 1)
      await overlay(extra)
      await click('编辑')
      await p.keyboard.press('e')
      await p.getByLabel('搜索方块或物品').fill('creeper_head')
      const item = p.locator('.brushCell [data-block="minecraft:creeper_head"] .item')
      const downloaded = await item.evaluate(async (el) => {
        const url = el.style.backgroundImage.split('"')[1]
        const img = new Image()
        img.src = url
        await img.decode()
        return Array.from(new Uint8Array(await window.icons.get(url).arrayBuffer()))
      })
      const key = 'assets/minecraft/textures/entity/creeper/creeper.png'
      const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
      const actual = digest(Buffer.from(downloaded))
      assert.equal(actual, digest(resourceFiles(readFileSync(extra), true)[key]))
      assert.notEqual(actual, digest(resourceFiles(readFileSync(jar))[key]))
      console.log('PASS third-party creeper head icon bytes', basename(extra))
    }
    assert.deepEqual(errors, [])
    await p.close()
  }
} finally {
  await browser.close()
}
