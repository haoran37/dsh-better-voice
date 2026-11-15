const modifiers = [
  { name: 'Ctrl', codes: ['ControlLeft', 'ControlRight'] },
  { name: 'Alt', codes: ['AltLeft', 'AltRight'] },
  { name: 'Shift', codes: ['ShiftLeft', 'ShiftRight'] },
  { name: 'Meta', codes: ['MetaLeft', 'MetaRight'] },
]
const physicalKey = /^(?:Space|[A-Za-z0-9]|F(?:[1-9]|1[0-9]|2[0-4])|Slash|Comma|Period|Backslash|Backquote|Minus|Equal|BracketLeft|BracketRight|Semicolon|Quote|Arrow(?:Left|Right|Up|Down)|Enter|Tab|Backspace|Delete)$/
type KeyEvent = Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey' | 'key' | 'code'> & Partial<Pick<KeyboardEvent, 'getModifierState'>>
export function modifierName(key: string): string | undefined {
  if (key === 'Control') return 'Ctrl'
  if (key === 'AltGraph') return 'Alt'
  return modifiers.find(modifier => modifier.name === key || modifier.codes.includes(key))?.name
}
export function isPhysicalModifier(code: string): boolean { return modifiers.some(modifier => modifier.codes.includes(code)) }
function validModifiers(parts: string[]): boolean {
  return parts.length > 0 && new Set(parts).size === parts.length && parts.every(part => Boolean(modifierName(part)) && part !== 'Control' && part !== 'AltGraph')
    && modifiers.every(modifier => !parts.includes(modifier.name) || !modifier.codes.some(code => parts.includes(code)))
}
export function isModifierShortcut(value: string): boolean { return validModifiers(value.split('+')) }
export function validShortcut(value: string): boolean {
  if (isModifierShortcut(value)) return true
  const parts = value.split('+'), key = parts.pop() ?? ''
  return validModifiers(parts) && physicalKey.test(key)
}
export function eventModifiers(event: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string[] {
  return [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Meta'].filter(Boolean) as string[]
}
function activeModifiers(event: KeyEvent, held: ReadonlySet<string>): string[] {
  // Some layouts expose bare right Alt as AltGraph with an implicit Ctrl flag.
  // Keep actual Ctrl key events distinct; typing a character still cancels a modifier-only gesture.
  const implicitCtrl = event.getModifierState?.('AltGraph') && (held.has('AltRight') || event.code === 'AltRight') && !held.has('ControlLeft') && !held.has('ControlRight')
  return eventModifiers(event).filter(name => name !== 'Ctrl' || !implicitCtrl)
}
export function shortcutFromEvent(event: KeyEvent, pressed: Iterable<string> = [event.code]): string {
  const held = new Set(pressed), codes = modifiers.flatMap(modifier => modifier.codes.filter(code => held.has(code)))
  if (activeModifiers(event, held).some(name => !codes.some(code => modifierName(code) === name))) return ''
  return [...codes, ...(modifierName(event.code) ? [] : [event.code.replace(/^Key|^Digit/u, '')])].join('+')
}
export function shortcutKeyLabel(key: string, platform?: string): string {
  const name = modifierName(key)
  if (!name) return key
  const mac = platform ? platform === 'macos' : typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
  const label = name === 'Meta' ? mac ? '⌘' : 'Win' : name
  return isPhysicalModifier(key) ? (key.endsWith('Left') ? '左 ' : '右 ') + label : label
}
export function shortcutLabel(value: string, platform?: string): string { return value.split('+').map(key => shortcutKeyLabel(key, platform)).join(' + ') }
function hasUnexpectedModifiers(wanted: string[], held: ReadonlySet<string>, event: KeyEvent): boolean {
  return [...held].some(code => isPhysicalModifier(code) && !wanted.includes(code) && !wanted.includes(modifierName(code)!))
    || activeModifiers(event, held).some(name => !wanted.some(part => modifierName(part) === name))
}
function modifiersMatch(wanted: string[], held: ReadonlySet<string>, event: KeyEvent): boolean {
  return !hasUnexpectedModifiers(wanted, held, event) && wanted.every(part => isPhysicalModifier(part) ? held.has(part) : activeModifiers(event, held).includes(part))
}

/** Modifier-only gestures fire on release and yield to copy, selection, app switching and pointer gestures. */
export function listenShortcut(target: Document, shortcut: () => string, enabled: () => boolean, toggle: () => void): () => void {
  const held = new Set<string>()
  let armed = '', blocked = false
  const reset = () => { armed = ''; blocked = false; held.clear() }
  const down = (event: KeyboardEvent): void => {
    const value = shortcut()
    if (!enabled() || event.isComposing || !validShortcut(value) || event.getModifierState('AltGraph') && !value.split('+').includes('AltRight')) { reset(); return }
    if (event.repeat) return
    const modifier = modifierName(event.code) ?? modifierName(event.key)
    held.add(event.code || event.key)
    if (isModifierShortcut(value)) {
      const wanted = value.split('+')
      if (!modifier || hasUnexpectedModifiers(wanted, held, event)) { blocked = true; armed = ''; return }
      if (!blocked && modifiersMatch(wanted, held, event)) {
        armed = value
        if (modifier === 'Alt') event.preventDefault()
      }
      return
    }
    armed = ''; blocked = true
    const parts = value.split('+'), key = parts.pop() ?? ''
    const code = /^[a-z]$/i.test(key) ? 'Key' + key.toUpperCase() : /^\d$/.test(key) ? 'Digit' + key : key
    const matches = event.code ? event.code === code : event.key.toLowerCase() === key.toLowerCase()
    if (modifiersMatch(parts, held, event) && matches) { event.preventDefault(); event.stopPropagation(); toggle() }
  }
  const up = (event: KeyboardEvent): void => {
    held.delete(event.code || event.key)
    if (event.isComposing || event.getModifierState('AltGraph') && !shortcut().split('+').includes('AltRight') || !enabled()) { reset(); return }
    if (held.size || activeModifiers(event, held).length) return
    const fire = Boolean(armed && !blocked && armed === shortcut())
    reset()
    if (fire) { event.preventDefault(); event.stopPropagation(); toggle() }
  }
  target.addEventListener('keydown', down, true); target.addEventListener('keyup', up, true)
  target.addEventListener('pointerdown', reset, true); target.addEventListener('compositionstart', reset, true)
  target.defaultView?.addEventListener('blur', reset)
  return () => { target.removeEventListener('keydown', down, true); target.removeEventListener('keyup', up, true); target.removeEventListener('pointerdown', reset, true); target.removeEventListener('compositionstart', reset, true); target.defaultView?.removeEventListener('blur', reset) }
}
