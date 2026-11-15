import { LIMITS } from '../shared.js'

export function encodeWave(samples: Float32Array, sourceRate: number): Uint8Array {
  if (!Number.isFinite(sourceRate) || sourceRate < 8000) throw new Error('采样率不正确')
  const length = Math.floor(samples.length * 16000 / sourceRate)
  if (length > 16000 * LIMITS.seconds) throw new Error('请先分段，再编码录音')
  const bytes = new Uint8Array(44 + length * 2), view = new DataView(bytes.buffer)
  const tag = (offset: number, text: string) => [...text].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)))
  tag(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); tag(8, 'WAVE'); tag(12, 'fmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  tag(36, 'data'); view.setUint32(40, length * 2, true)
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * sourceRate / 16000), end = Math.max(start + 1, Math.floor((i + 1) * sourceRate / 16000))
    let sum = 0; for (let j = start; j < end && j < samples.length; j++) sum += samples[j]
    const v = Math.max(-1, Math.min(1, sum / (end - start)))
    view.setInt16(44 + i * 2, Math.round(v * (v < 0 ? 32768 : 32767)), true)
  }
  return bytes
}
export function audioBase64(bytes: Uint8Array): string {
  const native = bytes as Uint8Array & { toBase64?: () => string }
  if (native.toBase64) return native.toBase64()
  // Never spread audio into function arguments, even on runtimes with a small stack.
  const parts: string[] = []
  for (let p = 0; p < bytes.length; p += 8192) {
    let part = ''; for (let i = p; i < Math.min(bytes.length, p + 8192); i++) part += String.fromCharCode(bytes[i])
    parts.push(part)
  }
  const binary = parts.join('')
  return btoa(binary)
}
export interface AudioSegment { audio: string; durationMs: number }

/** Bounded PCM buffer. Prefer a 240ms pause after 90s, otherwise the quietest
 * 200ms window before 115s. Adjacent segments share one boundary, never samples. */
export class AudioSplitter {
  private readonly buffer: Float32Array
  private count = 0; private lastCheck = 0
  totalSamples = 0; peak = 0
  constructor(readonly rate: number, private emit: (segment: AudioSegment) => void) {
    this.buffer = new Float32Array(Math.floor(rate * 115))
  }
  push(samples: Float32Array): void {
    this.totalSamples += samples.length
    for (const sample of samples) this.peak = Math.max(this.peak, Math.abs(sample))
    let offset = 0
    while (offset < samples.length) {
      const take = Math.min(this.buffer.length - this.count, samples.length - offset)
      this.buffer.set(samples.subarray(offset, offset + take), this.count); this.count += take; offset += take
      if (this.count >= this.rate * 90 && this.count - this.lastCheck >= this.rate / 4) {
        this.lastCheck = this.count
        const cut = this.splitPoint(this.count === this.buffer.length)
        if (cut) this.cut(cut)
      }
      if (this.count === this.buffer.length) this.cut(this.splitPoint(true))
    }
  }
  private splitPoint(force: boolean): number {
    const step = Math.max(1, Math.floor(this.rate * .02)), start = Math.floor(this.rate * 90)
    let quietStart = -1, best = start, bestEnergy = Infinity
    const energies: { at: number; energy: number }[] = []
    for (let at = start; at + step <= this.count; at += step) {
      let energy = 0
      for (let j = at; j < at + step; j++) energy += this.buffer[j] ** 2
      energy /= step
      energies.push({ at, energy })
      if (energy <= .012 ** 2) {
        if (quietStart < 0) quietStart = at
        if (at + step - quietStart >= this.rate * .24) return this.zeroCrossing(Math.floor((quietStart + at + step) / 2))
      } else quietStart = -1
      if (energies.length >= 10) {
        const window = energies.slice(-10), average = window.reduce((sum, x) => sum + x.energy, 0) / 10
        if (average < bestEnergy) { bestEnergy = average; best = window[5].at }
      }
    }
    return force ? this.zeroCrossing(best) : 0
  }
  private zeroCrossing(at: number): number {
    let best = at, energy = Infinity
    const radius = Math.floor(this.rate * .005)
    for (let i = Math.max(1, at - radius); i < Math.min(this.count, at + radius); i++) {
      const cost = Math.abs(this.buffer[i]) + Math.abs(this.buffer[i - 1])
      if (cost < energy) { best = i; energy = cost }
    }
    return best
  }
  private cut(at: number): void {
    if (!at) return
    const bytes = encodeWave(this.buffer.subarray(0, at), this.rate)
    this.emit({ audio: audioBase64(bytes), durationMs: (bytes.length - 44) / 32 })
    this.buffer.copyWithin(0, at, this.count); this.count -= at; this.lastCheck = 0
  }
  finish(): void { if (this.count) this.cut(this.count) }
}
export interface Capture {
  start(level: (amplitude: number) => void, ended: () => void, segment?: (value: AudioSegment) => void): Promise<void>
  finish(): Promise<AudioSegment[]>
  dispose(): Promise<void>
}
/** Microphone and graph belong to one attempt, including pending permission prompts. */
export class Microphone implements Capture {
  private stream?: MediaStream; private context?: AudioContext; private worklet?: AudioWorkletNode
  private disposed = false; private splitter?: AudioSplitter; private segments: AudioSegment[] = []; private flushed?: () => void
  private result?: Promise<AudioSegment[]>
  async start(level: (amplitude: number) => void, ended: () => void, segment?: (value: AudioSegment) => void): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('请在 HTTPS 或 localhost 中使用麦克风')
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false })
    if (this.disposed) { stream.getTracks().forEach(t => t.stop()); throw new DOMException('Cancelled', 'AbortError') }
    this.stream = stream
    stream.getAudioTracks().forEach(t => t.addEventListener('ended', ended, { once: true }))
    const context = new AudioContext({ sampleRate: 16000 }); this.context = context
    this.splitter = new AudioSplitter(context.sampleRate, value => { this.segments.push(value); segment?.(value) })
    const code = `class BetterVoiceCapture extends AudioWorkletProcessor {
      constructor() { super(); this.done=false; this.port.onmessage=()=>{this.done=true;this.port.postMessage(null)}; }
      process(inputs) { if(this.done) return false; const channel=inputs[0]?.[0]; if(channel) { this.port.postMessage(channel.slice()); } return true; }
    } registerProcessor('better-voice-capture', BetterVoiceCapture);`
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    try { await context.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
    if (this.disposed) return
    const worklet = new AudioWorkletNode(context, 'better-voice-capture'); this.worklet = worklet
    let lastMeterAt = 0
    worklet.port.onmessage = (event: MessageEvent<Float32Array | null>) => {
      if (event.data === null) { this.flushed?.(); return }
      if (this.disposed) return
      const chunk = event.data
      if (!chunk.length) return
      this.splitter?.push(chunk)
      const now = performance.now()
      if (now - lastMeterAt >= 32) {
        lastMeterAt = now
        let squares = 0; for (const n of chunk) squares += n * n
        const rms = Math.sqrt(squares / chunk.length)
        level(Math.min(1, Math.sqrt(rms) * 2.4))
      }
    }
    const mute = context.createGain(); mute.gain.value = 0
    context.createMediaStreamSource(stream).connect(worklet).connect(mute).connect(context.destination)
    await context.resume()
  }
  finish(): Promise<AudioSegment[]> { return this.result ??= this.stopCapture() }
  private async stopCapture(): Promise<AudioSegment[]> {
    this.stream?.getTracks().forEach(track => track.stop())
    if (this.worklet && this.context?.state === 'running') await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 800)
      this.flushed = () => { clearTimeout(timer); resolve() }; this.worklet!.port.postMessage('finish')
    })
    const rate = this.context?.sampleRate ?? 16000
    const total = this.splitter?.totalSamples ?? 0, peak = this.splitter?.peak ?? 0
    this.splitter?.finish()
    const segments = this.segments
    await this.dispose()
    if (total < rate * 0.15) throw new Error('录音太短，请再说一次')
    if (peak < 0.001) throw new Error('没有听到声音，请检查麦克风')
    return segments
  }
  async dispose(): Promise<void> {
    this.disposed = true
    this.stream?.getTracks().forEach(t => t.stop()); this.stream = undefined
    if (this.worklet) { this.worklet.port.onmessage = null; this.worklet.disconnect(); this.worklet = undefined }
    const context = this.context; this.context = undefined
    this.flushed?.(); this.flushed = undefined; this.splitter = undefined; this.segments = []
    if (context && context.state !== 'closed') await context.close().catch(() => {})
  }
}
