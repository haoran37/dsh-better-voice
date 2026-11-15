import { type Context, type Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type {} from '@deepseek-ai/dsh-session'
import type { SessionStore } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-llm'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { DEFAULTS, dictionaryConflict, type DraftContext, type Preferences, type PreferencePatch, type ProcessingOptions, type Status, type Term, type Transcription, type Enhancements, type ModelChoice, type ModelCapabilities, type PreparedProcessing, type PolishRequest, type PolishResult, type OptimizationPlan } from '../shared.js'
import { DeepSeek, ProviderFailure } from './deepseek.js'
import { Polisher } from './polisher.js'
export type { DraftContext, Preferences, PreferencePatch, ProcessingOptions, Status, Term, Transcription, Enhancements, ModelChoice, ModelCapabilities, PreparedProcessing, PolishRequest, PolishResult, OptimizationPlan } from '../shared.js'
export const name = 'better-voice'
export const inject = ['credentials', 'settings', 'llm', 'sessions']
export interface Config {
  provider: Volatile<string>; model: Volatile<string>; reasoningEffort: Volatile<string>; dictionary: Volatile<Term[]>; shortcut: Volatile<string>
  enhancements: Volatile<Enhancements>; systemPrompt: Volatile<string>; historyDays: Volatile<number>; saveAudio: Volatile<boolean>; typingSpeed: Volatile<number>
}
export const Config = z.object({
  provider: z.string().max(150).default(DEFAULTS.provider).volatile(),
  model: z.string().min(1).max(150).default(DEFAULTS.model).volatile(),
  reasoningEffort: z.string().max(100).default(DEFAULTS.reasoningEffort).volatile(),
  dictionary: z.array(z.object({ id: z.string().max(150), word: z.string().min(1).max(100), aliases: z.array(z.string().min(1).max(100)).max(20) })).max(500).default([]).volatile(),
  shortcut: z.string().min(1).max(128).default(DEFAULTS.shortcut).volatile(),
  enhancements: z.object({ math: z.boolean().default(false), context: z.boolean().default(false), terms: z.boolean().default(true), style: z.boolean().default(true) }).default(DEFAULTS.enhancements).volatile(),
  systemPrompt: z.string().min(1).max(16000).default(DEFAULTS.systemPrompt).volatile(),
  historyDays: z.union([0, 7, 30, 90, -1]).default(30).volatile(),
  saveAudio: z.boolean().default(false).volatile(),
  typingSpeed: z.number().min(1).max(1000).default(60).volatile(),
})
declare module '@deepseek-ai/cordis' { interface Context { betterVoice: BetterVoice } }
declare module '@deepseek-ai/dsh-typert-protocol' { interface RemoteErrorDetailsMap { 'better-voice/failed': { reason: string } } }
export class BetterVoice extends TypertRemoteService {
  private readonly provider: DeepSeek
  private readonly polisher: Polisher
  private readonly lifetime = new AbortController()
  private readonly entry: string
  constructor(ctx: Context, private readonly config: Config) {
    super(ctx, 'betterVoice', { namespace: 'betterVoice' })
    this.entry = ctx.fiber.entry?.options.id ?? 'better-voice'
    this.provider = new DeepSeek(async () => (await ctx.credentials.resolve(credentialRef('DEEPSEEK_API_KEY')))?.value ?? '')
    // This compilation includes both UI and Host faces; the running Host owns the SessionStore.
    this.polisher = new Polisher(ctx.llm, ctx.get('sessions') as unknown as Pick<SessionStore, 'get'>)
    ctx.on('llm/adapters-updated', () => this.polisher.invalidate())
    ctx.on('llm/models-updated', () => this.polisher.invalidate())
    ctx.effect(() => () => { this.lifetime.abort() })
  }
  private preferences(): Preferences {
    return {
      provider: this.config.provider.get(), model: this.config.model.get(), reasoningEffort: this.config.reasoningEffort.get(),
      dictionary: this.config.dictionary.get().map((t, i) => {
        let hash = 2166136261; for (const char of t.word) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619)
        return { id: t.id || `legacy-${i}-${(hash >>> 0).toString(16)}`, word: t.word, aliases: [...t.aliases] }
      }),
      shortcut: this.config.shortcut.get(), enhancements: { ...this.config.enhancements.get() }, systemPrompt: this.config.systemPrompt.get(),
      historyDays: this.config.historyDays.get(), saveAudio: this.config.saveAudio.get(), typingSpeed: this.config.typingSpeed.get(),
    }
  }
  @Remote
  async status(): Promise<Status> {
    const info = await this.ctx.credentials.describe(credentialRef('DEEPSEEK_API_KEY')), prefs = this.preferences()
    const revision = this.ctx.settings.describe().find(row => row.ns === this.entry)?.revision ?? 0
    let polishAvailable = false
    try { polishAvailable = (await this.polisher.models()).some(m => m.provider === prefs.provider && m.id === prefs.model) } catch {}
    return { ...prefs, configured: info.configured, revision, polishAvailable }
  }
  @Remote
  async configure(patch: PreferencePatch, expectedRevision: number): Promise<void> {
    if (patch.dictionary) {
      const error = dictionaryConflict(patch.dictionary)
      if (error) throw new RemoteError('better-voice/failed', error, { reason: 'dictionary' })
    }
    await this.ctx.settings.update(this.entry, patch, expectedRevision)
  }
  @Remote
  async models(): Promise<ModelChoice[]> { return this.polisher.models() }
  @Remote
  async capabilities(provider: string, model: string, signal: AbortSignal): Promise<ModelCapabilities> {
    return this.guard(() => this.polisher.capabilities(provider, model, AbortSignal.any([signal, this.lifetime.signal])))
  }
  @Remote
  async prepare(context: DraftContext, signal: AbortSignal): Promise<PreparedProcessing> {
    return this.guard(() => this.polisher.prepare(context, this.preferences(), AbortSignal.any([signal, this.lifetime.signal])))
  }
  @Remote
  async transcribe(audioBase64: string, signal: AbortSignal): Promise<Transcription> {
    return this.guard(() => this.provider.transcribe(audioBase64, AbortSignal.any([signal, this.lifetime.signal])))
  }
  @Remote
  async analyze(request: PolishRequest, signal: AbortSignal): Promise<OptimizationPlan> {
    return this.guard(() => this.polisher.analyze(request, AbortSignal.any([signal, this.lifetime.signal])))
  }
  @Remote
  async polish(request: PolishRequest, signal: AbortSignal): Promise<PolishResult> {
    return this.guard(() => this.polisher.polish(request, AbortSignal.any([signal, this.lifetime.signal])))
  }
  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try { return await run() } catch (error) {
      if (!(error instanceof ProviderFailure)) throw error
      throw new RemoteError('better-voice/failed', error.message, { reason: error.code })
    }
  }
}
export function apply(ctx: Context, config: Config): void {
  if (!ctx.fiber.entry?.options.id) throw new Error('Better Voice requires a Harness Loader entry')
  new BetterVoice(ctx, config)
}
