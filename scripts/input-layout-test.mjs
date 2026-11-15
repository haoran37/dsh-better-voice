import { VERSION } from './project-meta.mjs'
import { chromium, expect } from '@playwright/test'
import { writeFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
const url = process.env.HARNESS_URL, inspect = process.argv.includes('--inspect')
if (!url || new URL(url).port !== '3081') throw new Error('Use isolated QA on port 3081.')
await mkdir('artifacts', { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve('artifacts/speech-fixture.wav')}`] })
const context = await browser.newContext({ viewport: { width: 1100, height: 720 }, colorScheme: 'dark', locale: 'zh-CN', permissions: ['microphone'] })
await context.addInitScript(() => {
  window.__vfBoot = []
  const NativeContext = window.AudioContext
  window.AudioContext = class extends NativeContext {
    constructor(...args) {
      const start = performance.now(); super(...args)
      window.__vfBoot.push({ action: 'AudioContext constructor', start, end: performance.now() })
      const worklet = this.audioWorklet, addModule = worklet.addModule.bind(worklet)
      worklet.addModule = async (...args) => {
        const start = performance.now(); try { return await addModule(...args) }
        finally { window.__vfBoot.push({ action: 'AudioWorklet module', start, end: performance.now() }) }
      }
    }
  }
})
const page = await context.newPage(), report = { version: VERSION, checkedAt: new Date().toISOString(), inspect, cases: [] }, errors = []
let releaseUpload = () => {}, uploadRequests = 0
page.on('pageerror', error => errors.push(error.message))
const arm = () => page.evaluate(() => {
  window.__vfEntryFrames = []; const started = performance.now(); let firstSurface
  const draw = now => {
    const card = document.querySelector('[data-composer-card]'), composer = card?.querySelector('[data-vf-composer]')
    if (composer && firstSurface === undefined) firstSurface = now
    if (card) {
      const rect = card.getBoundingClientRect(), css = getComputedStyle(card)
      window.__vfEntryFrames.push({ time: now - started, height: rect.height, y: rect.y, cssHeight: css.height, minHeight: css.minHeight, padding: css.padding, inline: card.style.height, phase: composer?.dataset.phase, animations: card.getAnimations().map(animation => ({ time: animation.currentTime, progress: animation.effect?.getComputedTiming().progress, keyframes: animation.effect?.getKeyframes() })) })
    }
    if (now - started < 10000 && (firstSurface === undefined || now - firstSurface < 1000)) requestAnimationFrame(draw)
  }; requestAnimationFrame(draw)
})
const enter = async name => {
  await arm(); await page.getByRole('button', { name: '开始听写', exact: true }).click()
  await expect(page.locator('[data-vf-composer]')).toHaveAttribute('data-phase', 'recording', { timeout: 10000 })
  await page.waitForTimeout(1150)
  const frames = await page.evaluate(() => window.__vfEntryFrames)
  report.cases.push({ name, frames })
  const active = frames.filter(f => f.phase), during = active.filter(f => f.animations.length)
  const gaps = during.slice(1).map((f, i) => f.time - during[i].time)
  const last = active.at(-1), tail = active.filter(f => f.time > active[0].time + 450)
  console.log(name, JSON.stringify({ first: active[0]?.height, final: last?.height, maxAnimationFrameGap: Math.max(...gaps), boot: await page.evaluate(() => window.__vfBoot) }))
  if (!inspect) {
    expect(active.every(f => f.phase !== 'requesting')).toBe(true)
    expect(during.length).toBeGreaterThan(8)
    expect(Math.max(...gaps)).toBeLessThan(90)
    for (let i = 1; i < active.length; i++) expect(active[i].height).toBeLessThanOrEqual(active[i - 1].height + .03)
    expect(Math.abs(during.at(-1).height - last.height)).toBeLessThan(.15)
    expect(tail.every(f => Math.abs(f.height - last.height) < .05)).toBe(true)
  }
}
function pdfFixture() {
  const stream = 'BT /F1 14 Tf 20 160 Td (Better Voice layout test) Tj ET\n'
  const objects = ['<</Type /Catalog /Pages 2 0 R>>', '<</Type /Pages /Kids [3 0 R] /Count 1>>', '<</Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources <</Font <</F1 4 0 R>>>> /Contents 5 0 R>>', '<</Type /Font /Subtype /Type1 /BaseFont /Helvetica>>', `<</Length ${Buffer.byteLength(stream)}>>\nstream\n${stream}endstream`]
  let text = '%PDF-1.4\n', positions = [0]
  for (let i = 0; i < objects.length; i++) { positions.push(Buffer.byteLength(text)); text += `${i + 1} 0 obj\n${objects[i]}\nendobj\n` }
  const xref = Buffer.byteLength(text)
  text += `xref\n0 6\n0000000000 65535 f \n${positions.slice(1).map(p => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 6 /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(text)
}
try {
  await page.goto(url); await page.waitForTimeout(1200)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click()
  const editor = page.locator('[data-composer-input]'), card = page.locator('[data-composer-card]')
  await editor.fill(''); await enter('empty new conversation, mouse click')
  await page.keyboard.press('Escape'); await page.waitForTimeout(650)
  await editor.fill('第一行。\n第二行。\n第三行。'); await enter('multiline new conversation, mouse click')
  await page.keyboard.press('Escape'); await page.waitForTimeout(650); await editor.fill('')
  const uploadGate = new Promise(resolve => { releaseUpload = resolve })
  await context.route('**/api/session/uploadFileBinary*', async route => { uploadRequests++; await uploadGate; await route.continue() })
  await card.locator('input[type=file]').setInputFiles({ name: 'better-voice-layout.pdf', mimeType: 'application/pdf', buffer: pdfFixture() })
  await expect(card.getByText('better-voice-layout.pdf', { exact: true })).toBeVisible({ timeout: 15000 })
  await expect(card.getByText('上传中…', { exact: true })).toBeVisible()
  await card.evaluate(node => { window.__vfOriginalRail = node.querySelector('[data-slot="conversation.input.attachments"] [role=group]'); window.__vfOriginalFile = node.querySelector('[title="better-voice-layout.pdf"]') })
  report.attachmentDOM = await card.evaluate(node => Array.from(node.children).map(child => ({ tag: child.tagName, attributes: Array.from(child.attributes).map(a => [a.name, a.value]), html: child.outerHTML.slice(0, 1800), rect: { height: child.getBoundingClientRect().height, width: child.getBoundingClientRect().width } })))
  await page.screenshot({ path: 'artifacts/attachment-before-dictation.png' })
  await enter('PDF attachment')
  await page.screenshot({ path: 'artifacts/attachment-during-dictation.png' })
  if (!inspect) {
    await expect(card.getByText('better-voice-layout.pdf', { exact: true })).toBeVisible()
    await expect(card.getByText('上传中…', { exact: true })).toBeVisible()
    expect(await card.evaluate(node => node.querySelector('[title="better-voice-layout.pdf"]') === window.__vfOriginalFile)).toBe(true)
  }
  releaseUpload(); await expect(card.getByText(/^PDF \d+B$/, { exact: true })).toBeVisible({ timeout: 30000 })
  await context.unroute('**/api/session/uploadFileBinary*')
  report.fileUploadRequests = uploadRequests; expect(uploadRequests).toBe(1)
  await page.screenshot({ path: 'artifacts/attachment-during-dictation.png' })
  await page.keyboard.press('Escape'); await page.waitForTimeout(650)
  await expect(card.getByText('better-voice-layout.pdf', { exact: true })).toBeVisible()
  expect(await card.evaluate(node => node.querySelector('[data-slot="conversation.input.attachments"] [role=group]') === window.__vfOriginalRail)).toBe(true)
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 64; const ctx = c.getContext('2d'); ctx.fillStyle = '#799bc8'; ctx.fillRect(0, 0, 64, 64); ctx.fillStyle = '#d6e4f4'; ctx.beginPath(); ctx.arc(32, 32, 18, 0, 2 * Math.PI); ctx.fill(); return c.toDataURL('image/png').split(',')[1] })
  await card.locator('input[type=file]').setInputFiles({ name: 'better-voice-layout.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  const image = card.getByAltText('better-voice-layout.png', { exact: true })
  await expect(image).toBeVisible(); await enter('PDF and image attachment')
  await expect(image).toBeVisible(); await expect(card.getByText('better-voice-layout.pdf', { exact: true })).toBeVisible()
  const railBox = await card.getByRole('group', { name: '待发送附件', exact: true }).boundingBox(), voiceBox = await page.locator('[data-vf-composer]').boundingBox()
  expect(railBox.y + railBox.height).toBeLessThanOrEqual(voiceBox.y + .05)
  const box = await card.boundingBox(), title = await page.getByText('探索未至之境', { exact: true }).boundingBox()
  const x = Math.max(0, Math.floor(box.x - 16)), y = Math.max(0, Math.floor(title.y - 12))
  await page.screenshot({ path: 'artifacts/better-voice-attachments-preview.png', clip: { x, y, width: Math.ceil(box.width + 32), height: Math.ceil(box.y + box.height - y + 12) } })
  await image.click(); await expect(page.locator('[role=dialog]')).toBeVisible()
  await page.keyboard.press('Escape'); await expect(page.locator('[role=dialog]')).toHaveCount(0)
  await expect(page.locator('[data-vf-composer]')).toHaveAttribute('data-phase', 'recording')
  report.previewWhileRecording = true
  await page.waitForTimeout(3200); await page.getByRole('button', { name: '结束听写', exact: true }).click()
  await expect(page.locator('[data-vf-composer]')).toHaveCount(0, { timeout: 100000 })
  await expect(editor).toContainText('DeepSeek')
  await expect(image).toBeVisible(); await expect(card.getByText('better-voice-layout.pdf', { exact: true })).toBeVisible()
  expect(await card.evaluate(node => node.querySelector('[title="better-voice-layout.pdf"]') === window.__vfOriginalFile)).toBe(true)
  report.retainedAfterTranscription = true
  await card.locator('input[type=file]').setInputFiles({ name: 'better-voice-layout-2.pdf', mimeType: 'application/pdf', buffer: pdfFixture() })
  await expect(card.getByText('better-voice-layout-2.pdf', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'light' }); await enter('multiple attachments in a narrow light composer')
  const narrow = await card.boundingBox(); expect(narrow.x).toBeGreaterThanOrEqual(0); expect(narrow.x + narrow.width).toBeLessThanOrEqual(391)
  const group = card.getByRole('group', { name: '待发送附件', exact: true })
  expect(await group.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true)
  await group.evaluate(node => { node.scrollLeft = 0 })
  await page.screenshot({ path: 'artifacts/better-voice-attachments-narrow.png' })
  await card.getByRole('button', { name: '移除文件 better-voice-layout.pdf', exact: true }).click()
  await card.getByRole('button', { name: '移除文件 better-voice-layout-2.pdf', exact: true }).focus()
  await page.keyboard.press('Enter'); await expect(page.locator('[data-vf-composer]')).toHaveAttribute('data-phase', 'recording')
  await card.getByRole('button', { name: '移除图片 better-voice-layout.png', exact: true }).click()
  await expect(group).toHaveCount(0); await expect(page.locator('[data-vf-composer]')).toHaveAttribute('data-phase', 'recording')
  expect((await card.boundingBox()).height).toBe(46)
  report.nativeRemovalWhileRecording = true
  await page.keyboard.press('Escape'); await page.waitForTimeout(500); await page.emulateMedia({ reducedMotion: 'reduce' })
  await card.locator('input[type=file]').setInputFiles({ name: 'better-voice-layout.pdf', mimeType: 'application/pdf', buffer: pdfFixture() })
  await page.getByRole('button', { name: '开始听写', exact: true }).click(); await expect(page.locator('[data-vf-composer]')).toHaveAttribute('data-phase', 'recording')
  expect(await card.evaluate(node => node.getAnimations().length)).toBe(0)
  await expect(card.getByText('better-voice-layout.pdf', { exact: true })).toBeVisible(); await page.keyboard.press('Escape')
  report.reducedMotion = true
  report.errors = errors; expect(errors).toHaveLength(0)
} catch (error) { report.error = error.message; await page.screenshot({ path: 'artifacts/input-layout-failure.png' }); throw error }
finally { releaseUpload(); await writeFile('artifacts/input-layout-test.json', JSON.stringify(report, null, 2)); await context.close(); await browser.close() }
