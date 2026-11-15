import 'fake-indexeddb/auto'
import { beforeAll, describe, it, expect, vi } from 'vitest'
import { History } from '../src/client/history.js'
import { Recoveries, type RecoveryEntry } from '../src/client/recovery.js'
import { idbRequest, transact, localDatabase } from '../src/client/database.js'
import { DEFAULTS, type HistoryEntry } from '../src/shared.js'
import { encodeWave, audioBase64 } from '../src/client/audio.js'
const memory = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value) }, removeItem: (key: string) => memory.delete(key) })
const entry = (id = crypto.randomUUID(), createdAt = Date.now()): HistoryEntry => ({ id, createdAt, raw: '你好，DeepSeek。', text: '你好，DeepSeek。', durationMs: 1000 })
const audio = audioBase64(encodeWave(new Float32Array(16000).fill(.1), 16000))
const recording = (row: HistoryEntry): RecoveryEntry => ({ ...row, context: { before: '', after: '' }, segments: [{ audio, durationMs: 1000, text: row.raw }], message: '' })
beforeAll(async () => {
  // Recreate the previous schema, including a different profile's data.
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('dsh-better-voice', 2)
    req.onupgradeneeded = () => { req.result.createObjectStore('history', { keyPath: 'id' }); req.result.createObjectStore('recovery', { keyPath: 'id' }) }
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error)
  })
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['history', 'recovery'], 'readwrite')
    tx.objectStore('history').put({ ...entry('legacy'), scope: 'legacy' })
    tx.objectStore('history').put({ ...entry('other-legacy'), scope: 'other' })
    tx.objectStore('recovery').put({ ...recording(entry('unfinished')), scope: 'legacy' })
    tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error)
  }); db.close()
})
describe('v3 local migration and independent archives', () => {
  it('upgrades v2 without losing history or unfinished audio, backfills only recoverable statistics', async () => {
    const history = new History('legacy'); await history.migrate(); await history.migrate()
    const db = await localDatabase(); expect(db.version).toBe(3); expect([...db.objectStoreNames]).toEqual(expect.arrayContaining(['metrics', 'audio', 'meta', 'history', 'recovery'])); db.close()
    expect((await history.list()).map(r => r.id)).toEqual(['legacy'])
    expect((await history.metrics()).map(r => r.id)).toEqual(['legacy'])
    expect((await new Recoveries('legacy', () => {}).list()).map(r => r.id)).toEqual(['unfinished'])
    expect(await new History('other').list()).toHaveLength(1)
  })
  it('preserves a disabled legacy history preference and continues counting genuine new dictations', async () => {
    const scope = crypto.randomUUID(); localStorage.setItem('better-voice-history:' + scope, 'off')
    const history = new History(scope)
    expect(history.configure(DEFAULTS)).toBe(0); await history.add(entry())
    expect(await history.list()).toHaveLength(0); expect(await history.metrics()).toHaveLength(1)
    expect(history.configure(DEFAULTS, true)).toBe(30); await history.add(entry()); expect(await history.list()).toHaveLength(1)
  })
  it('counts the same dictation once across fallback, retry, recovery and repolish', async () => {
    const history = new History(crypto.randomUUID()), row = entry()
    await history.add(row); await history.add({ ...row, text: '重新优化' }); await history.update({ ...row, text: '再次优化' })
    expect(await history.metrics()).toHaveLength(1); expect((await history.list())[0].text).toBe('再次优化')
    await history.remove(row.id); expect(await history.list()).toHaveLength(0); expect(await history.metrics()).toHaveLength(1)
  })
  it('removes expired text and successful audio while preserving cumulative metrics and unfinished recordings', async () => {
    const scope = crypto.randomUUID(), history = new History(scope), recovery = new Recoveries(scope, () => {})
    history.configure({ ...DEFAULTS, historyDays: -1, saveAudio: true }, true)
    const row = entry(undefined, Date.now() - 31 * 86400000); await recovery.put(recording(row)); await history.add(row, recording(row))
    expect(await history.audio(row.id)).toBeInstanceOf(Blob)
    history.configure(DEFAULTS, true); await history.purge()
    expect(await history.list()).toHaveLength(0); expect(await history.audioIds()).toHaveLength(0)
    expect(await history.metrics()).toHaveLength(1); expect(await recovery.list()).toHaveLength(1)
  })
  it('does not save successful audio by default, and disabling affects only new recordings', async () => {
    const history = new History(crypto.randomUUID()), a = entry(), b = entry(), c = entry()
    await history.add(a, recording(a)); expect(await history.audio(a.id)).toBeUndefined()
    history.configure({ ...DEFAULTS, saveAudio: true }, true); await history.add(b, recording(b))
    history.configure(DEFAULTS, true); await history.add(c, recording(c))
    expect(await history.audioIds()).toEqual(new Set([b.id])); expect((await history.audio(b.id))?.type).toBe('audio/wav')
  })
  it('commits the audio archive before removing its recovery backup', async () => {
    const scope = crypto.randomUUID(), history = new History(scope), recovery = new Recoveries(scope, () => {}), row = entry()
    history.configure({ ...DEFAULTS, saveAudio: true }, true); await recovery.put(recording(row)); await history.add(row, recording(row), true)
    expect(await history.audio(row.id)).toBeInstanceOf(Blob)
    const durable = await transact(['recovery'], false, tx => idbRequest(tx.objectStore('recovery').get(row.id)))
    expect(durable).toBeUndefined()
  })
  it('rolls back recovery deletion if archival fails and retains the memory backup', async () => {
    const scope = crypto.randomUUID(), history = new History(scope), recovery = new Recoveries(scope, () => {}), row = entry()
    history.configure({ ...DEFAULTS, saveAudio: true }, true); await recovery.put(recording(row))
    const invalid = { ...recording(row), segments: [{ audio: 'invalid wav', durationMs: 1000 }] }
    await expect(history.add(row, invalid, true)).rejects.toThrow()
    expect(await recovery.list()).toHaveLength(1); expect(await history.list()).toHaveLength(0)
  })
  it('has no old 100-entry cap and isolates profiles on deletion', async () => {
    const scope = crypto.randomUUID(), history = new History(scope)
    await history.migrate()
    await transact(['history'], true, tx => { for (let i = 0; i < 105; i++) tx.objectStore('history').put({ ...entry(`${scope}-${i}`), scope }) })
    expect(await history.list()).toHaveLength(105); await history.clear()
    expect(await history.list()).toHaveLength(0); expect(await new History('other').list()).toHaveLength(1)
  })
  it('clears statistics without backfilling old history or counting a retry of an old recording', async () => {
    const history = new History(crypto.randomUUID()), row = entry(undefined, Date.now() - 10000)
    await history.add(row); await history.clearStatistics(); await history.add(row)
    expect(await history.metrics()).toHaveLength(0); expect(await history.list()).toHaveLength(1)
    await history.add(entry(undefined, Date.now() + 1)); expect(await history.metrics()).toHaveLength(1)
  })
  it('clears successful recordings, text, statistics, and all local data independently', async () => {
    const scope = crypto.randomUUID(), history = new History(scope), recoveries = new Recoveries(scope, () => {}), row = entry()
    history.configure({ ...DEFAULTS, saveAudio: true }, true); await history.add(row, recording(row)); await recoveries.put(recording(row))
    await history.clearAudio(); expect(await history.audioIds()).toHaveLength(0); expect(await history.list()).toHaveLength(1)
    await history.clear(); expect(await history.metrics()).toHaveLength(1); expect(await recoveries.list()).toHaveLength(1)
    await history.clearAll(); recoveries.clearMemory(); expect(await history.metrics()).toHaveLength(0); expect(await recoveries.list()).toHaveLength(0)
  })
})
