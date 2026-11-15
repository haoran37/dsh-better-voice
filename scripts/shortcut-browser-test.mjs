import { VERSION } from './project-meta.mjs'
import { chromium, expect } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { openVoiceCenter } from './qa-ui.mjs'
const url = process.env.HARNESS_URL
if (!url || new URL(url).port !== '3081') throw new Error('Use the isolated QA profile on port 3081.')
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + resolve('artifacts/speech-fixture.wav')] })
const context = await browser.newContext({ locale: 'zh-CN', permissions: ['microphone'], viewport: { width: 1280, height: 1000 } })
await context.addInitScript(() => {
  window.__testStreams = []
  window.__testKeys = []
  for (const type of ['keydown', 'keyup']) window.addEventListener(type, event => { window.__testKeys.push({ type, key: event.key, code: event.code, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey, altGraph: event.getModifierState('AltGraph') }); if (window.__testKeys.length > 100) window.__testKeys.shift() }, true)
  const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (...args) => { const stream = await get(...args); window.__testStreams.push(stream); return stream }
})
const page = await context.newPage(), errors = [], report = { version: VERSION, at: new Date().toISOString(), cases: [] }
page.on('pageerror', error => errors.push(error.message))
const binding = async (key, label) => {
  await openVoiceCenter(page); await page.getByRole('tab', { name: '偏好', exact: true }).click()
  if (!key) await page.getByRole('button', { name: '恢复左 Alt', exact: true }).click()
  else { await page.getByRole('button', { name: '录入听写快捷键', exact: true }).click(); await page.keyboard.press(key) }
  await expect(page.getByRole('button', { name: '录入听写快捷键', exact: true })).toHaveText(label ?? '左 Alt')
  const save = page.getByRole('button', { name: '保存偏好', exact: true })
  if (await save.isEnabled()) { await save.click(); await expect(page.locator('[data-vf-preferences]')).toContainText('偏好已保存') }
}
try {
  await page.goto(url); await page.waitForTimeout(1500)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  const editor = page.locator('[data-composer-input=true]'), composer = page.locator('[data-vf-composer]')
  const conversation = async () => { await page.getByRole('button', { name: '新建会话', exact: true }).first().click(); await editor.fill('快捷键检查。') }
  const cancel = async () => {
    await page.keyboard.press('Escape'); await expect(composer).toBeHidden(); await expect(editor).toHaveText('快捷键检查。')
    await expect.poll(() => page.evaluate(() => window.__testStreams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true)
  }
  for (const [key, label] of [['ShiftLeft', '左 Shift'], ['ShiftRight', '右 Shift'], ['MetaLeft', '左 Win'], ['MetaRight', '右 Win']]) await binding(key, label)
  report.cases.push({ name: 'both Shift and Win sides capture and save with distinct keycaps', ok: true })
  for (const [key, other, label] of [['ControlLeft', 'ControlRight', '左 Ctrl'], ['ControlRight', 'ControlLeft', '右 Ctrl'], ['AltLeft', 'AltRight', '左 Alt'], ['AltRight', 'AltLeft', '右 Alt']]) {
    await binding(key, label); await conversation()
    await page.keyboard.press(other); await expect(composer).toBeHidden()
    for (const combo of ['ControlLeft+C', 'ControlRight+A', 'AltLeft+KeyX', 'AltRight+KeyX']) { await page.keyboard.press(combo); await expect(composer).toBeHidden() }
    await page.keyboard.press('Escape'); await editor.click()
    await page.keyboard.down(key); await expect(composer).toBeHidden(); await page.keyboard.up(key)
    await expect(page.getByRole('button', { name: '结束听写', exact: true })).toBeVisible({ timeout: 10000 })
    await page.keyboard.press(other); await expect(composer).toBeVisible()
    await cancel()
    report.cases.push({ name: key + ': capture/save, release to record, opposite side and ordinary combinations do not toggle', ok: true })
  }
  await binding('ControlLeft+AltRight', '左 Ctrl右 Alt'); await conversation()
  for (const combo of ['ControlRight+AltRight', 'ControlLeft+AltLeft']) { await page.keyboard.press(combo); await expect(composer).toBeHidden() }
  await page.keyboard.down('ControlLeft'); await page.keyboard.down('AltRight'); await page.keyboard.up('ControlLeft'); await expect(composer).toBeHidden(); await page.keyboard.up('AltRight')
  await expect(page.getByRole('button', { name: '结束听写', exact: true })).toBeVisible({ timeout: 10000 }); await cancel()
  report.cases.push({ name: 'left Ctrl + right Alt requires both correct sides and all releases', ok: true })
  await binding('ControlRight+ShiftLeft+K', '右 Ctrl左 ShiftK'); await conversation()
  await page.keyboard.press('ControlLeft+ShiftLeft+K'); await expect(composer).toBeHidden()
  await page.keyboard.press('ControlRight+ShiftLeft+K')
  await expect(page.getByRole('button', { name: '结束听写', exact: true })).toBeVisible({ timeout: 10000 }); await cancel()
  report.cases.push({ name: 'right Ctrl + left Shift + K uses physical side matching and Host conflict checks', ok: true })
  await binding('AltRight', '右 Alt'); await conversation()
  await page.keyboard.press('AltRight'); await expect(page.getByRole('button', { name: '结束听写', exact: true })).toBeVisible()
  await page.waitForTimeout(4500); await page.keyboard.press('AltLeft'); await expect(composer).toHaveAttribute('data-phase', 'recording')
  await page.keyboard.press('AltRight'); await expect(editor).toBeVisible({ timeout: 60000 }); await expect(editor).toContainText('DeepSeek')
  report.cases.push({ name: 'right Alt stops recording and inserts real ASR/AI output; left Alt does not stop it', ok: true, text: await editor.innerText() })
  await binding(); expect(errors).toHaveLength(0)
  report.ok = true; console.log(JSON.stringify(report, null, 2))
} catch (error) { report.error = error.message; report.keys = await page.evaluate(() => window.__testKeys); console.error(JSON.stringify(report.keys)); await page.screenshot({ path: 'artifacts/shortcut-failure.png', fullPage: true }); throw error }
finally { report.errors = errors; await writeFile('artifacts/shortcut-browser-test.json', JSON.stringify(report, null, 2)); await context.close(); await browser.close() }
