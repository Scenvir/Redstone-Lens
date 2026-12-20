import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { decodeRecording } from '../src/recording.ts'
import { createSchematic } from '../src/schematic.ts'

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})
try {
  const desktop = { width: 1366, height: 900 }
  const context = await browser.newContext({ viewport: desktop, acceptDownloads: true })
  const p = await context.newPage()
  const errors = []
  p.setDefaultTimeout(14000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('request', (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url())
  })
  const click = (name) => p.getByRole('button', { name, exact: true }).first().click()
  const key = (k) => p.keyboard.press(k)
  const file = p.locator('input[type=file]').first()
  const idle = async () => {
    await p.locator('.overlay').waitFor({ state: 'hidden' })
    assert.deepEqual(await p.locator('[role=alert]').allTextContents(), [])
    assert.deepEqual(errors, [])
  }
  const dirty = async (value) => {
    await p.locator('[data-unsaved]').waitFor({ state: value ? 'visible' : 'hidden' })
    assert.equal(
      await p.evaluate(
        () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
      ),
      value,
    )
  }
  const confirm = async (accept, fn, pattern = /未保存/) => {
    const dialog = p.waitForEvent('dialog')
    const result = fn()
    const d = await dialog
    assert.match(d.message(), pattern)
    if (accept) await d.accept()
    else await d.dismiss()
    await result
  }
  const save = async () => {
    const next = p.waitForEvent('download')
    await key('Control+s')
    const download = await next
    assert.match(download.suggestedFilename(), /\.lens$/)
    await idle()
    const buffer = readFileSync(await download.path())
    return { buffer, name: download.suggestedFilename(), mimeType: 'application/octet-stream' }
  }
  const drop = () =>
    p.evaluate(
      (bytes) => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([new Uint8Array(bytes)], '替换.litematic'))
        document
          .querySelector('main')
          .dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
      },
      Array.from(createSchematic({ name: '替换', author: '', size: [5, 5, 5], version: 4189 })),
    )
  const dialog = p.locator('.workspaceHelp')
  const auto = dialog.getByRole('checkbox')
  await p.goto(new URL('../dist/Redstone-Lens.html', import.meta.url).href)
  await idle()
  await click('新建')
  await p.getByLabel('投影名称', { exact: true }).fill('安全测试')
  await click('创建并编辑')
  await idle()
  await dirty(false)
  await click('俯视')
  await p.locator('#stage canvas').click()
  await dirty(true)
  await key('F1')
  await dialog.waitFor()
  assert.ok(!(await auto.isChecked()))
  await p.setViewportSize({ width: 375, height: 812 })
  assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth + 1))
  await p.setViewportSize(desktop)
  await key('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await confirm(false, drop)
  await idle()
  await dirty(true)
  assert.match(await p.locator('.filename strong').innerText(), /安全测试/)
  await click('新建')
  await confirm(false, () => click('创建并编辑'))
  await dirty(true)
  await key('Control+z')
  await dirty(false)
  await key('Control+y')
  await dirty(true)
  // Fail the browser download before it is dispatched.
  await p.evaluate(() => {
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () {
      HTMLAnchorElement.prototype.click = click
      throw new Error('模拟下载失败')
    }
  })
  await key('Control+s')
  await p.getByText('模拟下载失败', { exact: false }).first().waitFor()
  await dirty(true)
  const saved = await save()
  const decoded = await decodeRecording(saved.buffer)
  assert.equal(decoded.record.edits.length, 1)
  assert.equal(decoded.scene.parts[0].id, 'minecraft:stone')
  await dirty(false)
  await file.setInputFiles(saved)
  await idle()
  await key('Control+z')
  await dirty(true)
  await key('Control+y')
  await dirty(false)
  await key('Control+z')
  await dirty(true)
  await click('俯视')
  await p.locator('#stage canvas').click()
  await dirty(true)
  console.log('PASS cancel replacement, save failure, Ctrl+S, undo/redo and new branch')
  await click('快捷键与本机草稿')
  await auto.check()
  await dialog.getByText('本机草稿已更新').waitFor()
  await click('关闭')
  await dirty(true)
  // A stale tab must neither replace nor delete a more recent backup.
  const second = await context.newPage()
  second.setDefaultTimeout(14000)
  second.on('pageerror', (e) => errors.push(e.message))
  await second.goto(p.url())
  await second.locator('.overlay').waitFor({ state: 'hidden' })
  await second.keyboard.press('F1')
  await second.getByRole('button', { name: '恢复草稿' }).waitFor()
  // Saving identical edits again creates a new revision.
  await key('F1')
  await auto.uncheck()
  await confirm(true, () => auto.check(), /替换本页/)
  await dialog.getByText('本机草稿已更新').waitFor()
  second.once('dialog', (d) => d.accept())
  await second.locator('.workspaceHelp').getByRole('checkbox').check()
  await second
    .getByText(/其他窗口已修改/, { exact: false })
    .first()
    .waitFor()
  assert.equal(await second.locator('.workspaceHelp').getByRole('checkbox').isChecked(), false)
  await second.close()
  await click('关闭')
  // Abort the metadata write after the changed payload was already queued.
  // The previous single-block backup must still be present after reload.
  await p.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (bytes, path) {
      if (this.name === 'draft' && path?.endsWith('/info')) {
        IDBObjectStore.prototype.put = put
        throw new DOMException('test quota', 'QuotaExceededError')
      }
      return put.call(this, bytes, path)
    }
  })
  await key('Control+z')
  await key('F1')
  await dialog.getByText(/备份失败/).waitFor()
  assert.equal(await auto.isChecked(), false)
  await click('关闭')
  await dirty(true)
  console.log('PASS concurrent tabs and atomic rollback after a simulated quota error')
  await confirm(true, drop)
  await idle()
  await dirty(false)
  assert.match(await p.locator('.filename strong').innerText(), /替换/)
  await key('F1')
  assert.ok(!(await auto.isChecked()))
  await click('关闭')
  await p.reload()
  await idle()
  await key('F1')
  await click('恢复草稿')
  await idle()
  await dirty(true)
  assert.match(await p.locator('.filename strong').innerText(), /安全测试/)
  const restored = await decodeRecording((await save()).buffer)
  assert.deepEqual(restored.scene.parts, decoded.scene.parts)
  await dirty(false)
  await key('F1')
  await confirm(true, () => click('删除草稿'), /删除本机草稿/)
  await dialog.getByText('本机草稿已删除').waitFor()
  await p.reload()
  await idle()
  await key('F1')
  await dialog.waitFor()
  assert.equal(await dialog.getByText('恢复草稿').count(), 0)
  await click('关闭')
  assert.deepEqual(errors, [])
  console.log(
    'PASS opt-in backup, dirty flag, file switch, reload, recovery, deletion, mobile help',
  )
} finally {
  await browser.close()
}
