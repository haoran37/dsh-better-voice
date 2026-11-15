import type { DraftContext, ProcessingOptions, PolishResult, OptimizationPlan } from '../shared.js'
import type { AudioSegment } from './audio.js'
import { localDatabase } from './database.js'

export interface SavedSegment extends AudioSegment { text?: string; error?: string }
export interface PolishPart { source: string; text?: string; error?: string }
export interface RecoveryEntry {
  id: string; createdAt: number; segments: SavedSegment[]; context: DraftContext
  raw: string; text: string; parts?: PolishPart[]; message: string; volatile?: boolean
  options?: ProcessingOptions; configKey?: string; maxInputChars?: number; route?: PolishResult
  plan?: OptimizationPlan
  archivePending?: boolean
  durationMs?: number; preservedText?: string
}
export interface RecoveryStorage { put(entry: RecoveryEntry): Promise<void>; remove(id: string): Promise<void> }

/** Unfinished audio is retained independently of the text retention period. */
export class Recoveries implements RecoveryStorage {
  private memory = new Map<string, RecoveryEntry>()
  constructor(private scope: string, private changed: () => void) {}
  forget(id: string): void { this.memory.delete(id); this.changed() }
  clearMemory(): void { this.memory.clear(); this.changed() }
  private async run<T>(write: boolean, action: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T> {
    const db = await localDatabase()
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction('recovery', write ? 'readwrite' : 'readonly'); let result: T
      tx.oncomplete = () => { db.close(); if (write) this.changed(); resolve(result) }
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error ?? new Error('本地存储不可用')) }
      try { action(tx.objectStore('recovery'), value => { result = value }) } catch (error) { db.close(); reject(error) }
    })
  }
  async list(): Promise<RecoveryEntry[]> {
    let stored: RecoveryEntry[] = []
    try {
      stored = await this.run<RecoveryEntry[]>(false, (store, done) => {
        const req = store.getAll()
        req.onsuccess = () => done(req.result.filter(row => row.scope === this.scope).map(({ scope: _, ...row }) => row))
      })
    } catch { /* Memory copies also survive switching views when storage is unavailable. */ }
    const rows = new Map(stored.map(row => [row.id, row]))
    for (const [id, row] of this.memory) rows.set(id, row)
    return [...rows.values()].sort((a, b) => b.createdAt - a.createdAt)
  }
  async put(entry: RecoveryEntry): Promise<void> {
    const copy = structuredClone(entry); delete copy.volatile
    this.memory.set(entry.id, { ...copy, volatile: true })
    try {
      await this.run<void>(true, (store, done) => { store.put({ ...copy, scope: this.scope }); done() })
      this.memory.set(entry.id, copy)
    } finally { this.changed() }
  }
  async remove(id: string): Promise<void> {
    await this.run<void>(true, (store, done) => { const req = store.get(id); req.onsuccess = () => { if (req.result?.scope === this.scope) store.delete(id); done() } })
    this.memory.delete(id); this.changed()
  }
}

/** Each part is independently downloadable; also allow one lossless joined WAV. */
export function recordingWave(entry: RecoveryEntry): Blob {
  const pcm: Uint8Array[] = []; let length = 0
  for (const segment of entry.segments) {
    const binary = atob(segment.audio), bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    const header = new DataView(bytes.buffer), tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
    if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE' || tag(12) !== 'fmt ' || tag(36) !== 'data' || header.getUint16(20, true) !== 1 || header.getUint16(22, true) !== 1 || header.getUint32(24, true) !== 16000 || header.getUint16(34, true) !== 16 || header.getUint32(40, true) !== bytes.length - 44 || (bytes.length - 44) % 2) throw new Error('录音片段损坏，暂未归档；原始副本仍保留')
    const data = bytes.subarray(44); pcm.push(data); length += data.length
  }
  if (length > 0xffffffff - 36) throw new Error('录音过长，请分段导出')
  const header = new Uint8Array(44), view = new DataView(header.buffer)
  for (const [at, tag] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) for (let i = 0; i < tag.length; i++) header[at + i] = tag.charCodeAt(i)
  view.setUint32(4, 36 + length, true); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true); view.setUint32(28, 32000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); view.setUint32(40, length, true)
  return new Blob([header, ...pcm as Uint8Array<ArrayBuffer>[]], { type: 'audio/wav' })
}
export function downloadRecording(entry: RecoveryEntry): void {
  const url = URL.createObjectURL(recordingWave(entry)), link = document.createElement('a')
  link.href = url; link.download = `听写-${new Date(entry.createdAt).toISOString().replace(/[:.]/g, '-')}.wav`; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
