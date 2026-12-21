export async function resetSession(page) {
  const tab = await page.locator('nav button[aria-pressed=true]').innerText()
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  if (tab !== '模拟') await click('模拟')
  await click('重置模拟…')
  await click('清空记录并重置')
  if (tab !== '模拟') await click(tab)
}
