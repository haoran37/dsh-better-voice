import { useEffect, useState } from 'react'
import type { Shortcuts, ShortcutBinding } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { VoiceClient } from './session.js'
import { DEFAULTS } from '../shared.js'
import { isModifierShortcut, isPhysicalModifier, modifierName, shortcutFromEvent, shortcutKeyLabel, shortcutLabel, validShortcut } from './shortcut.js'
export function ShortcutPicker({ client, tools, value, change, active = true }: { client: VoiceClient; tools?: Shortcuts; value: string; change(value: string): void; active?: boolean }) {
  const [capturing, setCapturing] = useState(false), [candidate, setCandidate] = useState(''), [message, setMessage] = useState('')
  useEffect(() => { if (!active) setCapturing(false) }, [active])
  useEffect(() => {
    if (!capturing) return
    client.bindingCapture = true; let live = true, valid = false, next = ''
    const pressed = new Set<string>()
    void tools?.recording(true).catch(() => { if (live) { setMessage('宿主暂时无法接管按键，请稍后重试'); setCapturing(false) } })
    const down = (event: KeyboardEvent) => {
      if (event.isComposing || event.repeat) return
      event.preventDefault(); event.stopImmediatePropagation()
      if (event.key === 'Escape') { setCapturing(false); return }
      pressed.add(event.code)
      const modifiers: ShortcutBinding['modifiers'][number][] = []
      if (event.ctrlKey) modifiers.push('control'); if (event.altKey) modifiers.push('alt'); if (event.shiftKey) modifiers.push('shift'); if (event.metaKey) modifiers.push('meta')
      const nonModifiers = [...pressed].filter(code => !isPhysicalModifier(code))
      const code = nonModifiers[0] ?? event.code
      next = shortcutFromEvent(modifierName(event.code) && nonModifiers.length ? { key: '', code, ctrlKey: event.ctrlKey, altKey: event.altKey, shiftKey: event.shiftKey, metaKey: event.metaKey } : event, pressed); setCandidate(next); valid = false
      if (!validShortcut(next)) { setMessage('请松开按键，重新录入修饰键或组合键'); return }
      if (nonModifiers.length > 1) { setMessage('请一次录入一个组合'); return }
      // Modifier-only gestures have no ordinary Host binding code; they fire only after an unused release.
      if (isModifierShortcut(next)) { valid = true; setMessage(''); return }
      if (!tools) { setMessage('宿主快捷键服务暂不可用，请使用默认左 Alt'); return }
      try {
        const description = tools.describeBinding({ code, modifiers })
        if (description.issue) { setMessage('该组合键由系统或浏览器保留，请换一个组合'); return }
        if (description.conflicts.length) {
          const names = description.conflicts.map(id => tools.catalog.getSnapshot().find((row: { id: string; label: string }) => row.id === id)?.label ?? tools.fixedCatalog.getSnapshot().find((row: { id: string; label: string }) => row.id === id)?.label ?? String(id))
          setMessage(`已被“${names.join('、')}”占用，请换一个组合`); return
        }
        valid = true; setMessage('')
      } catch { setMessage('暂不支持这个按键，请换一个组合') }
    }
    const up = (event: KeyboardEvent) => {
      event.preventDefault(); event.stopImmediatePropagation(); pressed.delete(event.code)
      if (!pressed.size && valid) { change(next); setCapturing(false); setMessage('') }
    }
    const blur = () => { setCapturing(false); setMessage('已取消录入') }
    document.addEventListener('keydown', down, true); document.addEventListener('keyup', up, true); window.addEventListener('blur', blur)
    return () => { live = false; client.bindingCapture = false; void tools?.recording(false).catch(() => {}); document.removeEventListener('keydown', down, true); document.removeEventListener('keyup', up, true); window.removeEventListener('blur', blur) }
  }, [capturing, client, tools, change])
  return <div className="vf-key-picker"><div><button type="button" className={`vf-key-capture ${capturing ? 'vf-capturing' : ''}`} aria-label="录入听写快捷键" title={shortcutLabel(capturing ? candidate : value, tools?.platform)} onClick={() => { setCandidate(''); setMessage(''); setCapturing(v => !v) }}>{capturing && !candidate ? '按下快捷键…' : (capturing ? candidate : value).split('+').map((key, i) => <kbd key={i}>{shortcutKeyLabel(key, tools?.platform)}</kbd>)}</button><button type="button" className="vf-text-button" onClick={() => { setCapturing(false); change(DEFAULTS.shortcut); setMessage('') }}>恢复左 Alt</button></div>{message && <small role="status">{message}</small>}</div>
}
