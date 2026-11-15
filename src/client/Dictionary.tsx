import { useState } from 'react'
import { dictionaryConflict, type Term } from '../shared.js'
import type { VoiceClient } from './session.js'
import { useCell } from './Recorder.js'
import { Dialog, Glyph } from './ui.js'
export function Dictionary({ client }: { client: VoiceClient }) {
  const prefs = useCell(client.preferences), [query, setQuery] = useState(''), [editing, setEditing] = useState<Term | null>(null), [notice, setNotice] = useState('')
  const terms = prefs.dictionary.filter(term => (term.word + ' ' + term.aliases.join(' ')).toLocaleLowerCase().includes(query.toLocaleLowerCase()))
  return <section data-vf-dictionary>
    <div className="vf-page-heading"><div><h2>词典</h2><p>{prefs.dictionary.length} 个词条</p></div><button type="button" className="vf-primary" onClick={() => setEditing({ id: crypto.randomUUID(), word: '', aliases: [] })}><Glyph name="plus"/>新词</button></div>
    <label className="vf-search"><Glyph name="search"/><input aria-label="搜索词典" placeholder="搜索标准词或别名" value={query} onChange={event => setQuery(event.target.value)}/></label>
    <div className="vf-term-grid">{terms.map(term => <button type="button" className="vf-term-card" key={term.id} onClick={() => setEditing(structuredClone(term))}><Glyph name="spark"/><span><strong>{term.word}</strong>{term.aliases.length > 0 && <small>{term.aliases.join(' · ')}</small>}</span><Glyph name="arrow"/></button>)}</div>
    {!terms.length && <div className="vf-empty"><Glyph name="book"/><p>{query ? '没有匹配的词条' : '暂无词条'}</p></div>}
    {notice && <p role="status" className="vf-notice">{notice}</p>}
    {editing && <TermEditor key={editing.id} term={editing} terms={prefs.dictionary} close={() => setEditing(null)} save={async (term, remove) => {
      const dictionary = remove ? prefs.dictionary.filter(t => t.id !== editing.id) : [...prefs.dictionary.filter(t => t.id !== editing.id), term].sort((a, b) => a.word.localeCompare(b.word, 'zh-CN'))
      const error = dictionaryConflict(dictionary); if (error) throw new Error(error)
      await client.configure({ dictionary }, prefs.revision); setEditing(null); setNotice(remove ? '词条已删除' : '词条已保存')
    }}/>} 
  </section>
}
function TermEditor({ term, terms, close, save }: { term: Term; terms: Term[]; close(): void; save(term: Term, remove?: boolean): Promise<void> }) {
  const [word, setWord] = useState(term.word), [aliases, setAliases] = useState(term.aliases), [candidate, setCandidate] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const add = () => { const values = candidate.split(/[,，\n]/u).map(v => v.trim()).filter(Boolean); const next = [...new Set([...aliases, ...values])]; setAliases(next); setCandidate(''); return next }
  const submit = async (remove = false) => {
    const next = { ...term, word: word.trim(), aliases: candidate.trim() ? add() : aliases }
    if (!remove) {
      if (!next.word || next.word.length > 100 || next.aliases.length > 20 || next.aliases.some(a => a.length > 100) || terms.length >= 500 && !terms.some(t => t.id === term.id)) { setMessage('请填写标准词；每词最多 20 个别名，最多 500 个词条。'); return }
      const error = dictionaryConflict([...terms.filter(t => t.id !== term.id), next]); if (error) { setMessage(error); return }
    }
    setBusy(true)
    try { await save(next, remove) } catch (error) { setMessage(error instanceof Error ? error.message : '保存未完成，请重新载入后重试') } finally { setBusy(false) }
  }
  return <Dialog title={term.word ? '编辑词条' : '添加新词'} close={close}><form onSubmit={event => { event.preventDefault(); void submit() }}>
    <label className="vf-field">标准词<input autoFocus aria-label="标准词" value={word} maxLength={100} onChange={event => setWord(event.target.value)}/></label>
    <label className="vf-field">常见误识别<div className="vf-aliases">{aliases.map(alias => <span key={alias}>{alias}<button type="button" aria-label={`移除别名 ${alias}`} onClick={() => setAliases(values => values.filter(v => v !== alias))}>×</button></span>)}<input aria-label="添加别名" placeholder="添加别名" value={candidate} onChange={event => setCandidate(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add() } }}/></div></label>
    <p className="vf-notice" role="status">{message}</p><div className="vf-dialog-actions">{term.word && <button type="button" className="vf-danger" disabled={busy} onClick={() => void submit(true)}>删除词条</button>}<span/><button type="button" className="vf-secondary" onClick={close}>取消</button><button type="submit" className="vf-primary" disabled={busy}>{busy ? '保存中…' : '保存'}</button></div>
  </form></Dialog>
}
