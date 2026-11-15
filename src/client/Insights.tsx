import { useMemo, useState } from 'react'
import { localDay, shiftDay, summarize, type Metric } from './metrics.js'
import { Glyph, prettyTime } from './ui.js'
export function Insights({ metrics, typingSpeed, dateSelected }: { metrics: Metric[]; typingSpeed: number; dateSelected(day: string): void }) {
  const [page, setPage] = useState(0), today = localDay(Date.now())
  const stats = useMemo(() => summarize(metrics, typingSpeed, today), [metrics, typingSpeed, today])
  const weekday = new Date(today + 'T12:00:00').getDay(), monday = shiftDay(today, -((weekday + 6) % 7))
  const start = shiftDay(monday, -25 * 7 + page * 26 * 7)
  const days = Array.from({ length: 182 }, (_, i) => shiftDay(start, i)), maximum = Math.max(1, ...stats.days.values())
  const compact = (value: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
  return <section data-vf-insights>
    <div className="vf-page-heading"><h2>洞察</h2><span className="vf-section-glyph"><Glyph name="chart"/></span></div>
    <div className="vf-stat-grid">
      <article className="vf-stat-card"><strong>{compact(stats.units)}<small>字词</small></strong><span>口述字词数</span></article>
      <article className="vf-stat-card" title={`以每分钟 ${typingSpeed} 字词的键入速度减去录音时长估算，下限为零`}><strong className="vf-duration" aria-label={prettyTime(stats.savedMs)}><Duration value={stats.savedMs}/></strong><span>预计节省时间 <i>≈</i></span></article>
      <article className="vf-stat-card"><strong>{Math.round(stats.speed)}<small>字词 / 分钟</small></strong><span>平均口述速度</span></article>
      <article className="vf-stat-card"><strong className="vf-duration" aria-label={prettyTime(stats.durationMs)}><Duration value={stats.durationMs}/></strong><span>总口述时长</span></article>
    </div>
    <article className="vf-activity-card">
      <div className="vf-streaks">{[[stats.activeDays, '活跃天数'], [stats.current, '当前连续天数'], [stats.longest, '最长连续天数']].map(([value, label]) => <div key={label}><strong>{value}<small>天</small></strong><span>{label}</span></div>)}</div>
      <div className="vf-heatmap-scroll"><div className="vf-heatmap-inner"><div className="vf-weekdays">{['一', '', '三', '', '五', '', '日'].map((day, i) => <span key={i}>{day}</span>)}</div><div className="vf-heatmap" role="group" aria-label="听写活动热力图">{days.map(day => {
        const count = stats.days.get(day) ?? 0, future = day > today, level = count ? Math.min(4, Math.max(1, Math.ceil(count / maximum * 4))) : 0
        return <button type="button" key={day} data-day={day} data-level={level} data-future={future} disabled={future} aria-label={`${day}，${count} 字词`} title={`${day} · ${count} 字词`} onClick={() => dateSelected(day)}/>
      })}</div></div></div>
      <div className="vf-heatmap-foot"><div className="vf-heatmap-months">{Array.from({ length: 6 }, (_, i) => <span key={i}>{new Date(shiftDay(start, i * 30) + 'T12:00:00').toLocaleDateString('zh-CN', { month: 'short' })}</span>)}</div><div className="vf-map-controls"><button type="button" className="vf-icon-button" aria-label="查看更早的活动" onClick={() => setPage(p => p - 1)}>‹</button><button type="button" className="vf-icon-button" aria-label="查看更新的活动" disabled={page === 0} onClick={() => setPage(p => p + 1)}>›</button></div></div>
      <div className="vf-legend"><span>更少</span>{[0, 1, 2, 3, 4].map(level => <i key={level} data-level={level}/>)}<span>更多</span></div>
    </article>
  </section>
}
function Duration({ value }: { value: number }) {
  const seconds = Math.floor(value / 1000), minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60)
  const parts: [number, string][] = hours ? [[hours, '小时'], [minutes % 60, '分']] : minutes ? [[minutes, '分'], [seconds % 60, '秒']] : [[seconds, '秒']]
  return parts.map(([number, unit]) => <span className="vf-duration-part" key={unit}><span>{number}</span><small>{unit}</small></span>)
}
