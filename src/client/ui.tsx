import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
export function Glyph({ name }: { name: 'chart' | 'history' | 'book' | 'settings' | 'search' | 'plus' | 'copy' | 'more' | 'close' | 'arrow' | 'download' | 'spark' | 'trash' | 'info' }) {
  const paths: Record<string, ReactNode> = {
    info: <><circle cx="12" cy="12" r="8"/><path d="M12 11v6m0-10h.01"/></>, chart: <><path d="M4 19h16M7 15V9m5 6V5m5 10v-7"/></>, history: <><path d="M4 5v5h5M4.5 9a8 8 0 1 1 0 6M12 7v5l3 2"/></>,
    book: <><path d="M5 4h13v16H5a2 2 0 0 1 0-4h13M5 4a2 2 0 0 0-2 2v12M8 8h7"/></>, settings: <><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="10" cy="18" r="2"/></>,
    search: <><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></>, plus: <path d="M12 5v14M5 12h14"/>, copy: <><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3"/></>,
    more: <><circle cx="5" cy="12" r=".8"/><circle cx="12" cy="12" r=".8"/><circle cx="19" cy="12" r=".8"/></>, close: <path d="m6 6 12 12M6 18 18 6"/>, arrow: <path d="m9 5 7 7-7 7"/>, download: <path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>, spark: <path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z"/>, trash: <><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></>,
  }
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}
/** On-demand field help: hover/focus to preview, click to pin, Escape/outside click to dismiss. */
export function InfoTip({ label, children, active = true }: { label: string; children: ReactNode; active?: boolean }) {
  const id = useId(), button = useRef<HTMLButtonElement>(null), popup = useRef<HTMLDivElement>(null), pinned = useRef(false), timer = useRef<ReturnType<typeof setTimeout>>()
  const [open, setOpen] = useState(false)
  const cancel = () => clearTimeout(timer.current)
  const position = () => {
    const anchor = button.current, node = popup.current; if (!anchor || !node?.matches(':popover-open')) return
    const box = anchor.getBoundingClientRect(), rect = node.getBoundingClientRect()
    node.style.left = Math.min(Math.max(12, box.left + box.width / 2 - rect.width / 2), Math.max(12, innerWidth - rect.width - 12)) + 'px'
    node.style.top = Math.max(12, box.top - rect.height - 10 >= 12 ? box.top - rect.height - 10 : Math.min(box.bottom + 10, innerHeight - rect.height - 12)) + 'px'
  }
  const show = () => { cancel(); const node = popup.current; if (node && !node.matches(':popover-open')) node.showPopover(); position() }
  const hide = () => { cancel(); const node = popup.current; if (node?.matches(':popover-open')) node.hidePopover() }
  useEffect(() => { if (!active) { pinned.current = false; hide() } }, [active])
  useEffect(() => {
    const node = popup.current; if (!node) return
    const sync = () => { const visible = node.matches(':popover-open'); setOpen(visible); if (!visible) pinned.current = false }
    node.addEventListener('toggle', sync); window.addEventListener('resize', position); document.addEventListener('scroll', position, true)
    return () => { cancel(); node.removeEventListener('toggle', sync); window.removeEventListener('resize', position); document.removeEventListener('scroll', position, true) }
  }, [])
  return <span className="vf-info"><button ref={button} type="button" className="vf-info-button" aria-label={`${label}说明`} aria-expanded={open} aria-controls={id} aria-describedby={open ? id : undefined} onMouseEnter={() => { cancel(); timer.current = setTimeout(show, 250) }} onMouseLeave={() => { if (!pinned.current) { cancel(); timer.current = setTimeout(hide, 130) } }} onFocus={show} onBlur={() => { if (!pinned.current) hide() }} onClick={() => { if (pinned.current) { pinned.current = false; hide() } else { pinned.current = true; show() } }} onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); pinned.current = false; hide() } }}><Glyph name="info"/></button><div ref={popup} id={id} {...{ popover: 'auto' }} role="tooltip" className="vf-info-popover" onMouseEnter={cancel} onMouseLeave={() => { if (!pinned.current) hide() }}>{children}</div></span>
}
export function Dialog({ title, close, children }: { title: string; close(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const node = ref.current; node?.showModal(); return () => { node?.close() } }, [])
  return <dialog ref={ref} className="vf-dialog" aria-label={title} onCancel={event => { event.preventDefault(); close() }} onClick={event => { if (event.target === event.currentTarget) close() }}><div className="vf-dialog-title"><h3>{title}</h3><button className="vf-icon-button" type="button" aria-label="关闭" onClick={close}><Glyph name="close"/></button></div>{children}</dialog>
}
export function Switch({ value, change, label, disabled = false }: { value: boolean; change(value: boolean): void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" className="vf-switch" aria-label={label} aria-checked={value} disabled={disabled} onClick={() => change(!value)}><i/></button>
}
export function downloadBlob(blob: Blob, name: string): void { const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000) }
export function prettyTime(ms: number): string { const minutes = Math.floor(ms / 60000), hours = Math.floor(minutes / 60); return hours ? `${hours} 小时 ${minutes % 60} 分` : minutes ? `${minutes} 分 ${Math.floor(ms / 1000) % 60} 秒` : `${Math.floor(ms / 1000)} 秒` }
