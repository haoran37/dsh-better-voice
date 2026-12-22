import { BlockAssembler, createUserMessage, createAssistantMessage, ReasoningEffortId, type LlmRuntime, type RequestMessage } from '@deepseek-ai/dsh-llm'
import * as sessionSdk from '@deepseek-ai/dsh-session'
import { SessionId, deriveEventMessage, type SessionStore } from '@deepseek-ai/dsh-session'
import type { foldSurface as foldSessionSurface } from '@deepseek-ai/dsh-session-store'
import { configurationKey, processingOptions, fallbackPlan, type OptimizationPlan, type DraftContext, type ModelChoice, type ModelCapabilities, type PreparedProcessing, type Preferences, type PolishRequest, type PolishResult, type ProcessingOptions } from '../shared.js'
import { polishInput, systemPrompt, promptInputBudget, exampleInput, type ContextMessage } from '../prompt.js'
import { ROUTING_SYSTEM, ROUTING_EXAMPLES, examplesFor, parsePlan, validPlan, type VoiceExample } from '../prompt-library.js'
import { ProviderFailure, withoutRepeatedContext } from './deepseek.js'

declare module '@deepseek-ai/dsh-llm' { interface MessageSourceMap { 'better-voice': { kind: 'better-voice' } } }
declare module '@deepseek-ai/dsh-llm/types' { interface LlmRequestPurposeMap { 'better-voice-polish': true; 'better-voice-analyze': true } }

// Older Harness builds expose the same history projection on dsh-session.
const legacySessionSdk = sessionSdk as typeof sessionSdk & { foldSurface?: typeof foldSessionSurface }
const foldSurface = legacySessionSdk.foldSurface ?? (await import('@deepseek-ai/dsh-session-store')).foldSurface

export class Polisher {
  private catalog?: { at: number; value: ModelChoice[] }
  constructor(private llm: LlmRuntime, private sessions: Pick<SessionStore, 'get'>) {}
  invalidate(): void { this.catalog = undefined }
  async models(): Promise<ModelChoice[]> {
    if (this.catalog && Date.now() - this.catalog.at < 5000) return structuredClone(this.catalog.value)
    const groups = await Promise.all(this.llm.listProviders().map(async provider => {
      try { return (await this.llm.listModels(provider.id)).filter(m => !m.inputModalities || m.inputModalities.includes('text')).map(m => ({ provider: provider.id, providerName: provider.name, id: m.id, name: m.name })) }
      catch { return [] }
    }))
    const value = groups.flat(); this.catalog = { at: Date.now(), value }; return structuredClone(value)
  }
  async capabilities(provider: string, model: string, signal?: AbortSignal): Promise<ModelCapabilities> {
    if (!(await this.models()).some(m => m.provider === provider && m.id === model)) throw new ProviderFailure('invalid-input', '优化模型当前不可用，请在插件偏好中重新选择')
    let info: Awaited<ReturnType<LlmRuntime['resolveModelInfo']>>
    try { info = await this.llm.resolveModelInfo(provider, model, signal) }
    catch { signal?.throwIfAborted(); throw new ProviderFailure('provider', '无法读取该模型的能力，请检查宿主模型连接或重新选择') }
    const efforts = info.reasoning?.efforts.map(e => ({ id: String(e.id), name: e.name, ...(e.description ? { description: e.description } : {}) })) ?? []
    return { provider, model, efforts, defaultEffort: efforts.some(e => e.id === 'low') ? 'low' : String(info.reasoning?.defaultEffort ?? ''), contextWindow: info.context?.contextWindow ?? 32768, maxTokens: info.defaultMaxTokens ?? 16384 }
  }
  anchor(context: DraftContext): DraftContext {
    const output = { ...context, before: context.before.slice(-2000), after: context.after.slice(0, 1000) }
    if (output.sessionId && output.sessionSeq === undefined) {
      const session = this.sessions.get(SessionId(output.sessionId)); if (session) output.sessionSeq = Number(session.seq)
    }
    return output
  }
  history(context: DraftContext, options: ProcessingOptions): ContextMessage[] {
    if (!options.enhancements.context || !context.sessionId || context.sessionSeq === undefined) return []
    const session = this.sessions.get(SessionId(context.sessionId)); if (!session) return []
    try {
      const events = session.snapshotEvents().filter(e => e.seq < context.sessionSeq!)
      const fold = foldSurface(events), messages: ContextMessage[] = []
      for (const seq of fold.nodes) {
        const event = events[Number(seq)]; if (!event) continue
        const message = deriveEventMessage(event, fold.projectedMessages)
        if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue
        const text = message.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
        if (text.trim()) messages.push({ role: message.role, text })
      }
      let remaining = 6000
      return messages.slice(-8).reverse().map(m => { const text = remaining > 0 ? m.text.slice(-remaining) : ''; remaining -= text.length; return { ...m, text } }).filter(m => m.text).reverse()
    } catch { return [] }
  }
  private examples(examples: readonly VoiceExample[], options: ProcessingOptions, plan: OptimizationPlan, caps: ModelCapabilities): RequestMessage[] {
    return examples.flatMap(example => {
      const input = exampleInput(example, options, plan)
      return [
        createUserMessage({ content: [{ type: 'text', text: JSON.stringify(input) }], source: { kind: 'better-voice' } }),
        createAssistantMessage({ content: [{ type: 'text', text: example.output }], source: { provider: caps.provider, model: caps.model } }),
      ]
    })
  }
  private input(request: PolishRequest, caps: ModelCapabilities, plan: OptimizationPlan) {
    const system = systemPrompt(request.options, plan), history = this.history(request.context, request.options)
    const input = polishInput(request.text, request.context, request.options, history, plan), examples = examplesFor(request.options, plan)
    const outputTokens = Math.min(caps.maxTokens, 16384, Math.floor(caps.contextWindow / 2))
    const estimate = (value: string) => Math.ceil(new TextEncoder().encode(value).length / 2)
    const total = () => estimate(system + JSON.stringify(input)) + examples.reduce((sum, example) => sum + estimate(JSON.stringify(example)) + 100, 0) + outputTokens + 256
    while (input.history.length && total() > caps.contextWindow) input.history.shift()
    if (total() > caps.contextWindow) { input.context.before = input.context.before.slice(-500); input.context.after = input.context.after.slice(0, 250) }
    while (examples.length && total() > caps.contextWindow) examples.pop()
    if (total() > caps.contextWindow) throw new ProviderFailure('invalid-input', '内容超出该模型的上下文预算，请缩短提示词或选择更大上下文的模型')
    return { system, input, examples, outputTokens }
  }
  async prepare(context: DraftContext, prefs: Preferences, signal?: AbortSignal): Promise<PreparedProcessing> {
    const options = processingOptions(prefs), anchored = this.anchor(context)
    let maxInputChars = 6000
    try {
      const caps = await this.capabilities(options.provider, options.model, signal)
      maxInputChars = promptInputBudget(options, caps, anchored, this.history(anchored, options))
    } catch { signal?.throwIfAborted() /* ASR remains usable without a valid polish route. */ }
    return { context: anchored, options, maxInputChars, configKey: configurationKey(options) }
  }
  private validate(request: PolishRequest, analysis = false): void {
    if (request.text.length > (analysis ? 2000000 : 24000) || request.options.systemPrompt.length > 16000 || request.context.before.length > 2000 || request.context.after.length > 1000) throw new ProviderFailure('invalid-input', '文字、提示词或草稿上下文过长')
  }
  private async complete(caps: ModelCapabilities, system: string, messages: RequestMessage[], maxTokens: number, effort: string, purpose: 'better-voice-analyze' | 'better-voice-polish', signal: AbortSignal) {
    signal.throwIfAborted()
    const call = await this.llm.prepareCall({ provider: caps.provider, model: caps.model, maxTokens, ...(effort ? { reasoningEffort: ReasoningEffortId(effort) } : {}) }, signal)
    const assembler = new BlockAssembler(); let finished = false
    for await (const chunk of call.stream({ ...call.config, system, messages, purpose, signal })) {
      signal.throwIfAborted(); assembler.push(chunk); if (chunk.type === 'finish') finished = true
    }
    signal.throwIfAborted()
    const blocks = assembler.blocks(), text = blocks.filter(b => b.type === 'text').map(b => b.text).join('').trim()
    if (!finished || assembler.finish.kind !== 'stop' || !text || blocks.some(b => b.type === 'tool-call')) throw new ProviderFailure('provider', '优化未完整完成，已保留原文')
    return { text, effort: String(call.config.reasoningEffort ?? '') }
  }
  private async classify(request: PolishRequest, caps: ModelCapabilities, signal: AbortSignal): Promise<OptimizationPlan> {
    const timeout = AbortSignal.timeout(12000), combined = AbortSignal.any([signal, timeout])
    try {
      const effort = ['off', 'none', 'low', 'minimal'].find(id => caps.efforts.some(e => e.id === id)) ?? caps.defaultEffort
      const maxTokens = Math.min(caps.maxTokens, effort && !['off', 'none'].includes(effort) ? 2048 : 512, Math.floor(caps.contextWindow / 4))
      const excerpt = (text: string, size: number) => text.length <= size ? text : text.slice(0, Math.floor(size * .55)) + '\n[中段节选]\n' + text.slice(Math.max(0, Math.floor(text.length / 2) - Math.floor(size * .1)), Math.floor(text.length / 2) + Math.floor(size * .1)) + '\n[尾段节选]\n' + text.slice(-Math.floor(size * .25))
      const input = { ...polishInput(excerpt(request.text, 8000), request.context, request.options, this.history(request.context, request.options)), preferences: excerpt(request.options.systemPrompt, 1600), partial: request.text.length > 8000 }
      const examples = [...ROUTING_EXAMPLES]
      const cost = () => Math.ceil(new TextEncoder().encode(ROUTING_SYSTEM + JSON.stringify(input) + JSON.stringify(examples)).length / 2) + maxTokens + 768
      while (input.history.length && cost() > caps.contextWindow) input.history.shift()
      if (cost() > caps.contextWindow) { input.context.before = input.context.before.slice(-500); input.context.after = input.context.after.slice(0, 250) }
      while (examples.length && cost() > caps.contextWindow) examples.pop()
      while (input.transcript.length > 256 && cost() > caps.contextWindow) { input.transcript = excerpt(input.transcript, Math.max(256, Math.floor(input.transcript.length * .6))); input.partial = true }
      if (cost() > caps.contextWindow) return fallbackPlan()
      const messages: RequestMessage[] = examples.flatMap(example => [
        createUserMessage({ content: [{ type: 'text', text: JSON.stringify({ transcript: example.input }) }], source: { kind: 'better-voice' } }),
        createAssistantMessage({ content: [{ type: 'text', text: JSON.stringify({ scene: example.scene, targetLanguage: example.targetLanguage ?? '' }) }], source: { provider: caps.provider, model: caps.model } }),
      ])
      messages.push(createUserMessage({ content: [{ type: 'text', text: JSON.stringify(input) }], source: { kind: 'better-voice' } }))
      const result = await this.complete(caps, ROUTING_SYSTEM, messages, maxTokens, caps.efforts.length ? effort : '', 'better-voice-analyze', combined)
      return parsePlan(result.text) ?? fallbackPlan()
    } catch { signal.throwIfAborted(); return fallbackPlan() }
  }
  async analyze(request: PolishRequest, signal: AbortSignal): Promise<OptimizationPlan> {
    signal.throwIfAborted()
    this.validate(request, true)
    if (!request.text.trim()) return fallbackPlan()
    const caps = await this.capabilities(request.options.provider, request.options.model, signal)
    return this.classify(request, caps, signal)
  }
  async polish(request: PolishRequest, signal: AbortSignal): Promise<PolishResult> {
    signal.throwIfAborted()
    if (!request.text.trim()) return { text: '', provider: request.options.provider, model: request.options.model, reasoningEffort: '' }
    this.validate(request)
    const caps = await this.capabilities(request.options.provider, request.options.model, signal)
    const requested = request.options.reasoningEffort
    const effort = !caps.efforts.length && (!requested || requested === 'off' || requested === 'low') ? '' : requested === 'low' && !caps.efforts.some(e => e.id === 'low') ? caps.defaultEffort : requested
    if (effort && !caps.efforts.some(e => e.id === effort)) throw new ProviderFailure('invalid-input', '当前模型不支持该推理档位，请重新选择')
    const timeout = AbortSignal.timeout(120000), combined = AbortSignal.any([signal, timeout])
    try {
      const plan = validPlan(request.plan) ? structuredClone(request.plan) : await this.classify(request, caps, combined)
      const { system, input, examples, outputTokens } = this.input(request, caps, plan)
      const messages = this.examples(examples, request.options, plan, caps)
      messages.push(createUserMessage({ content: [{ type: 'text', text: JSON.stringify(input) }], source: { kind: 'better-voice' } }))
      const result = await this.complete(caps, system, messages, outputTokens, effort, 'better-voice-polish', combined)
      if (result.text.length > 24000) throw new ProviderFailure('provider', '优化结果过长，已保留原文')
      return { text: withoutRepeatedContext(result.text.replace(/\r\n?/g, '\n'), input.transcript, request.context), provider: caps.provider, model: caps.model, reasoningEffort: result.effort, plan, examplesUsed: examples.length }
    } catch (error) {
      signal.throwIfAborted()
      if (error instanceof ProviderFailure) throw error
      throw new ProviderFailure(timeout.aborted ? 'timeout' : 'provider', timeout.aborted ? '优化超时，已保留原文，可重试优化' : '优化请求未完成，请检查宿主模型连接后重试；原文已保留')
    }
  }
}
