import { chromium } from '@playwright/test'
import { readFile, mkdir, writeFile } from 'node:fs/promises'

await mkdir('media', { recursive: true }); await mkdir('artifacts/showcase', { recursive: true })
const svg = await readFile('icon.svg', 'utf8')
const png = async path => 'data:image/png;base64,' + (await readFile(path)).toString('base64')
const recording = await png('media/composer-recording.png'), result = await png('media/composer-result.png')
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 480 }, deviceScaleFactor: 2 })
  await page.setContent(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;background:#f2ebdf;color:#292d26;font-family:'Segoe UI','Microsoft YaHei',sans-serif}
    .cover{position:relative;width:1280px;height:480px;padding:36px 48px;background:radial-gradient(ellipse at 82% 14%,#dedccf80,transparent 60%)}
    .brand{display:flex;align-items:center;gap:12px;font-size:23px;font-weight:650}.brand svg{width:48px;height:48px}
    .eyebrow{position:absolute;right:48px;top:54px;color:#77796d;font-size:11px;letter-spacing:2.3px}
    h1{position:absolute;left:48px;top:127px;font-size:56px;font-weight:650;letter-spacing:-2px;line-height:1.18;margin:0}
    .desc{position:absolute;left:48px;top:285px;font-size:18px;line-height:1.8;color:#686a60;margin:0}
    .tags{position:absolute;left:48px;bottom:40px;display:flex;gap:10px;color:#62685b;font-size:12px}
    .tags span{border:1px solid #cfccbf;border-radius:99px;padding:8px 13px}.tags i{display:inline-block;width:5px;height:5px;background:#c76942;border-radius:50%;margin-right:7px;vertical-align:2px}
    .stage{position:absolute;left:494px;top:121px;width:738px}.label{margin:0 0 9px;font-size:12px;color:#777b6d;letter-spacing:.4px}
    .screen{display:block;width:738px;height:auto;border-radius:18px;box-shadow:0 8px 22px #30382e12}
    .result{margin-top:23px}.note{margin:16px 0 0;font-size:11px;color:#818578}
  </style><div class="cover"><div class="brand">${svg}<span>更好的语音输入</span></div><div class="eyebrow">BETTER VOICE · HARNESS PLUGIN</div>
    <h1>说出来，<br>写得更好。</h1><p class="desc">DeepSeek 原生语音识别<br>让想法自然进入对话。</p>
    <div class="tags"><span><i></i>即插即用</span><span>支持明暗主题</span></div>
    <div class="stage"><p class="label">听写中</p><img class="screen" alt="听写中的实际输入框" src="${recording}">
    <p class="label result">优化后</p><img class="screen" alt="文字回填后的实际输入框" src="${result}"><p class="note">自动 AI 优化 · 光标回填 · 保留附件</p></div></div></html>`)
  await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode())))
  await page.evaluate(() => document.fonts.ready)
  const layout = await page.locator('.screen').evaluateAll(images => images.map(image => ({ left: image.getBoundingClientRect().left, right: image.getBoundingClientRect().right, width: image.getBoundingClientRect().width, naturalWidth: image.naturalWidth, transform: getComputedStyle(image).transform })))
  if (layout[0].left !== layout[1].left || layout[0].right !== layout[1].right || layout.some(image => image.naturalWidth < image.width * 2 || image.transform !== 'none')) throw new Error('Cover images must align and have sufficient source resolution.')
  if (await page.locator('.stage').evaluate(node => node.getBoundingClientRect().bottom > innerHeight - 20)) throw new Error('Cover content overflow')
  await page.screenshot({ path: 'media/social-preview.png' })
  await writeFile('artifacts/showcase/cover.json', JSON.stringify({ pixels: [2560, 960], display: [1280, 480], layout, aligned: true, sufficientSourceResolution: true }, null, 2))
} finally { await browser.close() }
console.log('Built compact 1280 × 480 cover at 2× resolution.')
