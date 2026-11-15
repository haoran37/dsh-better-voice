import { readFile, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'
const ffprobe = process.env.FFPROBE_PATH || (dirname(ffmpeg) === '.' ? 'ffprobe' : join(dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'))
const run = (bin, args) => {
  const result = spawnSync(bin, args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  if (result.status !== 0) throw new Error(result.error?.message || result.stderr)
  return result.stdout
}
const report = JSON.parse(await readFile('artifacts/showcase/capture.json', 'utf8'))
const frames = JSON.parse(await readFile('artifacts/showcase/frames.json', 'utf8'))
if (!report.ok || frames.frames.length < 30) throw new Error('A successful capture is required.')
const { marks, boxes } = report, { clip, scale } = frames
const duration = (marks.clipEnd - marks.clipStart) / 1000
const delay = Math.max(0, marks.audioStart - marks.clipStart), even = value => Math.floor(value / 2) * 2
const left = Math.max(clip.x, Math.min(...boxes.map(box => box.x)) - 32)
const top = Math.max(clip.y, Math.min(...boxes.map(box => box.y)) - 56)
const right = Math.min(clip.x + clip.width, Math.max(...boxes.map(box => box.x + box.width)) + 32)
const bottom = Math.min(clip.y + clip.height, Math.max(...boxes.map(box => box.y + box.height)) + 84)
const crop = `${even((right - left) * scale)}:${even((bottom - top) * scale)}:${even((left - clip.x) * scale)}:${even((top - clip.y) * scale)}`
const selected = frames.frames.filter(frame => frame.at >= marks.clipStart && frame.at <= marks.clipEnd)
const before = frames.frames.filter(frame => frame.at < marks.clipStart).at(-1)
if (before) selected.unshift(before)
const file = path => "file '" + resolve(path).replaceAll('\\', '/').replaceAll("'", "'\\''") + "'"
const lines = []
for (let i = 0; i < selected.length; i++) {
  const start = i === 0 ? marks.clipStart : selected[i].at
  const end = selected[i + 1]?.at ?? marks.clipEnd
  lines.push(file(selected[i].file), 'duration ' + Math.max(.001, (end - start) / 1000).toFixed(6))
}
lines.push(file(selected.at(-1).file))
await writeFile('artifacts/showcase/frames.ffconcat', 'ffconcat version 1.0\n' + lines.join('\n') + '\n')
run(ffmpeg, ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', 'artifacts/showcase/frames.ffconcat', '-i', 'artifacts/showcase/input.wav',
  '-filter_complex', `[0:v]crop=${crop},setsar=1[v];[1:a]adelay=${delay}:all=1,apad[a]`,
  '-map', '[v]', '-map', '[a]', '-t', String(duration), '-r', '30', '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', 'media/dictation.mp4'])
run(ffmpeg, ['-y', '-v', 'error', '-i', 'media/dictation.mp4', '-filter_complex',
  '[0:v]fps=15,split[a][b];[a]palettegen=max_colors=192:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle', '-loop', '0', 'media/dictation.gif'])
for (const [name, seconds] of [['start', .5], ['recording', 7], ['result', duration - 2]]) run(ffmpeg, ['-y', '-v', 'error', '-ss', String(seconds), '-i', 'media/dictation.mp4', '-frames:v', '1', `artifacts/showcase/frame-${name}.png`])
const output = JSON.parse(run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height', '-of', 'json', 'media/dictation.mp4']))
await writeFile('artifacts/showcase/render.json', JSON.stringify({ duration, audioDelayMs: delay, crop, output, sourceFrames: selected.length, capturedFps: selected.length / duration, sourceScale: scale, upscaled: false, realTime: true }, null, 2))
console.log(JSON.stringify({ duration, sourceFrames: selected.length, output }, null, 2))
