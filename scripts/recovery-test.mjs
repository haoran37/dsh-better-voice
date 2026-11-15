import { VERSION } from './project-meta.mjs'
import { chromium, expect } from '@playwright/test'
import { openVoiceCenter, expectNoVoiceSettings } from './qa-ui.mjs'
import { readFile, writeFile } from 'node:fs/promises'
const url = process.env.HARNESS_URL
if (!url || new URL(url).port !== '3081') throw new Error('Use isolated QA on port 3081.')
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'], locale: 'zh-CN', colorScheme: 'dark' })
const page = await context.newPage(), errors = [], report = { version: VERSION, checkedAt: new Date().toISOString(), results: [] }
page.on('pageerror', error => errors.push(error.message))
const center = async () => {
  await openVoiceCenter(page)
  await page.getByRole('tab', { name: '历史', exact: true }).click()
}
const read = store => page.evaluate(async store => {
  const r = indexedDB.open('dsh-better-voice', 3), db = await new Promise(resolve => { r.onsuccess = () => resolve(r.result) })
  const result = await new Promise(resolve => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => resolve(q.result) }); db.close(); return result
}, store)
const seed = async (wave, second = false) => page.evaluate(async ({ wave, second }) => {
  const r = indexedDB.open('dsh-better-voice', 3), db = await new Promise(resolve => { r.onsuccess = () => resolve(r.result) })
  const meta = await new Promise(resolve => { const q = db.transaction('meta').objectStore('meta').getAll(); q.onsuccess = () => resolve(q.result) })
  const scope = meta.find(m => m.id === 'migrated-v3').scope
  const text = '明天下午三点开会，请带上 DeepSeek 项目的报告。'
  const row = { id: 'qa-recovery', scope, createdAt: Date.now(), context: { before: '', after: '' }, segments: second ? [{ audio: wave, durationMs: 4000, text: '第一段保留。' }, { audio: wave, durationMs: 4000 }] : [{ audio: wave, durationMs: 4000, text }], raw: second ? '第一段保留。' : text, text: second ? '' : text, parts: second ? undefined : [{ source: text, error: 'QA interrupted polish' }], message: second ? '第2段未完成，录音已保留' : '优化未完成，已保留原文' }
  const tx = db.transaction(['history', 'recovery'], 'readwrite')
  tx.objectStore('recovery').put(row); tx.objectStore('history').put({ id: row.id, scope, createdAt: row.createdAt, raw: row.raw, text: row.text, durationMs: second ? 8000 : 4000 })
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error) }); db.close()
}, { wave, second })
try {
  const blank = new URL('/__voice_flow_qa_storage', url).href
  await page.route(blank, route => route.fulfill({ contentType: 'text/html', body: '<html></html>' })); await page.goto(blank)
  await page.evaluate(() => new Promise((resolve, reject) => {
    const r = indexedDB.open('dsh-better-voice', 2)
    r.onupgradeneeded = () => { r.result.createObjectStore('history', { keyPath: 'id' }); r.result.createObjectStore('recovery', { keyPath: 'id' }) }
    r.onsuccess = () => { const db = r.result, tx = db.transaction('history', 'readwrite'); tx.objectStore('history').put({ id: 'migration-test', scope: 'other-profile', raw: 'existing history', text: 'existing history', durationMs: 1000, createdAt: Date.now() }); tx.oncomplete = () => { db.close(); resolve() } }; r.onerror = () => reject(r.error)
  }))
  await page.goto(url); await page.waitForTimeout(1400)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click()
  const editor = page.locator('[data-composer-input]'); await editor.fill('当前草稿，请勿覆盖。')
  await center()
  const wave = (await readFile('artifacts/speech-fixture.wav')).toString('base64')
  await seed(wave); await page.reload(); await center()
  const row = page.locator('[data-entry-id="qa-recovery"]')
  await expect(row).toHaveCount(1); await expect(row).toContainText('DeepSeek')
  await row.getByLabel('更多听写操作', { exact: true }).click()
  const downloadEvent = page.waitForEvent('download'); await row.getByRole('button', { name: '下载录音', exact: true }).click(); const download = await downloadEvent
  await download.saveAs('artifacts/recovery-export.wav')
  const exported = await readFile('artifacts/recovery-export.wav'); expect(exported.toString('ascii', 0, 4)).toBe('RIFF'); expect(exported.readUInt32LE(40)).toBe(exported.length - 44)
  await row.getByLabel('更多听写操作', { exact: true }).click()
  await page.screenshot({ path: 'artifacts/better-voice-recovery-guidance.png', fullPage: true })
  await row.getByRole('button', { name: '重试优化', exact: true }).click()
  await expect(row.locator('.vf-pending-label')).toHaveCount(0, { timeout: 130000 })
  await expect(row).toContainText('DeepSeek'); expect(await read('recovery')).toHaveLength(0)
  report.results.push({ name: 'v2 migration, one merged failed item, WAV download, refresh and real cached-ASR polish recovery', ok: true, bytes: exported.length })
  await seed(wave, true); await page.reload(); await center()
  await page.locator('[data-entry-id="qa-recovery"]').getByRole('button', { name: '继续识别', exact: true }).click()
  await expect(page.locator('[data-entry-id="qa-recovery"] .vf-pending-label')).toHaveCount(0, { timeout: 130000 })
  const records = await read('history'), restored = records.find(r => r.id === 'qa-recovery')
  expect(restored.raw).toContain('第一段保留。'); expect(restored.raw).toContain('DeepSeek'); expect(await read('metrics')).toHaveLength(1)
  report.results.push({ name: 'interrupted multi-part recording resumes missing ASR via Host, retains first segment and counts once', ok: true, raw: restored.raw })
  await page.getByRole('treeitem').filter({ hasText: '新会话' }).first().click(); await expect(editor).toHaveText('当前草稿，请勿覆盖。')
  report.results.push({ name: 'history recovery does not write to current conversation draft', ok: true })
  await center(); const completed = page.locator('[data-entry-id="qa-recovery"]'); await completed.hover(); await completed.getByLabel('更多听写操作', { exact: true }).click(); await completed.getByRole('button', { name: '删除记录', exact: true }).click()
  await expect(completed).toHaveCount(0); expect(await read('metrics')).toHaveLength(1); expect((await read('history')).find(r => r.id === 'migration-test')?.text).toBe('existing history')
  expect(errors).toHaveLength(0); report.results.push({ name: 'deleting history preserves statistics and other profile data', ok: true })
  console.log(JSON.stringify(report.results, null, 2))
} catch (error) { report.error = error.message; await page.screenshot({ path: 'artifacts/recovery-test-failure.png', fullPage: true }); throw error }
finally { report.errors = errors; await writeFile('artifacts/recovery-test.json', JSON.stringify(report, null, 2)); await context.close(); await browser.close() }
