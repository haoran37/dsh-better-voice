import { useCallback, useEffect, useState } from 'react'
import type { Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { HistoryEntry } from '../shared.js'
import type { RecoveryEntry } from './recovery.js'
import type { Metric } from './metrics.js'
import type { VoiceClient } from './session.js'
import { useCell } from './Recorder.js'
import { Insights } from './Insights.js'
import { Dictionary } from './Dictionary.js'
import { HistoryPage } from './HistoryPage.js'
import { PreferencesPage } from './PreferencesPage.js'
import { Glyph } from './ui.js'
import style from './voice.css'
type Tab = 'insights' | 'history' | 'dictionary' | 'preferences'
const tabs = [{ id: 'insights', title: '洞察', icon: 'chart' }, { id: 'history', title: '历史', icon: 'history' }, { id: 'dictionary', title: '词典', icon: 'book' }, { id: 'preferences', title: '偏好', icon: 'settings' }] as const
export function VoiceCenter({ client, shortcuts }: { client: VoiceClient; shortcuts?: Shortcuts }) {
  const [tab, setTab] = useState<Tab>('insights'), [day, setDay] = useState('')
  const [rows, setRows] = useState<HistoryEntry[]>([]), [recoveries, setRecoveries] = useState<RecoveryEntry[]>([]), [metrics, setMetrics] = useState<Metric[]>([]), [audioIds, setAudioIds] = useState(new Set<string>()), [error, setError] = useState('')
  const prefs = useCell(client.preferences), historyRevision = useCell(client.historyRevision), recoveryRevision = useCell(client.recoveryRevision), storageError = useCell(client.historyError)
  useEffect(() => { client.active?.cancel(); void client.refresh().catch(() => setError('偏好暂未载入，请稍后在偏好页重新载入。')); return () => client.stopRecovery() }, [client])
  useEffect(() => {
    let alive = true
    void Promise.all([client.history.list(), client.recoveries.list(), client.history.metrics(), client.history.audioIds()]).then(([history, pending, activity, audio]) => {
      if (alive) { setRows(history); setRecoveries(pending); setMetrics(activity); setAudioIds(audio); setError('') }
    }).catch(() => {
      void client.recoveries.list().then(pending => { if (alive) setRecoveries(pending) })
      if (alive) setError('设备存储暂不可用，当前页面保留的内容仍可复制或下载。')
    })
    return () => { alive = false }
  }, [client, historyRevision, recoveryRevision, prefs.historyDays])
  const selectDate = useCallback((value: string) => { setDay(value); setTab('history') }, [])
  return <div data-vf-center className="vf-center"><style>{style}</style>
    <nav className="vf-center-tabs" role="tablist" aria-label="更好的语音输入管理">{tabs.map((item, index) => <button type="button" role="tab" key={item.id} id={`vf-tab-${item.id}`} aria-controls={`vf-panel-${item.id}`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} onClick={() => setTab(item.id)} onKeyDown={event => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); const next = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; setTab(next.id); document.getElementById(`vf-tab-${next.id}`)?.focus() } }}><Glyph name={item.icon}/>{item.title}</button>)}</nav>
    {(error || storageError) && <p className="vf-notice" role="status">{error || storageError}</p>}
    <div role="tabpanel" id="vf-panel-insights" aria-labelledby="vf-tab-insights" hidden={tab !== 'insights'}><Insights metrics={metrics} typingSpeed={prefs.typingSpeed} dateSelected={selectDate}/></div>
    <div role="tabpanel" id="vf-panel-history" aria-labelledby="vf-tab-history" hidden={tab !== 'history'}><HistoryPage client={client} rows={rows} recoveries={recoveries} audioIds={audioIds} day={day} setDay={setDay}/></div>
    <div role="tabpanel" id="vf-panel-dictionary" aria-labelledby="vf-tab-dictionary" hidden={tab !== 'dictionary'}><Dictionary client={client}/></div>
    <div role="tabpanel" id="vf-panel-preferences" aria-labelledby="vf-tab-preferences" hidden={tab !== 'preferences'}><PreferencesPage client={client} shortcuts={shortcuts} active={tab === 'preferences'}/></div>
  </div>
}
