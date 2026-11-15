import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { Microphone } from './audio.js'
import { BetterVoiceMachine, initialFlow, type FlowState } from './flow.js'
import { downloadRecording } from './recovery.js'
import { Cell, type VoiceClient } from './session.js'
import { listenShortcut, shortcutLabel } from './shortcut.js'
import { Waveform } from './Waveform.js'
import { captureCard, contractCard, restoreCard, type CardMotion } from './card-motion.js'
import style from './voice.css'

export function useCell<T>(cell: Cell<T>): T { return useSyncExternalStore(cell.subscribe, cell.getSnapshot, cell.getSnapshot) }
export function Icon({ name }: { name: 'mic' | 'close' | 'stop' | 'arrow' | 'spinner' | 'error' | 'check' }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {name === 'mic' ? <><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3"/></>
      : name === 'close' ? <path d="m7 7 10 10M7 17 17 7"/>
      : name === 'stop' ? <rect x="7" y="7" width="10" height="10" rx="2.5" fill="currentColor" stroke="none"/>
      : name === 'arrow' ? <path d="M12 20V4m-6 6 6-6 6 6"/>
      : name === 'spinner' ? <><circle cx="12" cy="12" r="7" opacity=".2"/><path d="M12 5a7 7 0 0 1 7 7"/></>
      : name === 'check' ? <path d="m5 12 4 4L19 6"/>
      : <><circle cx="12" cy="12" r="8"/><path d="M12 8v5m0 3h.01"/></>}
  </svg>
}
function isBusy(state: FlowState): boolean { return ['requesting', 'recording', 'transcribing', 'polishing'].includes(state.phase) }
// Opening an audio device can block a renderer frame. Finish that work while
// the native composer stays still, then start the height animation once ready.
function hasVoiceSurface(state: FlowState): boolean { return ['recording', 'transcribing', 'polishing'].includes(state.phase) }
function hasModal(): boolean { return Array.from(document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')).some(node => node.getClientRects().length > 0) }
export interface Operation extends CardMotion {
  disposed: boolean
  machine: BetterVoiceMachine
  state: Cell<FlowState>
  cancel(discard?: boolean): void
  finish(send?: boolean): Promise<void>
}
export interface RecorderServices {
  client: VoiceClient
  overlay(sessionId: SessionId, operation: Operation): () => void
}
type Props = Pick<PropsRuntime<'conversation.input.activity'>, 'sessionId' | 'inputActions' | 'useInput' | 'locked'> & RecorderServices

/** Only the microphone occupies the normal composer. All other UI lives elsewhere. */
export function DictationButton({ sessionId, inputActions, useInput, locked, client, overlay }: Props) {
  const draft: string = useInput((value: InputState) => value.draft), draftRef = useRef(draft); draftRef.current = draft
  const button = useRef<HTMLButtonElement>(null), preferences = useCell(client.preferences)
  const operation = useMemo<Operation>(() => {
    const state = new Cell<FlowState>(initialFlow())
    const machine = new BetterVoiceMachine({
      captureInsertion: () => inputActions.captureInsertion(),
      insertText: (text, span) => inputActions.insertText(text, span),
      captureContext: span => ({ before: draftRef.current.slice(Math.max(0, span.start - 2000), span.start), after: draftRef.current.slice(span.end, span.end + 1000), sessionId }),
    }, client.api, () => new Microphone(), next => state.set(next), client.remember, client.recoveries)
    return {
      machine, state, disposed: false, card: null, restingHeight: 0, restingRadius: '20px',
      cancel: discard => { machine.cancel(discard) },
      finish: async (send = false) => {
        if (machine.state.phase !== 'recording') return
        const applied = await machine.finish()
        if (send && applied) inputActions.submit()
      },
    }
  }, [sessionId, inputActions, client])
  const state = useCell(operation.state), active = hasVoiceSurface(state), requesting = state.phase === 'requesting'
  useEffect(() => {
    operation.disposed = false
    void client.refresh().catch(() => {})
    return () => { operation.disposed = true; operation.cancel(); if (client.active === operation) client.active = undefined }
  }, [operation, client])
  useLayoutEffect(() => {
    if (!active) {
      if (requesting || state.phase === 'error' || state.issue) client.active = operation
      else if (client.active === operation) client.active = undefined
      return
    }
    const card = button.current?.closest<HTMLElement>('[data-composer-card]')
    if (!card) { operation.cancel(); return }
    captureCard(operation, card)
    client.active = operation
    const dispose = overlay(sessionId, operation)
    return () => { dispose(); restoreCard(operation) }
  }, [active, requesting, operation, sessionId, overlay, client, state.phase === 'error', state.issue])
  const start = async (): Promise<void> => {
    if (locked || isBusy(operation.machine.state)) return
    if (client.active !== operation) client.active?.cancel()
    try {
      const current = await client.refresh()
      if (operation.disposed) return
      if (!current.configured) { operation.machine.fail('请在设置中连接 DeepSeek'); return }
      if (operation.machine.retryable) await operation.machine.retry()
      else await operation.machine.start()
    } catch { operation.machine.fail('连接暂不可用，点击重试') }
  }
  useEffect(() => {
    const shortcutEnabled = (): boolean => {
      if (locked || client.bindingCapture || document.hidden || (client.active && client.active !== operation)) return false
      if (hasModal()) return false
      if (isBusy(operation.machine.state)) return true
      const content = button.current?.closest('[data-conversation-content]')
      const focusedContent = document.activeElement?.closest('[data-conversation-content]')
      return focusedContent ? content === focusedContent : Array.from(document.querySelectorAll('[data-vf-mic]')).find(node => node.getClientRects().length > 0) === button.current
    }
    const stopShortcut = listenShortcut(document, () => client.preferences.getSnapshot().shortcut, shortcutEnabled, () => {
      if (operation.machine.state.phase === 'recording') void operation.finish()
      else if (!isBusy(operation.machine.state)) void start()
    })
    const hidden = (): void => { if (document.hidden && isBusy(operation.machine.state)) operation.cancel() }
    const key = (event: KeyboardEvent): void => {
      if (!isBusy(operation.machine.state) || hasModal()) return
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); operation.machine.cancel(true) }
      else if (event.key === 'Enter' && !event.isComposing) {
        // Native file controls and focused voice buttons own their Enter action.
        if (event.target instanceof Element && event.target.closest('button,a,input,textarea,select,[role="button"]')) return
        event.preventDefault(); event.stopPropagation(); void operation.finish()
      }
    }
    document.addEventListener('visibilitychange', hidden); document.addEventListener('keydown', key, true)
    return () => { stopShortcut(); document.removeEventListener('visibilitychange', hidden); document.removeEventListener('keydown', key, true) }
  }, [operation, locked, client])
  const error = state.phase === 'error'
  const attention = !active && (error || Boolean(state.issue))
  return <><style>{style}</style><button ref={button} data-vf-mic type="button" className={`vf-mic ${error ? 'vf-mic-error' : requesting ? 'vf-spin' : ''}`} disabled={locked || requesting} aria-label={error ? '重试听写' : requesting ? '正在开启麦克风' : '开始听写'} title={error ? state.message : requesting ? '正在开启麦克风 · Esc 取消' : `听写 · ${shortcutLabel(preferences.shortcut)}`} onMouseDown={event => event.preventDefault()} onClick={() => void start()}><Icon name={error ? 'error' : requesting ? 'spinner' : 'mic'}/></button>
    {attention && <RecoveryNotice operation={operation} retry={start}/>}
  </>
}

/** Guidance is exceptional UI; normal dictation remains entirely icon-driven. */
function RecoveryNotice({ operation, retry }: { operation: Operation; retry: () => Promise<void> }) {
  const state = useCell(operation.state), [feedback, setFeedback] = useState('')
  const record = operation.machine.recording, hasAudio = Boolean(record?.segments.length)
  const copy = async (): Promise<void> => {
    try { await navigator.clipboard.writeText(state.text || state.raw); setFeedback('已复制') }
    catch { setFeedback('复制未完成，可在插件 → 更好的语音输入 → 历史中选中文字复制') }
  }
  return <div data-vf-recovery role="status" className="vf-recovery-notice" onMouseDown={event => event.stopPropagation()}>
    <div className="vf-recovery-top"><span>{feedback || state.message}</span><button type="button" aria-label="收起恢复提示" title="收起，保留内容" onClick={() => { if (!hasAudio || state.backup === 'device') operation.cancel(); else setFeedback('请先下载录音，再关闭当前页面') }}><Icon name="close"/></button></div>
    {hasAudio && <p>{state.backup === 'device' ? '录音已保存在此设备，刷新后可到插件 → 更好的语音输入 → 历史继续。' : '录音保留在当前页面；本地保存不可用，请先下载，刷新会丢失。'}{state.completed > 0 && ` 已识别 ${state.completed}/${state.total} 段。`}</p>}
    <div className="vf-recovery-actions">
      {(operation.machine.retryable || state.issue === 'microphone' || !hasAudio) && <button type="button" className="vf-retry" onClick={() => void retry()}>{state.issue === 'storage' ? '重试保存' : state.issue === 'polish' ? '重试优化' : hasAudio ? '重试未完成片段' : '重试'}</button>}
      {state.pending && state.text && <button type="button" onClick={() => operation.machine.insert()}>插入文字</button>}
      {(state.text || state.raw) && <button type="button" onClick={() => void copy()}>复制{state.text ? '文字' : '已识别文字'}</button>}
      {hasAudio && <button type="button" onClick={() => { try { downloadRecording(record!) } catch { setFeedback('下载未完成，请到设置中重试') } }}>下载录音</button>}
    </div>
  </div>
}

/** Bind the overlay to this exact input card, including when one Session has multiple views. */
export function DictationOverlay({ operation }: { operation: Operation }) {
  const anchor = useRef<HTMLSpanElement>(null), [matches, setMatches] = useState(false)
  useLayoutEffect(() => { setMatches(anchor.current?.closest('[data-composer-card]') === operation.card) }, [operation])
  return <><span ref={anchor} hidden/>{matches ? <DictationComposer operation={operation}/> : null}</>
}

/** Contents of the original input card only; never replaces the composer stack or dock. */
export function DictationComposer({ operation }: { operation: Operation }) {
  const state = useCell(operation.state), recording = state.phase === 'recording'
  const surface = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { contractCard(operation) }, [operation])
  useEffect(() => {
    const node = surface.current; if (!node) return
    let visible = false
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width ?? 0
      if (width > 0) visible = true
      else if (visible) operation.cancel()
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [operation])
  const processing = state.phase === 'transcribing' || state.phase === 'polishing'
  const message = recording ? '正在听写' : state.phase === 'requesting' ? '等待麦克风' : state.phase === 'polishing' ? '优化表达' : '识别语音'
  return <div ref={surface} data-vf-composer data-phase={state.phase} className="vf-composer" style={{ '--vf-energy': state.level } as CSSProperties} onMouseDown={event => event.preventDefault()}>
    <style>{style}</style>
    <button type="button" className="vf-control vf-cancel" aria-label="取消听写" title="取消 · Esc" onClick={() => operation.machine.cancel(true)}><Icon name="close"/></button>
    <Waveform state={state}/>
    <div className="vf-actions">
      <button type="button" className={`vf-control vf-stop ${processing ? 'vf-spin' : ''}`} aria-label={recording ? '结束听写' : message} title={recording ? '结束听写 · Alt' : undefined} disabled={!recording} onClick={() => void operation.finish()}><Icon name={processing || state.phase === 'requesting' ? 'spinner' : 'stop'}/></button>
      <button type="button" className="vf-control vf-send" aria-label="听写后发送" title="听写后发送" disabled={!recording} onClick={() => void operation.finish(true)}><Icon name="arrow"/></button>
    </div>
    <span className="vf-sr-only" role="status">{message}{state.total > 1 ? `，已识别 ${state.completed}/${state.total} 段` : ''}</span>
  </div>
}
