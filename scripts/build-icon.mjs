import { chromium } from '@playwright/test'
import { readFile, writeFile, mkdir } from 'node:fs/promises'

await mkdir('media', { recursive: true })
const svg = await readFile('icon.svg', 'utf8')
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge', headless: true })
const images = []
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 320 }, deviceScaleFactor: 1 })
  await page.setContent('<style>html,body{margin:0;background:transparent}img{display:block}</style><img alt="Better Voice">')
  await page.locator('img').evaluate((node, data) => { node.src = 'data:image/svg+xml;base64,' + data }, Buffer.from(svg).toString('base64'))
  await page.locator('img').evaluate(node => node.decode())
  for (const size of [16, 24, 32, 48, 64, 128, 256]) {
    await page.locator('img').evaluate((node, size) => { node.width = size; node.height = size }, size)
    const data = await page.locator('img').screenshot({ omitBackground: true })
    images.push({ size, data })
    if (size === 256) await writeFile('media/icon-256.png', data)
  }
} finally { await browser.close() }
const header = Buffer.alloc(6 + images.length * 16)
header.writeUInt16LE(1, 2); header.writeUInt16LE(images.length, 4)
let offset = header.length
for (const [i, image] of images.entries()) {
  const entry = 6 + i * 16
  header[entry] = header[entry + 1] = image.size === 256 ? 0 : image.size
  header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6)
  header.writeUInt32LE(image.data.length, entry + 8); header.writeUInt32LE(offset, entry + 12)
  offset += image.data.length
}
await writeFile('icon.ico', Buffer.concat([header, ...images.map(image => image.data)]))
console.log('Built icon.ico (7 sizes) and media/icon-256.png from icon.svg')
