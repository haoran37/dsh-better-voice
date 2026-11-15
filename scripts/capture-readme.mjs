import { chromium, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { openVoiceCenter } from './qa-ui.mjs'

const url = process.env.HARNESS_URL
if (!url || new URL(url).port !== '3082') throw new Error('Use the isolated showcase profile on port 3082.')
await mkdir('media', { recursive: true }); await mkdir('artifacts/readme', { recursive: true })
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge', headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 2, locale: 'zh-CN', colorScheme: 'dark' })
const errors = []
page.on('pageerror', error => errors.push(error.message))
const highlight = async (target, number) => {
  await target.evaluate((node, number) => {
    const box = node.getBoundingClientRect(), badge = document.createElement('div')
    badge.className = 'readme-guide-mark'; badge.textContent = String(number)
    Object.assign(badge.style, { position: 'fixed', left: Math.max(3, box.x - 11) + 'px', top: Math.max(3, box.y - 11) + 'px', width: '25px', height: '25px', borderRadius: '50%', background: '#c76942', color: '#fff', font: '600 14px/25px system-ui', textAlign: 'center', zIndex: '2147483646', pointerEvents: 'none', boxShadow: '0 1px 5px #0004' })
    node.dataset.readmeStyle = node.getAttribute('style') ?? ''
    node.style.boxShadow = '0 0 0 2px #c76942'; node.classList.add('readme-guide-target')
    document.body.append(badge)
  }, number)
}
const unmark = () => page.evaluate(() => {
  document.querySelectorAll('.readme-guide-mark').forEach(node => node.remove())
  document.querySelectorAll('.readme-guide-target').forEach(node => { node.setAttribute('style', node.dataset.readmeStyle); node.classList.remove('readme-guide-target'); delete node.dataset.readmeStyle })
})
const shot = async (target, path, padding = 18) => {
  await target.scrollIntoViewIfNeeded()
  const rect = await target.boundingBox()
  const x = Math.max(0, Math.floor(rect.x - padding)), y = Math.max(0, Math.floor(rect.y - padding))
  await page.screenshot({ path, clip: { x, y, width: Math.min(1280 - x, Math.ceil(rect.width + padding * 2)), height: Math.ceil(rect.height + padding * 2) } })
}
try {
  await page.goto(url)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  const plugins = page.getByRole('button', { name: '插件', exact: true })
  await plugins.click()
  const card = page.locator('[data-plugin-package="dsh-better-voice"]')
  await expect(card).toBeVisible({ timeout: 20000 })
  await expect(card).toContainText('DeepSeek 原生语音识别 API')
  const add = page.getByRole('button', { name: '添加插件', exact: true })
  await highlight(plugins, 1); await highlight(add, 2)
  await page.screenshot({ path: 'media/install-entry.png', clip: { x: 0, y: 0, width: 1280, height: 290 } })
  await unmark(); await add.click()
  const dialog = page.getByRole('dialog'), input = dialog.getByLabel('包名或地址', { exact: true })
  await input.fill('dsh-better-voice')
  const install = dialog.getByRole('button', { name: '安装', exact: true })
  await expect(install).toBeEnabled()
  await highlight(input, 1); await highlight(install, 2)
  await shot(dialog, 'media/install-package.png')
  await unmark(); await page.keyboard.press('Escape'); await expect(dialog).toBeHidden()
  await shot(card, 'media/install-open.png', 4)
  await openVoiceCenter(page)
  await page.getByRole('tab', { name: '词典', exact: true }).click()
  await expect(page.locator('.vf-term-card')).toHaveCount(0)
  await page.getByRole('button', { name: '新词', exact: true }).click()
  await page.getByLabel('标准词', { exact: true }).fill('DeepSeek')
  for (const alias of ['迪普西克', '低普希克']) {
    await page.getByLabel('添加别名', { exact: true }).fill(alias)
    await page.getByLabel('添加别名', { exact: true }).press('Enter')
  }
  await shot(page.getByRole('dialog'), 'media/dictionary.png', 32)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.locator('.vf-term-card')).toHaveCount(0)
  await page.getByRole('tab', { name: '偏好', exact: true }).click()
  await expect(page.getByLabel('推理强度', { exact: true })).toBeEnabled({ timeout: 30000 })
  await page.setViewportSize({ width: 1280, height: 1220 })
  await page.locator('[data-vf-preferences]').scrollIntoViewIfNeeded()
  const center = await page.locator('[data-vf-center]').boundingBox()
  await page.screenshot({ path: 'media/preferences.png', clip: { x: Math.max(0, Math.floor(center.x - 14)), y: Math.max(0, Math.floor(center.y - 14)), width: Math.min(1280 - center.x + 14, Math.ceil(center.width + 28)), height: 710 } })
  if (errors.length) throw new Error(errors.join('; '))
  await writeFile('artifacts/readme/capture.json', JSON.stringify({ at: new Date().toISOString(), screenshots: ['install-entry.png', 'install-package.png', 'install-open.png', 'dictionary.png', 'preferences.png'], interface: 'Harness shared plugin manager', published: false, installClicked: false, changedPreferences: false, dictionarySaved: false, errors, ok: true }, null, 2))
  console.log('Captured installation guidance, dictionary editor and preferences; no install or configuration writes.')
} catch (error) {
  await page.screenshot({ path: 'artifacts/readme/failure.png' })
  throw error
} finally { await browser.close() }
