import type { HistoryEntry, Preferences } from '../shared.js'
import { transact, idbRequest, localDatabase } from './database.js'
import { recordingWave, type RecoveryEntry } from './recovery.js'
import { countUnits, localDay, type Metric } from './metrics.js'
export { localDatabase }
export class History {
  private days = 30; private keepAudio = false; private migration?: Promise<void>
  constructor(private readonly scope: string) {}
  get enabled(): boolean { try { return this.days !== 0 && localStorage.getItem('better-voice-history:' + this.scope) !== 'off' } catch { return this.days !== 0 } }
  set enabled(value: boolean) { this.days = value ? 30 : 0; localStorage.setItem('better-voice-history:' + this.scope, value ? 'on' : 'off') }
  configure(prefs: Preferences, explicit = false): number {
    if (explicit) { try { localStorage.setItem('better-voice-history:' + this.scope, prefs.historyDays ? 'on' : 'off') } catch {} }
    this.days = prefs.historyDays; this.keepAudio = prefs.saveAudio
    return this.enabled ? this.days : 0
  }
  migrate(): Promise<void> {
    return this.migration ??= transact(['history', 'metrics', 'meta'], true, async tx => {
      const meta = tx.objectStore('meta'), metrics = tx.objectStore('metrics')
      if (await idbRequest(meta.get([this.scope, 'migrated-v3']))) return
      const rows = await idbRequest(tx.objectStore('history').getAll())
      for (const row of rows.filter(row => row.scope === this.scope)) {
        if (!await idbRequest(metrics.get([this.scope, row.id]))) metrics.put({ ...this.metric(row), scope: this.scope })
      }
      meta.put({ scope: this.scope, id: 'migrated-v3', at: Date.now() })
    }).catch(error => { this.migration = undefined; throw error })
  }
  private metric(entry: HistoryEntry): Metric { return { id: entry.id, createdAt: entry.createdAt, day: localDay(entry.createdAt), units: countUnits(entry.raw), durationMs: entry.durationMs } }
  async purge(): Promise<void> {
    if (this.days <= 0) return
    const threshold = Date.now() - this.days * 86400000
    await transact(['history', 'audio'], true, async tx => {
      for (const name of ['history', 'audio']) {
        const store = tx.objectStore(name), rows = await idbRequest(store.getAll())
        for (const row of rows) if (row.scope === this.scope && row.createdAt < threshold) store.delete(name === 'history' ? row.id : [this.scope, row.id])
      }
    })
  }
  async list(): Promise<HistoryEntry[]> {
    await this.migrate(); await this.purge()
    return transact(['history'], false, async tx => (await idbRequest(tx.objectStore('history').getAll())).filter(row => row.scope === this.scope).sort((a, b) => b.createdAt - a.createdAt).map(({ scope: _, ...row }) => row))
  }
  async metrics(): Promise<Metric[]> {
    await this.migrate()
    return transact(['metrics'], false, async tx => (await idbRequest(tx.objectStore('metrics').getAll())).filter(row => row.scope === this.scope).map(({ scope: _, ...row }) => row))
  }
  async add(entry: HistoryEntry, recording?: RecoveryEntry, finalize = false): Promise<void> {
    await this.migrate()
    // Build a Blob outside the transaction; successful audio is archived before recovery deletion.
    const blob = this.keepAudio && this.enabled && recording?.segments.length ? recordingWave(recording) : undefined
    await transact(['history', 'metrics', 'audio', 'recovery', 'meta'], true, async tx => {
      const reset = await idbRequest(tx.objectStore('meta').get([this.scope, 'stats-reset']))
      const metrics = tx.objectStore('metrics')
      if (entry.createdAt >= (reset?.at ?? 0) && !await idbRequest(metrics.get([this.scope, entry.id]))) metrics.put({ ...this.metric(entry), scope: this.scope })
      if (this.enabled) tx.objectStore('history').put({ ...entry, scope: this.scope })
      if (blob) tx.objectStore('audio').put({ scope: this.scope, id: entry.id, createdAt: entry.createdAt, blob })
      if (finalize) {
        const recovery = await idbRequest(tx.objectStore('recovery').get(entry.id))
        if (recovery?.scope === this.scope) tx.objectStore('recovery').delete(entry.id)
      }
    })
    await this.purge()
  }
  async update(entry: HistoryEntry): Promise<void> {
    await transact(['history'], true, async tx => { const old = await idbRequest(tx.objectStore('history').get(entry.id)); if (old?.scope === this.scope && this.enabled) tx.objectStore('history').put({ ...entry, scope: this.scope }) })
  }
  async audio(id: string): Promise<Blob | undefined> { return transact(['audio'], false, async tx => (await idbRequest(tx.objectStore('audio').get([this.scope, id])))?.blob) }
  async audioIds(): Promise<Set<string>> { return transact(['audio'], false, async tx => new Set((await idbRequest(tx.objectStore('audio').getAll())).filter(row => row.scope === this.scope).map(row => row.id))) }
  async remove(id: string): Promise<void> {
    await transact(['history', 'audio'], true, async tx => {
      const old = await idbRequest(tx.objectStore('history').get(id)); if (old?.scope === this.scope) tx.objectStore('history').delete(id)
      tx.objectStore('audio').delete([this.scope, id])
    })
  }
  async clear(): Promise<void> { await this.clearStores(['history', 'audio']) }
  async clearAudio(): Promise<void> { await this.clearStores(['audio']) }
  async clearStatistics(): Promise<void> {
    await this.clearStores(['metrics'], true)
  }
  async clearAll(): Promise<void> { await this.clearStores(['history', 'audio', 'metrics', 'recovery'], true) }
  private async clearStores(names: string[], resetStatistics = false): Promise<void> {
    await transact([...names, ...(resetStatistics ? ['meta'] : [])], true, async tx => {
      for (const name of names) {
        const store = tx.objectStore(name), rows = await idbRequest(store.getAll())
        for (const row of rows) if (row.scope === this.scope) store.delete(name === 'history' || name === 'recovery' ? row.id : [this.scope, row.id])
      }
      if (resetStatistics) { tx.objectStore('meta').put({ scope: this.scope, id: 'stats-reset', at: Date.now() }); tx.objectStore('meta').put({ scope: this.scope, id: 'migrated-v3', at: Date.now() }) }
    })
  }
}
