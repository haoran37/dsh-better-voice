import { expect } from '@playwright/test'
export async function openVoiceCenter(page) {
  if (await page.locator('[data-vf-center]').isVisible()) return
  await page.getByRole('button', { name: '插件', exact: true }).click()
  const card = page.locator('[data-plugin-package="dsh-better-voice"]')
  await expect(card).toBeVisible({ timeout: 15000 })
  await card.getByRole('button', { name: /更好的语音输入/ }).click()
  await expect(page.locator('[data-vf-center]')).toBeVisible({ timeout: 15000 })
}
export async function expectNoVoiceSettings(page) {
  await page.getByRole('button', { name: '账号菜单', exact: true }).click()
  await page.getByRole('menuitem', { name: /^设置/ }).click()
  await expect(page.getByRole('button', { name: '语音输入', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
}
