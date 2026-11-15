import { VERSION } from './project-meta.mjs'
import { chromium, expect } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const url = process.env.HARNESS_URL
if (!url || new URL(url).port !== '3081') throw new Error('Use the isolated QA profile on port 3081.')
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve('artifacts/speech-fixture.wav')}`] })
const context = await browser.newContext({ viewport: { width: 1200, height: 850 }, permissions: ['microphone'], locale: 'zh-CN', colorScheme: 'dark' })
const page = await context.newPage(), errors = [], report = { checkedAt: new Date().toISOString(), version: VERSION }
page.on('pageerror', error => errors.push(error.message))
const saved = () => page.evaluate(() => new Promise((resolve, reject) => {
  const req = indexedDB.open('dsh-better-voice', 3)
  req.onsuccess = () => { const db = req.result, tx = db.transaction('recovery'), get = tx.objectStore('recovery').getAll(); get.onsuccess = () => resolve(get.result.map(row => ({ id: row.id, raw: row.raw, segments: row.segments.map(s => ({ durationMs: s.durationMs, bytes: s.audio.length * .75, text: s.text })) }))); tx.oncomplete = () => db.close() }
  req.onerror = () => reject(req.error)
}))
try {
  await page.goto(url); await page.waitForTimeout(1500)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click()
  const editor = page.locator('[data-composer-input]'), composer = page.locator('[data-vf-composer]')
  await editor.fill('前文。'); await editor.press('End'); await page.keyboard.press('Alt')
  await expect(composer).toHaveAttribute('data-phase', 'recording', { timeout: 10000 })
  for (let i = 0; i < 4; i++) { await page.waitForTimeout(31000); console.log(`Long capture: ${(i + 1) * 31}s`) }
  await expect(composer).toHaveAttribute('data-phase', 'recording')
  report.duringRecording = await saved()
  expect(report.duringRecording[0].segments.length).toBeGreaterThanOrEqual(1)
  await page.keyboard.press('Alt'); await expect(composer).toHaveAttribute('data-phase', /transcribing|polishing/)
  await expect.poll(async () => (await saved())[0]?.segments.length, { timeout: 10000 }).toBe(2)
  report.segments = (await saved())[0].segments
  expect(report.segments.reduce((sum, s) => sum + s.durationMs, 0)).toBeGreaterThan(120000)
  for (const segment of report.segments) { expect(segment.durationMs).toBeLessThanOrEqual(115000); expect(segment.bytes).toBeLessThan(8 * 1024 * 1024) }
  await expect(composer).toBeHidden({ timeout: 200000 }); await expect(editor).toContainText('DeepSeek')
  await expect(page.locator('[data-vf-recovery]')).toHaveCount(0)
  report.text = await editor.innerText(); expect(report.text).toContain('前文。')
  expect(await saved()).toHaveLength(0)
  await editor.press('Control+z'); await expect(editor).toHaveText('前文。')
  report.oneUndo = true; report.errors = errors; expect(errors).toHaveLength(0); report.ok = true
  console.log('Long capture: PASS (real Harness Remote, two real ASR requests, one undo)')
} catch (error) {
  report.ok = false; report.error = error.message; await page.screenshot({ path: 'artifacts/long-recording-failure.png' }); throw error
} finally { await writeFile('artifacts/long-recording-test.json', JSON.stringify(report, null, 2)); await context.close(); await browser.close() }
