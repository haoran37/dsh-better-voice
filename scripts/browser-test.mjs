import { VERSION } from './project-meta.mjs'
import { chromium, expect } from '@playwright/test'
import { openVoiceCenter, expectNoVoiceSettings } from './qa-ui.mjs'
import { mkdir, writeFile, access } from 'node:fs/promises'
import { resolve } from 'node:path'
const url = process.env.HARNESS_URL
if (!url) throw new Error('Set HARNESS_URL to the local Harness launch URL, including its token.')
if (new URL(url).port !== '3081') throw new Error('Use the isolated QA profile: npm run demo -- --qa (port 3081).')
await mkdir('artifacts', { recursive: true })
const fixture = resolve('artifacts/speech-fixture.wav'); await access(fixture)
const inspect = process.argv.includes('--inspect')
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${fixture}`] })
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'], locale: 'zh-CN', colorScheme: 'dark' })
await context.addInitScript(() => {
  window.__voiceTestStreams = []
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
  navigator.mediaDevices.getUserMedia = async (...args) => {
    const stream = await original(...args); window.__voiceTestStreams.push(stream); return stream
  }
})
const page = await context.newPage(), errors = [], results = []
page.on('pageerror', error => errors.push(error.message))
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
const screenshot = async (name, locator) => {
  if (locator) await locator.screenshot({ path: `artifacts/${name}.png`, animations: 'disabled' })
  else await page.screenshot({ path: `artifacts/${name}.png`, fullPage: true, animations: 'disabled' })
}
try {
  await page.goto(url); await page.waitForTimeout(1800)
  const intro = page.getByRole('button', { name: '继续', exact: true })
  if (await intro.isVisible()) { await intro.click(); await expect(intro).toBeHidden() }
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click()
  await expect(page.getByText('探索未至之境', { exact: true })).toBeVisible()
  const editor = page.locator('[data-composer-input=true]'), mic = page.getByRole('button', { name: '开始听写', exact: true })
  const card = page.locator('[data-composer-card]'), composer = page.locator('[data-vf-composer]')
  await expect(mic).toHaveCount(1)
  await expect(page.getByRole('button', { name: '语音模式与设置' })).toHaveCount(0)
  await editor.fill('前文。'); await editor.press('End')
  const original = await card.boundingBox()
  const originalPaint = await card.evaluate(node => { window.__vfOriginalCard = node; const style = getComputedStyle(node); return { background: style.backgroundColor, shadow: style.boxShadow } })
  const heroTitle = page.getByText('探索未至之境', { exact: true })
  const heroVisible = await heroTitle.isVisible()
  if (heroVisible) {
    await expect(page.getByRole('button', { name: '选择工作区', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '标准模式', exact: true })).toBeVisible()
  }
  await screenshot('better-voice-idle-dark', card)
  await page.keyboard.press('Alt')
  await expect(page.getByRole('button', { name: '结束听写', exact: true })).toBeVisible({ timeout: 10000 })
  await expect(card).toBeVisible(); await expect(editor).toBeHidden()
  if (heroVisible) {
    await expect(heroTitle).toBeVisible()
    await expect(page.getByRole('button', { name: '选择工作区', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '标准模式', exact: true })).toBeVisible()
  }
  await page.waitForTimeout(1600)
  await screenshot('better-voice-recording-dark', composer)
  await screenshot('better-voice-recording-dark-full')
  const geometry = await composer.boundingBox()
  const recordedPaint = await card.evaluate(node => { const style = getComputedStyle(node); return { background: style.backgroundColor, shadow: style.boxShadow, sameCard: node === window.__vfOriginalCard } })
  expect(recordedPaint.background).toBe(originalPaint.background); expect(recordedPaint.shadow).toBe(originalPaint.shadow); expect(recordedPaint.sameCard).toBe(true)
  console.log('Input geometry:', JSON.stringify({ original, recording: geometry }))
  const text = await composer.locator('button').evaluateAll(nodes => nodes.map(n => n.innerText).join(''))
  if (text.trim()) throw new Error('Recording controls contain visible text')
  if (geometry.height > 52 || geometry.width < original.width * .9) throw new Error('Dictation must occupy a slim full-width composer')
  const pixels = await composer.locator('canvas').evaluate(node => {
    const data = node.getContext('2d').getImageData(0, 0, node.width, node.height).data
    let top = node.height, bottom = 0
    for (let y = 0; y < node.height; y++) for (let x = 0; x < node.width; x++) if (data[(y * node.width + x) * 4 + 3] > 0) { top = Math.min(top, y); bottom = Math.max(bottom, y) }
    return bottom - top
  })
  if (pixels < 3) throw new Error('Measured waveform did not react to speech')
  results.push({ name: 'only the native card changes; hero controls stay visible and native paint is identical', ok: true, background: recordedPaint.background, sameCard: recordedPaint.sameCard })
  await screenshot('better-voice-hero-recording', page.locator('[data-conversation-region=composer]'))
  if (inspect) {
    await page.keyboard.press('Escape'); await expect(composer).toBeHidden()
    await page.getByRole('button', { name: '账号菜单', exact: true }).click()
    console.log('MENU:', (await page.locator('body').innerText()).slice(-3000))
    console.log('ITEMS:', await page.getByRole('menuitem').allTextContents())
  } else {
    await page.waitForTimeout(2800); await page.keyboard.press('Alt')
    await expect(composer).toHaveAttribute('data-phase', /transcribing|polishing/)
    await screenshot('better-voice-processing-dark', composer)
    await expect(editor).toBeVisible({ timeout: 60000 }); await expect(editor).toContainText('DeepSeek')
    await expect(editor).toContainText('前文。'); await expect(mic).toBeVisible()
    await expect(page.getByRole('button', { name: '恢复原文', exact: true })).toHaveCount(0)
    await screenshot('better-voice-result-dark', card)
    results.push({ name: 'Alt finishes, AI automatically edits and inserts without sending', ok: true, text: await editor.innerText() })
    await page.keyboard.type('继续输入'); await expect(editor).toContainText('继续输入')
    // Only the isolated QA profile receives a real reply to exercise an existing conversation.
    await editor.fill('只回复一个字：好。不要调用任何工具。')
    await page.getByRole('button', { name: '发送消息', exact: true }).click()
    const dock = page.locator('[data-composer-dock]')
    await expect(dock).toContainText(/\d+\s*轮/, { timeout: 60000 })
    await expect(page.locator('[data-conversation-content]')).toHaveAttribute('data-content-phase', 'active')
    await page.waitForTimeout(800)
    const dockBefore = await dock.evaluate(node => { window.__vfOriginalDock = node; return node.textContent })
    const activePaint = await card.evaluate(node => getComputedStyle(node).backgroundColor)
    await screenshot('better-voice-conversation-idle', page.locator('[data-conversation-region=composer]'))
    await mic.click(); await expect(composer).toBeVisible(); await page.waitForTimeout(650)
    await expect(dock).toBeVisible(); await expect(dock).toContainText(/\d+\s*轮/)
    expect(await dock.evaluate(node => node === window.__vfOriginalDock)).toBe(true)
    expect(await card.evaluate(node => getComputedStyle(node).backgroundColor)).toBe(activePaint)
    await screenshot('better-voice-conversation-recording', page.locator('[data-conversation-region=composer]'))
    await page.keyboard.press('Escape'); await expect(composer).toBeHidden(); await page.waitForTimeout(520)
    results.push({ name: 'existing-conversation footer and native card color survive recording and restoration', ok: true, footer: dockBefore, background: activePaint })
    const conversationTitle = (await page.locator('[role=treeitem][aria-selected=true]').first().innerText()).split('\n')[0]
    await expectNoVoiceSettings(page)
    await openVoiceCenter(page)
    await page.getByRole('tab', { name: '历史', exact: true }).click()
    await expect(page.locator('.vf-history-row')).toHaveCount(1)
    await screenshot('better-voice-center-history-dark')
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' }); await page.waitForTimeout(250)
    await screenshot('better-voice-center-history-light')
    results.push({ name: 'no global voice setting; native plugin center displays the completed dictation', ok: true })
    await page.getByRole('treeitem').filter({ hasText: conversationTitle }).first().click()
    await expect(editor).toBeVisible()
    const lightPaint = await card.evaluate(node => getComputedStyle(node).backgroundColor)
    await screenshot('better-voice-conversation-light-idle', page.locator('[data-conversation-region=composer]'))
    await editor.click(); await page.keyboard.press('Alt'); await expect(composer).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    await screenshot('better-voice-recording-narrow', composer)
    const narrow = await composer.boundingBox()
    if (!narrow || narrow.x < 0 || narrow.x + narrow.width > 391) throw new Error('Narrow composer overflows viewport')
    expect(await card.evaluate(node => getComputedStyle(node).backgroundColor)).toBe(lightPaint)
    await expect(dock).toContainText(/\d+\s*轮/)
    const animation = await composer.evaluate(node => getComputedStyle(node).animationName)
    if (animation !== 'none') throw new Error('Reduced motion is not respected')
    await page.keyboard.press('Escape'); await expect(composer).toBeHidden()
    await expect(dock).toBeVisible()
    results.push({ name: 'narrow composer, identical light-theme paint, reduced motion and cancellation', ok: true, background: lightPaint })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await editor.click(); await page.keyboard.down('Alt'); await page.keyboard.press('x'); await page.keyboard.up('Alt')
    await expect(composer).toBeHidden()
    await page.keyboard.press('Alt'); await expect(composer).toBeVisible()
    // Harness intentionally reuses its existing blank Session on New Session.
    // Navigate away instead, to exercise actual Session surface disposal.
    await page.getByRole('button', { name: '插件', exact: true }).click()
    await expect(composer).toBeHidden()
    await expect.poll(() => page.evaluate(() => window.__voiceTestStreams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')))).toBe(true)
    results.push({ name: 'Alt combinations do not dictate; leaving the conversation tears down capture', ok: true })
  }
  if (errors.length) throw new Error(`Browser errors: ${errors.join('; ')}`)
  console.log(JSON.stringify(results, null, 2))
} catch (error) {
  await screenshot('better-voice-failure')
  console.error((await page.locator('body').innerText()).slice(-4000)); throw error
} finally {
  await writeFile('artifacts/browser-errors.json', JSON.stringify(errors, null, 2))
  await writeFile('artifacts/browser-tests.json', JSON.stringify({ version: VERSION, checkedAt: new Date().toISOString(), inspect, results, errors }, null, 2))
  await context.close(); await browser.close()
}
