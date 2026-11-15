import { useCallback, useEffect, useRef, useState } from 'react'
import type { Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import { DEFAULT_SYSTEM_PROMPT, processingOptions, configurationKey, fallbackPlan, type Preferences, type PreferencePatch, type Status, type ModelChoice, type ModelCapabilities } from '../shared.js'
import { promptPreview, promptInputBudget, type PreviewPart } from '../prompt.js'
import { scenePrompt } from '../prompt-library.js'
import { useCell } from './Recorder.js'
import type { VoiceClient } from './session.js'
import { ShortcutPicker } from './ShortcutPicker.js'
import { Dialog, InfoTip, Switch } from './ui.js'

const fields = ['provider', 'model', 'reasoningEffort', 'shortcut', 'enhancements', 'systemPrompt', 'historyDays', 'saveAudio', 'typingSpeed'] as const
const effortChoices = [{ id: 'off', label: '关闭' }, { id: 'low', label: '轻量 · LOW' }, { id: 'high', label: '标准 · HIGH' }, { id: 'max', label: '深入 · MAX' }] as const
function patchFor(base: Preferences, draft: Preferences): PreferencePatch { const patch: Record<string, unknown> = {}; for (const field of fields) if (JSON.stringify(base[field]) !== JSON.stringify(draft[field])) patch[field] = draft[field]; return patch }
export function PreferencesPage({ client, shortcuts, active = true }: { client: VoiceClient; shortcuts?: Shortcuts; active?: boolean }) {
  const current = useCell(client.preferences), base = useRef<Status>(current)
  const [draft, setDraft] = useState<Preferences>(structuredClone(current)), draftRef = useRef(draft); draftRef.current = draft
  const [models, setModels] = useState<ModelChoice[]>([]), [caps, setCaps] = useState<ModelCapabilities | null>(null), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const [catalogLoading, setCatalogLoading] = useState(true), [reloadEpoch, setReloadEpoch] = useState(0)
  const [sample, setSample] = useState(''), [result, setResult] = useState(''), [running, setRunning] = useState(false), [confirm, setConfirm] = useState<'history' | 'audio' | 'statistics' | 'all' | null>(null)
  const [preview, setPreview] = useState<{ key: string; parts: PreviewPart[] }>()
  const trial = useRef<AbortController>()
  useEffect(() => {
    const previous = base.current
    const changed = fields.some(key => JSON.stringify(previous[key]) !== JSON.stringify(current[key]))
    const dirty = Object.keys(patchFor(previous, draftRef.current)).length > 0
    if (!dirty) { base.current = current; setDraft(structuredClone(current)) }
    else if (!changed) { base.current = current; setDraft(value => ({ ...value, dictionary: current.dictionary })) }
  }, [current])
  useEffect(() => { let alive = true; setCatalogLoading(true); void client.api.models().then(value => { if (alive) setModels(value) }).catch(() => { if (alive) setMessage('模型目录暂不可用，可稍后重新载入') }).finally(() => { if (alive) setCatalogLoading(false) }); return () => { alive = false } }, [client, reloadEpoch])
  useEffect(() => () => trial.current?.abort(), [])
  useEffect(() => {
    const abort = new AbortController(); setCaps(null)
    if (draft.provider && draft.model) void client.api.capabilities(draft.provider, draft.model, abort.signal).then(value => { if (!abort.signal.aborted) { setCaps(value); setDraft(prefs => value.efforts.some(e => e.id === prefs.reasoningEffort) ? prefs : { ...prefs, reasoningEffort: value.defaultEffort }) } }).catch(() => {})
    return () => abort.abort()
  }, [client, draft.provider, draft.model, reloadEpoch])
  const setShortcut = useCallback((value: string) => { setDraft(prefs => ({ ...prefs, shortcut: value })); setMessage('') }, [])
  const set = <K extends keyof Preferences>(key: K, value: Preferences[K]) => { setDraft(old => ({ ...old, [key]: value })); setMessage('') }
  const save = async () => {
    if (!draft.systemPrompt.trim() || draft.systemPrompt.length > 16000 || !Number.isFinite(draft.typingSpeed) || draft.typingSpeed < 1 || draft.typingSpeed > 1000) { setMessage('请检查提示词和键入速度，提示词最多 16000 字符。'); return }
    setBusy(true); setMessage('')
    try { await client.configure(patchFor(base.current, draft), base.current.revision); base.current = client.preferences.getSnapshot(); setDraft(structuredClone(base.current)); setMessage('偏好已保存') }
    catch { setMessage('保存未完成，配置可能已在其它页面更新。当前编辑仍保留；重新载入后可再次保存。') }
    finally { setBusy(false) }
  }
  const reload = async () => {
    try { const value = await client.refresh(); base.current = value; setDraft(structuredClone(value)); setReloadEpoch(value => value + 1); setMessage('已重新载入') } catch { setMessage('暂时无法载入，请稍后重试') }
  }
  const test = async () => {
    if (!sample.trim()) { setMessage('先输入一段样例口述'); return }
    trial.current?.abort(); const abort = new AbortController(); trial.current = abort; setRunning(true); setResult(''); setPreview(undefined)
    try {
      const options = processingOptions(draft), context = { before: '', after: '' }, key = sample + configurationKey(options)
      let plan = fallbackPlan()
      try { plan = await client.api.analyze?.(sample, context, abort.signal, options) ?? plan } catch { abort.signal.throwIfAborted() }
      abort.signal.throwIfAborted()
      const { splitTranscript } = await import('./flow.js'), parts = splitTranscript(sample, caps ? promptInputBudget(options, caps) : 6000), texts: string[] = [], used: PreviewPart[] = []
      for (const source of parts) {
        const value = await client.api.polish(source, context, abort.signal, options, plan)
        abort.signal.throwIfAborted(); texts.push(typeof value === 'string' ? value : value.text)
        used.push({ source, plan: typeof value === 'string' ? plan : value.plan ?? plan, ...(typeof value === 'string' ? {} : { examplesUsed: value.examplesUsed }) })
        setPreview({ key, parts: [...used] })
      }
      setResult(texts.join('\n'))
    } catch (error) { if (!abort.signal.aborted) setResult(error instanceof Error ? error.message : '试运行未完成，请检查模型连接') }
    finally { if (trial.current === abort) setRunning(false) }
  }
  const selected = JSON.stringify([draft.provider, draft.model]), available = models.some(m => JSON.stringify([m.provider, m.id]) === selected)
  const supportsEffort = (id: string) => id === 'off' ? !caps?.efforts.length || caps.efforts.some(e => e.id === 'off' || e.id === 'none') : Boolean(caps?.efforts.some(e => e.id === id))
  const hasStandardEfforts = !caps?.efforts.length || effortChoices.some(e => supportsEffort(e.id))
  const dirty = Object.keys(patchFor(base.current, draft)).length > 0
  const currentPreview = preview?.key === sample + configurationKey(processingOptions(draft)) ? preview.parts : undefined
  return <section data-vf-preferences>
    <div className="vf-page-heading"><h2>偏好</h2><span className={`vf-connection ${current.configured ? 'vf-connected' : ''}`}><i/>{current.configured ? 'ASR 已配置' : 'ASR 未配置'}</span></div>
    <div className="vf-preference-block"><h3>输入</h3><div className="vf-pref-row"><strong>听写快捷键</strong><ShortcutPicker client={client} tools={shortcuts} value={draft.shortcut} change={setShortcut} active={active}/></div></div>
    <div className="vf-preference-block"><h3>AI 优化</h3>
      <label className="vf-pref-row"><strong>优化模型</strong><select aria-label="优化模型" value={selected} onChange={event => { const [provider, model] = JSON.parse(event.target.value) as [string, string]; setDraft(value => ({ ...value, provider, model, reasoningEffort: 'low' })) }}>
        {!available && <option value={selected}>{catalogLoading ? '正在载入模型…' : '当前模型不可用 · 请重新选择'}</option>}
        {[...new Set(models.map(m => m.provider))].map(provider => <optgroup label={models.find(m => m.provider === provider)?.providerName ?? provider} key={provider}>{models.filter(m => m.provider === provider).map(model => <option key={model.id} value={JSON.stringify([provider, model.id])}>{model.name}</option>)}</optgroup>)}
      </select></label>
      {!available && !catalogLoading && <p className="vf-notice">优化模型当前不可用，请选择宿主已配置的模型。听写仍可使用识别原文。<button type="button" className="vf-text-button" onClick={() => setReloadEpoch(value => value + 1)}>刷新模型目录</button></p>}
      <label className="vf-pref-row"><strong>推理强度</strong>{hasStandardEfforts ? <select aria-label="推理强度" disabled={!caps?.efforts.length} value={!caps?.efforts.length || draft.reasoningEffort === 'none' ? 'off' : draft.reasoningEffort} onChange={event => set('reasoningEffort', event.target.value === 'off' && !caps?.efforts.some(e => e.id === 'off') ? 'none' : event.target.value)}>{effortChoices.map(e => <option key={e.id} value={e.id} disabled={!supportsEffort(e.id)}>{e.label}</option>)}</select> : <span className="vf-static-value">{caps?.efforts.find(e => e.id === draft.reasoningEffort)?.name}</span>}</label>
      {([
        ['math', '数学公式增强', '将明确口述的数学关系转换为 LaTeX，保留变量和条件，不推导或解题。'],
        ['context', '上下文增强', '参考开始听写时原会话最近最多 8 条用户与助手文字，总计不超过 6000 字符。不读取附件正文、工具输出或推理过程。'],
        ['terms', '专有名词纠正', '结合个人词典和当前内容，高置信度纠正英文拼写、大小写及专有名词；不确定时保留原词。'],
        ['style', '个性化适应', '参考本次口述和光标附近的草稿，调整语气、详略和段落，不建立跨会话画像。'],
      ] as const).map(([key, label, explanation]) => <div className="vf-pref-row" key={key}><strong className="vf-enhancement-title">{label}<InfoTip label={label} active={active}>{explanation}</InfoTip></strong><Switch value={draft.enhancements[key]} label={label} change={value => set('enhancements', { ...draft.enhancements, [key]: value })}/></div>)}
    </div>
    <details className="vf-advanced"><summary>优化提示词与试运行</summary>
      <textarea aria-label="优化系统提示词" className="vf-prompt-editor" rows={11} value={draft.systemPrompt} onChange={event => set('systemPrompt', event.target.value)} spellCheck={false}/>
      <button type="button" className="vf-text-button" onClick={() => set('systemPrompt', DEFAULT_SYSTEM_PROMPT)}>恢复默认提示词</button>
      <details className="vf-prompt-preview"><summary>预览最终提示词</summary><pre>{promptPreview(processingOptions(draft), sample, currentPreview)}</pre></details>
      <label className="vf-field">样例口述<textarea aria-label="样例口述" rows={4} value={sample} onChange={event => setSample(event.target.value)}/></label>
      <div className="vf-trial-actions"><button type="button" className="vf-secondary" disabled={running} onClick={() => void test()}>{running ? '优化中…' : '试运行'}</button>{running && <button type="button" className="vf-text-button" onClick={() => { trial.current?.abort(); setRunning(false) }}>取消</button>}{currentPreview?.length && !running ? <span className="vf-small-note" data-vf-scene={currentPreview[0].plan.scene} data-vf-analysis={currentPreview[0].plan.source} data-vf-examples={currentPreview[0].examplesUsed}>{scenePrompt(currentPreview[0].plan.scene).name}</span> : null}</div>
      {result && <pre className="vf-trial-result" role="status">{result}</pre>}
    </details>
    <div className="vf-preference-block"><h3>本地数据</h3>
      <label className="vf-pref-row"><strong>文字历史保留</strong><select aria-label="历史保留期限" value={draft.historyDays} onChange={event => set('historyDays', Number(event.target.value))}>{[[0, '关闭新增记录'], [7, '7 天'], [30, '30 天'], [90, '90 天'], [-1, '永久']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <div className="vf-pref-row"><strong>保存新听写录音</strong><Switch label="保存新听写录音" value={draft.saveAudio} disabled={draft.historyDays === 0} change={value => set('saveAudio', value)}/></div>
      <label className="vf-pref-row"><strong>键入速度 <span className="vf-unit">字词 / 分钟</span></strong><input aria-label="键入速度基线" className="vf-number" type="number" min={1} max={1000} value={draft.typingSpeed} onChange={event => set('typingSpeed', Number(event.target.value))}/></label>
    </div>
    <div className="vf-preference-save"><span role="status">{message || (dirty ? '有未保存的更改' : '')}</span><button type="button" className="vf-text-button" onClick={() => void reload()}>重新载入</button><button type="button" className="vf-primary" disabled={busy || !dirty} onClick={() => void save()}>{busy ? '保存中…' : '保存偏好'}</button></div>
    <div className="vf-data-actions">{([['history', '清空历史'], ['audio', '清空已存录音'], ['statistics', '清空统计'], ['all', '清除全部本地数据']] as const).map(([kind, label]) => <button type="button" key={kind} className={kind === 'all' ? 'vf-danger' : ''} onClick={() => setConfirm(kind)}>{label}</button>)}</div>
    {confirm && <Dialog title={confirm === 'all' ? '清除全部本地数据？' : confirm === 'statistics' ? '清空累计统计？' : confirm === 'audio' ? '清空已保存录音？' : '清空文字历史？'} close={() => setConfirm(null)}><p className="vf-small-note">{confirm === 'all' ? '将删除此设备的文字历史、录音、待处理内容和累计统计。' : confirm === 'history' ? '删除文字历史及关联的成功录音，保留累计统计和待处理内容。' : confirm === 'audio' ? '删除已归档的成功录音，保留文字历史和待处理内容。' : '累计统计从现在重新开始，保留文字历史和录音。'}</p><div className="vf-dialog-actions"><span/><button type="button" className="vf-secondary" onClick={() => setConfirm(null)}>取消</button><button type="button" className="vf-danger-button" onClick={() => { const kind = confirm; setConfirm(null); void client.clear(kind).then(() => setMessage('已清除')).catch(() => setMessage('清理未完成，请重试')) }}>确认清除</button></div></Dialog>}
  </section>
}
