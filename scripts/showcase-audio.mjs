import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

export const narration = '嗯，帮我完善一下这个上传功能。首先，文件超过八兆的时候要有提示。然后，要保留已经选好的附件，不要清空。嗯，上传失败的话，给一个重试按钮。最后，只有上传成功，才能发送。'
export async function ensureShowcaseAudio() {
  await mkdir('artifacts/showcase', { recursive: true })
  const hash = createHash('sha256').update(narration + ':stella:24000:2:14').digest('hex')
  try {
    const meta = JSON.parse(await readFile('artifacts/showcase/audio.json', 'utf8'))
    if (meta.hash === hash && (await readFile('artifacts/showcase/input.wav')).length) return meta
  } catch {}
  const key = process.env.DEEPSEEK_API_KEY
  if (!key) throw new Error('Set DEEPSEEK_API_KEY to generate the public demonstration narration.')
  const response = await fetch('https://api.deepseek.com/v1/tools/tts', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: narration, voice_id: 'stella', format: 'pcm', filter_markdown: false }), signal: AbortSignal.timeout(90000),
  })
  if (!response.ok) { await response.body?.cancel(); throw new Error('Demonstration TTS HTTP ' + response.status) }
  const bytes = await response.arrayBuffer(), pcm = new Int16Array(bytes), rate = 24000
  const samples = new Float32Array(pcm.length + rate * 16)
  for (let i = 0; i < pcm.length; i++) samples[i + rate * 2] = pcm[i] / 32768
  await build({ entryPoints: ['src/client/audio.ts'], outfile: 'artifacts/showcase/audio-codec.mjs', bundle: true, platform: 'node', format: 'esm' })
  const { encodeWave } = await import('../artifacts/showcase/audio-codec.mjs')
  await writeFile('artifacts/showcase/input.wav', encodeWave(samples, rate))
  const meta = { hash, text: narration, speechMs: pcm.length / rate * 1000, leadingMs: 2000, trailingMs: 14000, source: 'DeepSeek TTS / stella', sampleRate: 16000 }
  await writeFile('artifacts/showcase/audio.json', JSON.stringify(meta, null, 2))
  return meta
}
