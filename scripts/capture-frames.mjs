import { mkdir, writeFile } from 'node:fs/promises'

export async function captureFrames(page) {
  const directory = 'artifacts/showcase/frames-' + Date.now()
  await mkdir(directory, { recursive: true })
  const session = await page.context().newCDPSession(page)
  const frames = [], pending = new Set(), errors = [], viewport = page.viewportSize()
  let running = false
  const start = async () => {
    if (running) return
    running = true
    await session.send('Page.startScreencast', { format: 'png', maxWidth: viewport.width, maxHeight: viewport.height, everyNthFrame: 1 })
  }
  const pause = async () => {
    if (!running) return
    running = false; await session.send('Page.stopScreencast')
    await Promise.all(pending)
  }
  session.on('Page.screencastFrame', event => {
    const at = event.metadata.timestamp * 1000
    const file = directory + '/' + String(frames.length).padStart(5, '0') + '.png'
    frames.push({ at, file })
    const task = (async () => {
      await writeFile(file, Buffer.from(event.data, 'base64'))
      await session.send('Page.screencastFrameAck', { sessionId: event.sessionId })
    })().catch(error => errors.push(error.message))
    pending.add(task); task.finally(() => pending.delete(task))
  })
  await start()
  return {
    pause, resume: start,
    async stop() {
      await pause(); await session.detach()
      if (errors.length) throw new Error(errors.join('; '))
      const metadata = { clip: { x: 0, y: 0, ...viewport }, scale: 1, format: 'png', frames }
      await writeFile('artifacts/showcase/frames.json', JSON.stringify(metadata, null, 2))
      return metadata
    },
  }
}
