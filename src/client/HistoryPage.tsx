import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { HistoryEntry } from '../shared.js'
import type { RecoveryEntry } from './recovery.js'
import { downloadRecording } from './recovery.js'
import type { VoiceClient } from './session.js'
import { useCell } from './Recorder.js'
import { localDay, shiftDay } from './metrics.js'
import { downloadBlob, Glyph } from './ui.js'
export function HistoryPage({ client, rows, recoveries, audioIds, day, setDay }: { client: VoiceClient; rows: HistoryEntry[]; recoveries: RecoveryEntry[]; audioIds: Set<string>; day: string; setDay(value: string): void }) {
  const [query, setQuery] = useState(''), [filter, setFilter] = useState<'all' | 'done' | 'pending'>('all'), [limit, setLimit] = useState(50), [message, setMessage] = useState(''), [expanded, setExpanded] = useState(new Set<string>())
  const recovering = useCell(client.recovering), latest = useCell(client.latest)
  useEffect(() => { setLimit(50) }, [query, filter, day])
  const items = useMemo(() => {
    const map = new Map(rows.map(row => [row.id, { row, recovery: undefined as RecoveryEntry | undefined }]))
    if (latest && !map.has(latest.id)) map.set(latest.id, { row: latest, recovery: undefined })
    for (const recovery of recoveries) {
      const old = map.get(recovery.id)?.row
      map.set(recovery.id, { row: { id: recovery.id, createdAt: recovery.createdAt, raw: recovery.raw, text: recovery.text || old?.text || '', durationMs: recovery.durationMs ?? old?.durationMs ?? recovery.segments.reduce((sum, s) => sum + s.durationMs, 0) }, recovery })
    }
    return [...map.values()].filter(({ row, recovery }) => (filter === 'all' || filter === 'pending' && recovery || filter === 'done' && !recovery) && (!day || localDay(row.createdAt) === day) && (row.raw + row.text + (recovery?.message ?? '')).toLowerCase().includes(query.toLowerCase())).sort((a, b) => b.row.createdAt - a.row.createdAt)
  }, [rows, recoveries, latest, filter, day, query])
  const action = async (run: () => Promise<void>, success = '') => { try { await run(); setMessage(success) } catch (error) { setMessage(error instanceof Error ? error.message : '操作未完成，内容仍然保留，可重试。') } }
  const copy = (text: string) => action(() => navigator.clipboard.writeText(text), '已复制')
  const groupTitle = (value: string) => value === localDay(Date.now()) ? '今天' : value === shiftDay(localDay(Date.now()), -1) ? '昨天' : new Date(value + 'T12:00:00').toLocaleDateString('zh-CN', { ...(value.slice(0, 4) !== String(new Date().getFullYear()) ? { year: 'numeric' as const } : {}), month: 'long', day: 'numeric' })
  let previous = ''
  return <section data-vf-history>
    <div className="vf-page-heading"><h2>历史</h2><span className="vf-section-glyph"><Glyph name="history"/></span></div>
    <div className="vf-history-tools"><div className="vf-segmented">{[['all', '全部'], ['done', '已完成'], ['pending', '待处理']].map(([value, label]) => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value as typeof filter)}>{label}</button>)}</div><label className="vf-search"><Glyph name="search"/><input aria-label="搜索历史" placeholder="搜索听写" value={query} onChange={event => setQuery(event.target.value)}/></label></div>
    {day && <button type="button" className="vf-date-filter" onClick={() => setDay('')}>{day} <span>×</span></button>}
    {message && <p className="vf-notice" role="status">{message}</p>}
    {!items.length && <div className="vf-empty"><Glyph name="history"/><p>{query || day ? '没有匹配的听写' : '还没有听写记录'}</p></div>}
    <div className="vf-history-list">{items.slice(0, limit).map(({ row, recovery }) => {
      const date = localDay(row.createdAt), header = previous !== date; previous = date
      const hasMissing = recovery?.segments.some(s => s.text === undefined), needsWork = recovery && (recovery.archivePending || hasMissing || !recovery.parts?.length || recovery.parts.some(p => p.text === undefined))
      const content = row.text || row.raw || recovery?.message || '录音已暂存，可以继续识别。'
      return <div key={row.id}>{header && <h3 className="vf-date-heading">{groupTitle(date)}</h3>}<article className="vf-history-row" data-entry-id={row.id}>
        <time>{new Date(row.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })}</time>
        <div className="vf-history-body">{recovery && <div className="vf-pending-label"><i/>{needsWork ? '待处理' : '待取用'}{recovery.volatile ? ' · 仅当前页面' : ''}</div>}<HistoryText text={content} expanded={expanded.has(row.id)} toggle={() => setExpanded(set => { const next = new Set(set); next.has(row.id) ? next.delete(row.id) : next.add(row.id); return next })}/>
          {row.raw && row.raw !== row.text && <details className="vf-original"><summary>原始转写</summary><p>{row.raw}</p><button className="vf-text-button" type="button" onClick={() => void copy(row.raw)}>复制原文</button></details>}
          {recovery && <small className="vf-small-note">{recovery.volatile ? recovery.segments.length ? '请先下载录音，刷新后将无法恢复。' : '请先复制文字，刷新后将无法恢复。' : recovery.segments.length ? `${recovery.segments.filter(s => s.text !== undefined).length}/${recovery.segments.length} 段已识别 · 录音已保存在此设备` : '原文与优化进度已保存在此设备'}</small>}
        </div>
        <div className="vf-row-actions">{needsWork && <button type="button" className="vf-retry-inline" disabled={Boolean(recovering)} onClick={() => void action(() => client.resume(recovery!))}>{recovering === row.id ? '处理中…' : hasMissing ? '继续识别' : recovery.archivePending ? '重试保存' : '重试优化'}</button>}
          {(row.text || row.raw) && <button type="button" className="vf-icon-button" aria-label="复制听写文字" title="复制" onClick={() => void copy(row.text || row.raw)}><Glyph name="copy"/></button>}
          <details className="vf-row-menu"><summary className="vf-icon-button" aria-label="更多听写操作" title="更多"><Glyph name="more"/></summary><div>
            {row.raw && !needsWork && <button type="button" disabled={Boolean(recovering)} onClick={() => void action(() => client.repolish(row), '已重新优化')}><Glyph name="spark"/>重新优化</button>}
            {(recovery?.segments.length || audioIds.has(row.id)) && <button type="button" onClick={() => void action(async () => { if (recovery?.segments.length) downloadRecording(recovery); else { const blob = await client.history.audio(row.id); if (blob) downloadBlob(blob, `听写-${row.id}.wav`) } })}><Glyph name="download"/>下载录音</button>}
            <button type="button" className="vf-danger" disabled={recovering === row.id} onClick={() => void action(() => client.remove(row.id))}><Glyph name="trash"/>删除记录</button>
          </div></details>
        </div>
      </article></div>
    })}</div>
    {items.length > limit && <button type="button" className="vf-load-more" onClick={() => setLimit(value => value + 50)}>加载更多</button>}
  </section>
}
function HistoryText({ text, expanded, toggle }: { text: string; expanded: boolean; toggle(): void }) {
  const ref = useRef<HTMLParagraphElement>(null), [clipped, setClipped] = useState(false)
  useLayoutEffect(() => {
    const node = ref.current; if (!node) return
    const measure = () => setClipped(node.scrollHeight > node.clientHeight + 1)
    measure(); const observer = new ResizeObserver(measure); observer.observe(node); return () => observer.disconnect()
  }, [text, expanded])
  return <><p ref={ref} className={expanded ? 'vf-history-text vf-expanded' : 'vf-history-text'}>{text}</p>{(expanded || clipped) && <button type="button" className="vf-text-button" onClick={toggle}>{expanded ? '收起' : '展开'}</button>}</>
}
