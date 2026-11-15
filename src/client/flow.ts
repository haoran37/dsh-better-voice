import { fallbackPlan, type OptimizationPlan, type DraftContext, type HistoryEntry, type Transcription, type ProcessingOptions, type PreparedProcessing, type PolishResult } from '../shared.js'
import type { Capture } from './audio.js'
import type { RecoveryEntry, RecoveryStorage } from './recovery.js'
export interface Span { start: number; end: number; draftRev: number }
export interface Editor { captureInsertion(): Span; insertText(text: string, span: Span): boolean; captureContext?(span: Span): DraftContext }
export interface VoiceApi {
  transcribe(audio: string, signal: AbortSignal): Promise<Transcription>
  analyze?(text: string, context: DraftContext, signal: AbortSignal, options?: ProcessingOptions): Promise<OptimizationPlan>
  polish(text: string, context: DraftContext, signal: AbortSignal, options?: ProcessingOptions, plan?: OptimizationPlan): Promise<string | PolishResult>
  prepare?(context: DraftContext, signal: AbortSignal): Promise<PreparedProcessing>
}
export type Phase = 'idle' | 'requesting' | 'recording' | 'transcribing' | 'polishing' | 'done' | 'error'
export interface FlowState {
  phase: Phase; raw: string; text: string; pending: boolean; message: string; seconds: number; level: number; levels: number[]
  completed: number; total: number; backup: 'none' | 'memory' | 'device'; issue: '' | 'asr' | 'polish' | 'draft' | 'microphone' | 'storage'
}
export const initialFlow = (): FlowState => ({ phase: 'idle', raw: '', text: '', pending: false, message: '', seconds: 0, level: 0, levels: [], completed: 0, total: 0, backup: 'none', issue: '' })
interface Attempt {
  abort: AbortController; capture?: Capture; span: Span; record: RecoveryEntry; writes: Promise<void>; backup: 'memory' | 'device'; archived?: boolean
}
const busy = (phase: Phase) => ['requesting', 'recording', 'transcribing', 'polishing'].includes(phase)

/** Bound each LLM request too: a long recording must not become a truncated completion. */
export function splitTranscript(text: string, limit = 6000): string[] {
  const parts: string[] = []; let rest = text
  while (rest.length > limit) {
    let at = limit
    for (let i = limit; i > limit * .65; i--) if (/[\n。！？.!?]/u.test(rest[i - 1])) { at = i; break }
    if (at < rest.length && /[\uDC00-\uDFFF]/u.test(rest[at])) at--
    parts.push(rest.slice(0, at)); rest = rest.slice(at)
  }
  if (rest) parts.push(rest)
  return parts
}
/** One session-scoped state machine; recovery never silently targets a different draft. */
export class BetterVoiceMachine {
  state = initialFlow()
  private current?: Attempt
  private timer?: ReturnType<typeof setInterval>; private generation = 0; private inserted?: Span
  constructor(private editor: Editor, private api: VoiceApi, private createCapture: () => Capture, private changed: (state: FlowState) => void, private save: (entry: HistoryEntry, recording?: RecoveryEntry, finalize?: boolean) => void | Promise<void>, private recovery?: RecoveryStorage) {}
  private async prepare(current: Attempt): Promise<void> {
    if (!this.api.prepare) return
    const prepared = await this.api.prepare(current.record.context, current.abort.signal)
    if (prepared.configKey !== current.record.configKey) { current.record.parts = undefined; current.record.plan = undefined }
    Object.assign(current.record, prepared)
  }
  private update(patch: Partial<FlowState>) { this.state = { ...this.state, ...patch }; this.changed(this.state) }
  private checkpoint(current: Attempt): Promise<void> {
    const snapshot: RecoveryEntry = { ...current.record, context: { ...current.record.context }, segments: current.record.segments.map(s => ({ ...s })), parts: current.record.parts?.map(p => ({ ...p })) }
    current.writes = current.writes.then(async () => {
      try { if (this.recovery) { await this.recovery.put(snapshot); current.backup = 'device' } }
      catch { current.backup = 'memory' }
      if (this.current === current) this.update({ backup: current.backup })
    })
    return current.writes
  }
  async start() {
    if (busy(this.state.phase)) return
    this.cancel()
    const span = this.editor.captureInsertion(), gen = this.generation
    const current: Attempt = { abort: new AbortController(), capture: this.createCapture(), span, writes: Promise.resolve(), backup: 'memory', record: {
      id: crypto.randomUUID(), createdAt: Date.now(), context: this.editor.captureContext?.(span) ?? { before: '', after: '' }, segments: [], raw: '', text: '', message: '',
    } }
    this.current = current; this.update({ ...initialFlow(), phase: 'requesting' })
    try {
      await this.prepare(current)
      if (gen !== this.generation) { await current.capture!.dispose(); return }
      await current.capture!.start(level => {
        if (gen === this.generation) this.update({ level, levels: [...this.state.levels.slice(-255), level] })
      }, () => {
        if (gen === this.generation && this.state.phase === 'recording') void this.finish()
      }, segment => {
        if (gen !== this.generation) return
        current.record.segments.push(segment)
        void this.checkpoint(current)
      })
      if (gen !== this.generation) { await current.capture!.dispose(); return }
      this.update({ phase: 'recording' }); const started = Date.now()
      this.timer = setInterval(() => { this.update({ seconds: (Date.now() - started) / 1000 }) }, 100)
    } catch (error) {
      await current.capture?.dispose()
      if (gen === this.generation) this.update({ phase: 'error', issue: 'microphone', message: microphoneError(error) })
    }
  }
  async finish(): Promise<boolean> {
    if (!this.current?.capture || this.state.phase !== 'recording') return false
    clearInterval(this.timer); const current = this.current, gen = this.generation
    this.update({ phase: 'transcribing', level: 0 })
    try {
      const capture = current.capture!
      const segments = await capture.finish(); await capture.dispose(); current.capture = undefined
      if (gen !== this.generation) return false
      current.record.segments = segments.map(segment => ({ ...segment }))
      this.update({ total: segments.length, backup: 'memory' })
      await this.checkpoint(current)
      if (gen === this.generation) return await this.process(gen)
    } catch (error) {
      if (gen === this.generation) this.update({ phase: 'error', issue: 'microphone', message: microphoneError(error) })
    }
    return false
  }
  async resume(record: RecoveryEntry): Promise<void> {
    this.cancel()
    const gen = this.generation
    const current: Attempt = { abort: new AbortController(), span: this.editor.captureInsertion(), record: structuredClone(record), writes: Promise.resolve(), backup: 'device' }
    this.current = current
    this.update({ ...initialFlow(), phase: 'error', backup: 'device', total: record.segments.length, raw: record.raw, text: record.text })
    await this.prepare(current)
    if (gen === this.generation) await this.process(gen)
  }
  async retry(): Promise<void> {
    if (this.retryable && !busy(this.state.phase) && this.current) {
      const current = this.current, gen = this.generation
      this.update({ phase: 'transcribing', issue: '', message: '' })
      try { await this.prepare(current); if (gen === this.generation) await this.process(gen) }
      catch (error) { if (gen === this.generation) this.update({ phase: 'error', issue: 'polish', message: failureMessage(error) }) }
    }
  }
  private async process(gen: number): Promise<boolean> {
    const current = this.current; if (!current || (!current.record.segments.length && !current.record.raw.trim())) return false
    const record = current.record, signal = current.abort.signal
    this.update({ phase: 'transcribing', message: '', issue: '', completed: record.segments.filter(s => s.text !== undefined).length, total: record.segments.length })
    for (const segment of record.segments) {
      if (gen !== this.generation) return false
      if (segment.text !== undefined) continue
      try {
        const result = await this.api.transcribe(segment.audio, signal)
        if (gen !== this.generation) return false
        segment.text = result.text; segment.error = undefined
      } catch (error) {
        if (gen !== this.generation) return false
        segment.error = failureMessage(error)
      }
      record.raw = record.segments.map(s => s.text?.trim()).filter(Boolean).join('\n')
      this.update({ raw: record.raw, completed: record.segments.filter(s => s.text !== undefined).length })
      await this.checkpoint(current)
    }
    if (gen !== this.generation) return false
    const failed = record.segments.findIndex(s => s.text === undefined)
    if (failed >= 0 || !record.raw.trim()) {
      record.message = failed >= 0 ? '第 ' + (failed + 1) + '/' + record.segments.length + ' 段未完成：' + record.segments[failed].error : '没有识别到文字，可重试或下载录音检查麦克风'
      if (failed < 0) for (const segment of record.segments) segment.text = undefined
      await this.checkpoint(current)
      if (gen === this.generation) this.update({ phase: 'error', issue: 'asr', message: record.message })
      return false
    }
    this.update({ phase: 'polishing', raw: record.raw })
    if (record.plan?.source === 'fallback' && record.parts?.length && record.parts.every(part => part.text === undefined)) record.plan = undefined
    if (!record.plan && this.api.analyze) {
      let plan: OptimizationPlan
      try { plan = await this.api.analyze(record.raw, record.context, signal, record.options) }
      catch { if (gen !== this.generation || signal.aborted) return false; plan = fallbackPlan() }
      if (gen !== this.generation) return false
      record.plan = plan; await this.checkpoint(current)
    }
    record.parts ??= splitTranscript(record.raw, record.maxInputChars ?? 6000).map(source => ({ source }))
    for (let i = 0; i < record.parts.length; i++) {
      const part = record.parts[i]
      if (gen !== this.generation) return false
      if (part.text !== undefined) continue
      const before = i ? (record.parts[i - 1].text ?? record.parts[i - 1].source).slice(-2000) : record.context.before
      const after = i === record.parts.length - 1 ? record.context.after : ''
      try {
        const result = await this.api.polish(part.source, { ...record.context, before, after }, signal, record.options, record.plan)
        const output = typeof result === 'string' ? result : result.text
        if (typeof result !== 'string') { record.route = result; record.plan ??= result.plan }
        if (!output.trim()) throw new Error('优化结果为空')
        if (gen !== this.generation) return false
        part.text = output; part.error = undefined
      } catch (error) {
        if (gen !== this.generation) return false
        part.error = failureMessage(error)
      }
      await this.checkpoint(current)
    }
    if (gen !== this.generation) return false
    const polishFailed = record.parts.some(p => p.text === undefined)
    record.text = polishFailed && record.preservedText ? record.preservedText : record.parts.map(p => p.text ?? p.source).join('\n')
    const at = this.inserted ?? current.span
    const unchangedFallback = this.inserted && record.text === this.state.text
    const applied = unchangedFallback ? this.editor.captureInsertion().draftRev === at.draftRev : this.editor.insertText(record.text, at)
    this.inserted = applied ? { start: at.start, end: at.start + record.text.length, draftRev: this.editor.captureInsertion().draftRev } : undefined
    record.message = polishFailed ? '优化暂未完成，已保留原文；可只重试优化' : !applied ? '草稿已变化，文字已保留，可选择插入或复制' : ''
    await this.checkpoint(current)
    if (gen !== this.generation) return false
    this.update({ phase: 'done', text: record.text, pending: !applied, message: record.message, issue: polishFailed ? 'polish' : !applied ? 'draft' : '' })
    let archived = false
    try {
      await this.save({ id: record.id, createdAt: record.createdAt, raw: record.raw, text: record.text, context: record.context, durationMs: record.durationMs ?? record.segments.reduce((sum, s) => sum + s.durationMs, 0), ...(record.route ? { provider: record.route.provider, model: record.route.model, reasoningEffort: record.route.reasoningEffort } : {}) }, record, Boolean(applied && !polishFailed))
      archived = true; current.archived = true
      record.archivePending = false
    } catch {
      if (gen === this.generation) {
        record.archivePending = true; record.message = '本地归档未完成，文字和录音仍在待处理中，可重试保存或下载。'
        await this.checkpoint(current)
        if (gen === this.generation) this.update({ issue: 'storage', message: '文字已保留，本地归档未完成；可从待处理记录下载录音或重试' })
      }
    }
    if (applied && !polishFailed && archived) await this.complete(current)
    return Boolean(applied && gen === this.generation)
  }
  private async complete(current: Attempt): Promise<void> {
    await current.writes
    try { await this.recovery?.remove(current.record.id); current.record.segments = [] } catch { /* Keep a recoverable copy if deletion fails. */ }
  }
  restore(): boolean {
    if (!this.inserted || this.state.raw === this.state.text) return false
    if (!this.editor.insertText(this.state.raw, this.inserted)) { this.update({ message: '草稿已编辑，可查看或复制原文' }); return false }
    this.inserted = undefined; this.update({ text: this.state.raw, message: '已恢复原文' }); return true
  }
  insert(text = this.state.text): boolean {
    if (!text || !this.editor.insertText(text, this.editor.captureInsertion())) return false
    this.inserted = undefined; this.update({ pending: false, message: '已插入', issue: '' })
    if (this.current?.archived && !this.current.record.parts?.some(p => p.text === undefined)) void this.complete(this.current)
    return true
  }
  get recording(): RecoveryEntry | undefined { return this.current?.record }
  get retryable() { return Boolean((this.current?.record.segments.length || this.current?.record.raw.trim()) && (this.state.phase === 'error' || this.state.issue === 'polish' || this.state.issue === 'storage')) }
  fail(message: string) { this.update({ phase: 'error', message }) }
  cancel(discard = false) {
    const current = this.current, captureStarted = this.state.phase !== 'requesting'
    this.generation++; clearInterval(this.timer); current?.abort.abort()
    this.current = undefined; this.inserted = undefined; this.update(initialFlow())
    if (!current) return
    if (!discard && captureStarted && current.capture) {
      void current.capture.finish().then(segments => { current.record.segments = segments; return this.checkpoint(current) }).catch(() => {})
    } else void current.capture?.dispose()
    if (discard) void current.writes.then(() => this.recovery?.remove(current.record.id)).catch(() => {})
  }
}
function failureMessage(error: unknown): string { return error instanceof Error ? error.message : '连接暂不可用，请稍后重试' }
function microphoneError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return '请允许麦克风访问后重试'
    if (error.name === 'NotFoundError') return '没有找到麦克风，请连接后重试'
    if (error.name === 'NotReadableError') return '麦克风被占用，请释放后重试'
    return error.message
  }
  return '无法启动录音，请检查麦克风后重试'
}
