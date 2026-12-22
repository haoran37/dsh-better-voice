import { chromium, expect } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ensureShowcaseAudio } from './showcase-audio.mjs'
import { openVoiceCenter } from './qa-ui.mjs'
import { HARNESS_BUILD_VERSION, VERSION } from './project-meta.mjs'
import { captureFrames } from './capture-frames.mjs'

const url = process.env.HARNESS_URL
if (!url || new URL(url).port !== '3082') throw new Error('Use the isolated showcase profile on port 3082: npm run demo -- --showcase.')
await mkdir('media', { recursive: true }); await mkdir('artifacts/showcase', { recursive: true })
const audio = await ensureShowcaseAudio(), marks = {}, boxes = [], errors = []
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + resolve('artifacts/showcase/input.wav')] })
const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 3, locale: 'zh-CN', colorScheme: 'dark', permissions: ['microphone'] })
await context.addInitScript(() => {
  window.__showcaseStreams = []
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (...args) => { const stream = await original(...args); window.__showcaseStreams.push(stream); window.__showcaseAudioStart = Date.now(); return stream }
  addEventListener('DOMContentLoaded', () => {
    const cursor = document.createElement('div'); cursor.id = 'showcase-cursor'
    cursor.innerHTML = '<svg width="22" height="26" viewBox="0 0 22 26"><path d="M2 2v20l5.4-5.7 4.3 8.2 3.6-1.9-4.2-7.9 8.1-.1L2 2Z" fill="#fff" stroke="#252821" stroke-width="1.4" stroke-linejoin="round"/></svg>'
    Object.assign(cursor.style, { position: 'fixed', left: '0', top: '0', zIndex: '2147483647', pointerEvents: 'none', transform: 'translate(-50px,-50px)', filter: 'drop-shadow(0 2px 2px #0004)' })
    document.body.append(cursor)
    addEventListener('pointermove', event => { cursor.style.transform = 'translate(' + event.clientX + 'px,' + event.clientY + 'px)' })
    addEventListener('pointerdown', () => cursor.style.opacity = '.55')
    addEventListener('pointerup', () => cursor.style.opacity = '1')
  })
})
const page = await context.newPage()
page.on('pageerror', error => errors.push(error.message))
const collect = async () => {
  const card = await page.locator('[data-composer-card]').boundingBox(); if (card) boxes.push(card)
  const hero = page.getByText('探索未至之境', { exact: true }); if (await hero.isVisible()) { const rect = await hero.boundingBox(); if (rect) boxes.push(rect) }
}
const area = async () => {
  const card = await page.locator('[data-composer-card]').boundingBox(), hero = page.getByText('探索未至之境', { exact: true })
  const title = await hero.isVisible() ? await hero.boundingBox() : null
  const x = Math.max(0, Math.floor(card.x - 24)), y = Math.max(0, Math.floor((title?.y ?? card.y) - 20))
  return { x, y, width: Math.min(1280 - x, Math.ceil(card.width + 48)), height: Math.min(840 - y, Math.ceil(card.y + card.height + 22 - y)) }
}
const panelShot = async (target, selector, path) => {
  const panel = target.locator(selector)
  await panel.scrollIntoViewIfNeeded()
  const box = await panel.boundingBox(), scroll = await target.evaluate(() => ({ x: scrollX, y: scrollY }))
  const x = Math.max(0, Math.floor(box.x + scroll.x - 20)), y = Math.max(0, Math.floor(box.y + scroll.y - 20))
  await target.screenshot({ path, clip: { x, y, width: Math.min(1280 - x, Math.ceil(box.width + 40)), height: Math.ceil(box.height + 40) } })
}
let report, frames
try {
  await page.goto(url); await page.waitForTimeout(1400)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click()
  const collapse = page.getByRole('button', { name: '收起侧边栏', exact: true }); if (await collapse.isVisible()) await collapse.click()
  const editor = page.locator('[data-composer-input=true]'), mic = page.getByRole('button', { name: '开始听写', exact: true }), composer = page.locator('[data-vf-composer]')
  await expect(mic).toHaveCount(1); await editor.fill(''); await page.waitForTimeout(700); await collect()
  await page.mouse.move(1090, 640); marks.clipStart = Date.now()
  frames = await captureFrames(page)
  await page.waitForTimeout(1000)
  await frames.pause(); await mic.hover(); await page.waitForTimeout(400); await mic.click(); await frames.resume()
  await expect(page.getByRole('button', { name: '结束听写', exact: true })).toBeVisible({ timeout: 15000 })
  marks.audioStart = await page.evaluate(() => window.__showcaseAudioStart)
  await page.mouse.move(1130, 660); await page.waitForTimeout(3500); await collect()
  await frames.pause()
  await page.screenshot({ path: 'media/recording-dark.png', clip: await area() })
  await page.locator('[data-composer-card]').screenshot({ path: 'media/composer-recording.png' })
  await frames.resume()
  const remaining = marks.audioStart + audio.leadingMs + audio.speechMs + 900 - Date.now()
  if (remaining > 0) await page.waitForTimeout(remaining)
  await frames.pause()
  await page.getByRole('button', { name: '结束听写', exact: true }).hover(); await page.waitForTimeout(200)
  marks.stop = Date.now(); await page.getByRole('button', { name: '结束听写', exact: true }).click(); await frames.resume()
  await expect(editor).toBeVisible({ timeout: 90000 }); await expect(editor).toContainText('重试', { timeout: 90000 })
  const output = await editor.innerText()
  if (!/8|八/.test(output) || !/附件/.test(output) || !/发送/.test(output) || !/^\s*[-*]\s|^\s*\d+[.、]/m.test(output)) throw new Error('Showcase output did not retain the expected requirements: ' + output)
  marks.inserted = Date.now(); await collect(); await page.mouse.move(1130, 660); await page.waitForTimeout(800)
  await collect()
  await frames.pause()
  await page.screenshot({ path: 'media/result-dark.png', clip: await area() })
  await page.locator('[data-composer-card]').screenshot({ path: 'media/composer-result.png' })
  await frames.resume()
  await page.waitForTimeout(3500); marks.clipEnd = Date.now()
  await frames.stop(); frames = undefined
  await expect.poll(() => page.evaluate(() => window.__showcaseStreams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true)
  const record = await page.evaluate(async () => {
    const request = indexedDB.open('dsh-better-voice', 3), db = await new Promise(resolve => { request.onsuccess = () => resolve(request.result) })
    const rows = await new Promise(resolve => { const r = db.transaction('history').objectStore('history').getAll(); r.onsuccess = () => resolve(r.result) }); db.close()
    return rows.sort((a, b) => b.createdAt - a.createdAt)[0]
  })
  if (!record?.raw || record.text !== output) throw new Error('Real ASR/history verification failed')
  await page.emulateMedia({ colorScheme: 'light' }); await page.waitForTimeout(250)
  await page.screenshot({ path: 'media/result-light.png', clip: await area() })
  marks.beforeClose = Date.now(); await page.close()
  const images = await context.newPage(); images.on('pageerror', error => errors.push(error.message))
  await images.goto(url); await images.waitForTimeout(1200)
  await expect(images.locator('[data-composer-input=true]')).toContainText('重试')
  await images.emulateMedia({ colorScheme: 'dark' }); await openVoiceCenter(images)
  await expect(images.locator('.vf-stat-card').first()).not.toContainText(/^0\s*字词/)
  await panelShot(images, '[data-vf-insights]', 'media/insights.png')
  await images.getByRole('tab', { name: '历史', exact: true }).click(); await panelShot(images, '[data-vf-history]', 'media/history.png')
  await images.getByRole('tab', { name: '偏好', exact: true }).click(); await expect(images.getByLabel('推理强度', { exact: true })).toBeEnabled()
  await panelShot(images, '[data-vf-preferences]', 'media/preferences.png')
  await images.getByRole('tab', { name: '词典', exact: true }).click(); await expect(images.locator('.vf-term-card')).toHaveCount(0)
  report = { version: VERSION, at: new Date().toISOString(), host: HARNESS_BUILD_VERSION, audio, marks, boxes, raw: record.raw, output, recordedMs: record.durationMs, realAsr: true, realOptimization: true, singleInsertion: true, errors, ok: errors.length === 0 }
  if (errors.length) throw new Error(errors.join('; '))
  console.log(JSON.stringify({ version: VERSION, durationMs: audio.speechMs, raw: record.raw, output, errors }, null, 2))
} catch (error) {
  report = { version: VERSION, at: new Date().toISOString(), audio, marks, boxes, errors, error: error.message, ok: false }
  if (!page.isClosed()) await page.screenshot({ path: 'artifacts/showcase/failure.png' })
  throw error
} finally { if (frames) await frames.stop(); await writeFile('artifacts/showcase/capture.json', JSON.stringify(report, null, 2)); await context.close(); await browser.close() }
