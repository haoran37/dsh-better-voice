import { VERSION } from './project-meta.mjs'
import { chromium, expect } from '@playwright/test'
import { writeFile, mkdir, copyFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const url = process.env.HARNESS_URL
if (!url || new URL(url).port !== '3081') throw new Error('Use isolated QA on port 3081.')
await mkdir('artifacts/motion', { recursive: true })
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${resolve('artifacts/speech-fixture.wav')}`] })
const context = await browser.newContext({ viewport: { width: 1100, height: 720 }, colorScheme: 'dark', locale: 'zh-CN', permissions: ['microphone'], recordVideo: { dir: 'artifacts/motion', size: { width: 1100, height: 720 } } })
const page = await context.newPage(), video = page.video(), report = { version: VERSION, checkedAt: new Date().toISOString(), cases: [] }, errors = []
page.on('pageerror', error => errors.push(error.message))
const sample = () => page.evaluate(() => {
  window.__vfMotionFrames = []; const start = performance.now()
  const draw = now => {
    const card = document.querySelector('[data-composer-card]'), editor = card?.querySelector('[data-composer-input]')
    if (card && editor) {
      const rect = card.getBoundingClientRect(), text = editor.getBoundingClientRect(), style = getComputedStyle(editor)
      window.__vfMotionFrames.push({ time: now - start, y: rect.y, height: rect.height, textY: text.y, textHeight: text.height, transform: style.transform, restoring: card.hasAttribute('data-vf-restoring'), recording: Boolean(card.querySelector('[data-vf-composer]')) })
    }
    if (now - start < 1000) requestAnimationFrame(draw)
  }; requestAnimationFrame(draw)
})
const check = async name => {
  await page.waitForTimeout(1050)
  const frames = await page.evaluate(() => window.__vfMotionFrames)
  const restore = frames.filter(frame => frame.restoring)
  expect(restore.length).toBeGreaterThan(3)
  for (const frame of frames.filter(frame => frame.time < restore[0].time)) expect(Math.abs(frame.height - 46)).toBeLessThan(.05)
  for (let i = 1; i < restore.length; i++) expect(restore[i].height + .03).toBeGreaterThanOrEqual(restore[i - 1].height)
  const tail = frames.filter(frame => frame.time > 500), last = tail.at(-1)
  expect(tail.length).toBeGreaterThan(10)
  expect(Math.max(...tail.map(f => Math.abs(f.textY - last.textY)))).toBeLessThan(.05)
  expect(Math.max(...tail.map(f => Math.abs(f.height - last.height)))).toBeLessThan(.05)
  expect(frames.every(frame => frame.transform === 'none')).toBe(true)
  const lastAnimated = restore.at(-1), after = frames.find(frame => frame.time > lastAnimated.time && !frame.restoring)
  expect(Math.abs(after.height - lastAnimated.height)).toBeLessThan(.15)
  expect(Math.abs(after.textY - lastAnimated.textY)).toBeLessThan(.15)
  report.cases.push({ name, frames, ok: true })
}
try {
  await page.goto(url); await page.waitForTimeout(1200)
  const intro = page.getByRole('button', { name: '继续', exact: true }); if (await intro.isVisible()) await intro.click()
  await page.getByRole('button', { name: '新建会话', exact: true }).first().click()
  const editor = page.locator('[data-composer-input]'), composer = page.locator('[data-vf-composer]')
  for (const [name, text] of [['one-line text', '输入框中的文字保持稳定。'], ['wrapped multi-line text', '第一行文字。\n第二行保持位置。\n第三行包含 DeepSeek 与 429。']]) {
    await editor.fill(text); await editor.press('End'); await page.keyboard.press('Alt')
    await expect(composer).toHaveAttribute('data-phase', 'recording'); await page.waitForTimeout(1300)
    await sample(); await page.keyboard.press('Escape'); await check(name); await expect(editor).toHaveText(text)
  }
  await editor.fill('只回复一个字：好。不要调用任何工具。')
  await page.getByRole('button', { name: '发送消息', exact: true }).click()
  await expect(page.locator('[data-composer-dock]')).toContainText(/\d+\s*轮/, { timeout: 60000 })
  await expect(page.getByRole('button', { name: '开始听写', exact: true })).toBeEnabled({ timeout: 60000 })
  await editor.fill('已有对话中的第一行。\n第二行也保持稳定。'); await editor.press('End'); await page.keyboard.press('Alt')
  await expect(composer).toHaveAttribute('data-phase', 'recording'); await page.waitForTimeout(600)
  await sample(); await page.keyboard.press('Escape'); await check('existing-conversation text')
  await page.setViewportSize({ width: 480, height: 720 }); await editor.fill('窄窗口的自动换行内容保持稳定。'.repeat(5)); await editor.press('End'); await page.keyboard.press('Alt')
  await expect(composer).toHaveAttribute('data-phase', 'recording'); await page.waitForTimeout(600)
  await sample(); await page.keyboard.press('Escape'); await check('narrow wrapped text')
  // Interruption should take over from the current height and clean up all styles.
  await page.keyboard.press('Alt'); await expect(composer).toHaveAttribute('data-phase', 'recording'); await page.keyboard.press('Escape'); await page.waitForTimeout(70)
  await page.keyboard.press('Alt'); await expect(composer).toHaveAttribute('data-phase', 'recording'); await page.waitForTimeout(80); await page.keyboard.press('Escape'); await page.waitForTimeout(700)
  await expect(page.locator('[data-vf-restoring]')).toHaveCount(0); expect(errors).toHaveLength(0)
  report.interruption = true
  console.log('Motion: PASS (monotonic height, text has no transform, stable final handoff, interrupted animation cleanup)')
} catch (error) { report.error = error.message; await page.screenshot({ path: 'artifacts/animation-failure.png' }); throw error }
finally { report.errors = errors; await writeFile('artifacts/animation-test.json', JSON.stringify(report, null, 2)); await context.close(); await browser.close(); await copyFile(await video.path(), 'artifacts/better-voice-motion.webm') }
