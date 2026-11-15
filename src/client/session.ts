import { DEFAULTS, type HistoryEntry, type PreferencePatch, type Status, type ModelChoice, type ModelCapabilities, type ProcessingOptions, processingOptions } from '../shared.js'
import { BetterVoiceMachine, type VoiceApi } from './flow.js'
import { Microphone } from './audio.js'
import { History } from './history.js'
import { Recoveries, type RecoveryEntry } from './recovery.js'
export class Cell<T> {
  private listeners = new Set<() => void>()
  constructor(private value: T) {}
  getSnapshot = (): T => this.value
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  set(value: T): void { if (Object.is(value, this.value)) return; this.value = value; for (const fn of [...this.listeners]) fn() }
}
export interface Api extends VoiceApi {
  status(): Promise<Status>; configure(patch: PreferencePatch, revision: number): Promise<void>
  models(): Promise<ModelChoice[]>; capabilities(provider: string, model: string, signal: AbortSignal): Promise<ModelCapabilities>
}
export class VoiceClient {
  readonly preferences = new Cell<Status>({ ...DEFAULTS, configured: false, revision: 0, polishAvailable: false })
  readonly latest = new Cell<HistoryEntry | null>(null)
  readonly historyRevision = new Cell(0)
  readonly historyError = new Cell('')
  readonly recoveryRevision = new Cell(0)
  readonly recovering = new Cell('')
  readonly history: History
  readonly recoveries: Recoveries
  bindingCapture = false
  active?: { cancel(discard?: boolean): void }
  private recoveryFlow?: BetterVoiceMachine
  constructor(readonly api: Api, scope: string) {
    this.history = new History(scope)
    this.recoveries = new Recoveries(scope, () => this.recoveryRevision.set(this.recoveryRevision.getSnapshot() + 1))
    void this.history.migrate().catch(() => this.historyError.set('本地存储暂不可用，当前页面仍会保留内容。'))
  }
  changed(): void { this.historyRevision.set(this.historyRevision.getSnapshot() + 1) }
  async resume(entry: RecoveryEntry): Promise<void> {
    if (this.recovering.getSnapshot()) return
    this.recovering.set(entry.id)
    // A history operation acknowledges the archived result; it never obtains real composer actions.
    const machine = new BetterVoiceMachine({ captureInsertion: () => ({ start: 0, end: 0, draftRev: 0 }), insertText: () => true }, this.api, () => new Microphone(), () => {}, this.remember, this.recoveries)
    this.recoveryFlow = machine
    try { await machine.resume(entry); if (machine.state.phase === 'error' || machine.state.issue) throw new Error(machine.state.message) } finally { this.recovering.set(''); if (this.recoveryFlow === machine) this.recoveryFlow = undefined }
  }
  async repolish(entry: HistoryEntry): Promise<void> {
    if (this.recovering.getSnapshot()) return
    const record: RecoveryEntry = { id: entry.id, createdAt: entry.createdAt, context: entry.context ?? { before: '', after: '' }, segments: [], raw: entry.raw, text: entry.text, preservedText: entry.text, durationMs: entry.durationMs, message: '' }
    await this.recoveries.put(record).catch(() => {})
    await this.resume(record)
  }
  stopRecovery(discard = false): void { this.recoveryFlow?.cancel(discard) }
  dispose(): void { this.active?.cancel(); this.stopRecovery() }
  async refresh(): Promise<Status> {
    const value = await this.api.status()
    value.historyDays = this.history.configure(value)
    this.preferences.set(value); return value
  }
  async configure(patch: PreferencePatch, revision = this.preferences.getSnapshot().revision): Promise<void> {
    await this.api.configure(patch, revision)
    const value = await this.api.status(); value.historyDays = this.history.configure(value, patch.historyDays !== undefined)
    this.preferences.set(value); await this.history.purge(); this.changed()
  }
  remember = async (entry: HistoryEntry, recording?: RecoveryEntry, finalize = false): Promise<void> => {
    this.latest.set(entry)
    try { await this.history.add(entry, recording, finalize); this.historyError.set('') }
    catch (error) { this.historyError.set('本地归档未完成，文字仍保留在当前页面；录音可在待处理中下载。'); throw error }
    finally { this.changed() }
  }
  async remove(id: string): Promise<void> {
    if (this.recovering.getSnapshot() === id) this.stopRecovery()
    await this.history.remove(id); await this.recoveries.remove(id)
    if (this.latest.getSnapshot()?.id === id) this.latest.set(null)
    this.changed()
  }
  async clear(kind: 'history' | 'audio' | 'statistics' | 'all' = 'history'): Promise<void> {
    if (kind === 'all') { this.active?.cancel(true); this.stopRecovery(true) }
    if (kind === 'history') { await this.history.clear(); this.latest.set(null) }
    if (kind === 'audio') await this.history.clearAudio()
    if (kind === 'statistics') await this.history.clearStatistics()
    if (kind === 'all') { await this.history.clearAll(); this.latest.set(null); this.recoveries.clearMemory() }
    this.changed()
  }
  options(): ProcessingOptions { return processingOptions(this.preferences.getSnapshot()) }
}
