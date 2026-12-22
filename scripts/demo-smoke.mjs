import { HARNESS_BUILD_VERSION, VERSION } from './project-meta.mjs'
import { chromium, expect } from '@playwright/test'
import { openVoiceCenter, expectNoVoiceSettings } from './qa-ui.mjs'
import { writeFile } from 'node:fs/promises'
const url = process.env.HARNESS_URL
if (!url || new URL(url).port !== '3080') throw new Error('Use the main demo URL on port 3080.')
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, colorScheme: 'dark', locale: 'zh-CN' })
const page = await context.newPage(), errors = [], preferences = {}
page.on('pageerror', error => errors.push(error.message))
try {
  await page.goto(url); await page.waitForTimeout(1500)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  await expectNoVoiceSettings(page)
  await openVoiceCenter(page)
  await expect(page.getByRole('heading', { name: '更好的语音输入', exact: true })).toBeVisible(); await expect(page.getByText('v' + VERSION, { exact: true })).toBeVisible()
  await expect(page.locator('body')).toContainText('基于 DeepSeek 原生语音识别 API')
  await page.locator('[data-vf-center]').screenshot({ path: 'artifacts/better-voice-center-demo.png' })
  for (const name of ['历史', '词典', '偏好', '洞察']) {
    await page.getByRole('tab', { name, exact: true }).click(); await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true')
    expect(await page.locator('.vf-page-heading h2:visible').evaluate(n => parseFloat(getComputedStyle(n).fontSize))).toBeGreaterThanOrEqual(26)
    if (name === '偏好') { await expect(page.getByLabel('推理强度', { exact: true })).toBeEnabled({ timeout: 30000 }); preferences.shortcut = await page.getByRole('button', { name: '录入听写快捷键', exact: true }).innerText(); preferences.effort = await page.getByLabel('推理强度', { exact: true }).inputValue(); await expect(page.getByLabel('推理强度', { exact: true }).locator('option')).toHaveText(['关闭', '轻量 · LOW', '标准 · HIGH', '深入 · MAX']); await page.locator('[data-vf-center]').screenshot({ path: 'artifacts/better-voice-preferences-demo.png' }) }
  }
  await page.getByRole('tab', { name: '偏好', exact: true }).click()
  await page.getByText('优化提示词与试运行', { exact: true }).click()
  await page.getByText('预览最终提示词', { exact: true }).click()
  await expect(page.locator('.vf-prompt-preview')).toContainText('第一阶段：场景识别')
  await expect(page.locator('.vf-prompt-preview')).toContainText('本地场景库，每次选用一份')
  await page.getByRole('tab', { name: '洞察', exact: true }).click()
  expect(errors).toHaveLength(0)
  await writeFile('artifacts/demo-smoke.json', JSON.stringify({ version: VERSION, at: new Date().toISOString(), host: HARNESS_BUILD_VERSION, installedTarball: true, tabs: 4, changedDrafts: false, changedPreferences: false, preferences, errors, ok: true }, null, 2))
  console.log('Installed package on existing demo: PASS (four pages; drafts and preferences untouched)')
} finally { await context.close(); await browser.close() }
