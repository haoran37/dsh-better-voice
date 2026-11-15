import { describe, it, expect, vi } from 'vitest'
import { listenShortcut, modifierName, shortcutFromEvent, shortcutKeyLabel, shortcutLabel, validShortcut } from '../src/client/shortcut.js'
function keyboard(initial = 'Alt') {
  const doc = new EventTarget() as EventTarget & { defaultView: EventTarget }; doc.defaultView = new EventTarget()
  const held = new Map<string, string>(), toggle = vi.fn(); let enabled = true, binding = initial
  const dispose = listenShortcut(doc as unknown as Document, () => binding, () => enabled, toggle)
  const key = (type: string, value: string, patch: Record<string, unknown> = {}) => {
    const code = String(patch.code ?? ({ Control: 'ControlLeft', Alt: 'AltLeft', Shift: 'ShiftLeft', Meta: 'MetaLeft' }[value] ?? (/^[a-z]$/i.test(value) ? 'Key' + value.toUpperCase() : value)))
    if (type === 'keydown') held.set(code, value); else held.delete(code)
    const names = [...held.values()].map(modifierName)
    const event = Object.assign(new Event(type, { cancelable: true }), { key: value, code, ctrlKey: names.includes('Ctrl'), altKey: names.includes('Alt'), shiftKey: names.includes('Shift'), metaKey: names.includes('Meta'), repeat: false, isComposing: false, getModifierState: () => false, ...patch })
    doc.dispatchEvent(event); return event
  }
  return { doc, key, toggle, dispose, disable: () => { enabled = false }, binding: (value: string) => { binding = value } }
}
describe('modifier and physical-key dictation shortcuts', () => {
  it.each(['Alt', 'Ctrl', 'Shift', 'Meta'])('toggles once on an unused %s release', binding => {
    const h = keyboard(binding), key = binding === 'Ctrl' ? 'Control' : binding
    h.key('keydown', key); expect(h.toggle).not.toHaveBeenCalled()
    h.key('keyup', key); h.key('keydown', key); h.key('keyup', key)
    expect(h.toggle).toHaveBeenCalledTimes(2); h.dispose()
  })
  it('does not dictate for Alt+Tab or access keys, and recovers for the next bare Alt', () => {
    const h = keyboard()
    for (const key of ['Tab', 'f', 'ArrowLeft', 'F4']) { h.key('keydown', 'Alt'); h.key('keydown', key); h.key('keyup', key); h.key('keyup', 'Alt') }
    expect(h.toggle).not.toHaveBeenCalled(); h.key('keydown', 'Alt'); h.key('keyup', 'Alt'); expect(h.toggle).toHaveBeenCalledOnce(); h.dispose()
  })
  it.each(['c', 'v', 'z', 'a'])('leaves Ctrl+%s to the editor and does not start recording', key => {
    const h = keyboard('Ctrl'); h.key('keydown', 'Control')
    expect(h.key('keydown', key).defaultPrevented).toBe(false); h.key('keyup', key); h.key('keyup', 'Control')
    expect(h.toggle).not.toHaveBeenCalled(); h.dispose()
  })
  it('supports modifier-only chords and waits for all keys to be released', () => {
    const h = keyboard('Ctrl+Shift')
    h.key('keydown', 'Shift'); h.key('keydown', 'Control'); h.key('keyup', 'Shift')
    expect(h.toggle).not.toHaveBeenCalled(); h.key('keyup', 'Control'); expect(h.toggle).toHaveBeenCalledOnce(); h.dispose()
  })
  it('does not rearm after an extra modifier or character was used', () => {
    const h = keyboard('Ctrl'); h.key('keydown', 'Control'); h.key('keydown', 'Shift'); h.key('keyup', 'Shift'); h.key('keyup', 'Control')
    h.key('keydown', 'Control'); h.key('keydown', 'k'); h.key('keyup', 'k'); h.key('keyup', 'Control')
    expect(h.toggle).not.toHaveBeenCalled(); h.dispose()
  })
  it('does not trigger on AltGr, composition, repeats or lost focus', () => {
    const h = keyboard()
    for (const patch of [{ ctrlKey: true }, { getModifierState: () => true }, { isComposing: true }]) { h.key('keydown', 'Alt', patch); h.key('keyup', 'Alt', patch) }
    h.key('keydown', 'Alt'); h.key('keydown', 'Alt', { repeat: true }); h.doc.defaultView.dispatchEvent(new Event('blur')); h.key('keyup', 'Alt')
    h.key('keydown', 'Alt'); h.doc.dispatchEvent(new Event('compositionstart')); h.key('keyup', 'Alt')
    expect(h.toggle).not.toHaveBeenCalled(); h.dispose()
  })
  it('leaves inactive inputs alone and removes listeners', () => {
    const h = keyboard('Ctrl'); h.disable()
    expect(h.key('keydown', 'Control').defaultPrevented).toBe(false); h.key('keyup', 'Control'); h.dispose()
    h.key('keydown', 'Control'); h.key('keyup', 'Control'); expect(h.toggle).not.toHaveBeenCalled()
  })
  it.each(['Alt', 'Ctrl'])('does not interpret %s-click as dictation', binding => {
    const h = keyboard(binding), key = binding === 'Ctrl' ? 'Control' : binding
    h.key('keydown', key); h.doc.dispatchEvent(new Event('pointerdown')); h.key('keyup', key)
    expect(h.toggle).not.toHaveBeenCalled(); h.dispose()
  })
  it('does not fire if the saved binding changes during the gesture', () => {
    const h = keyboard('Ctrl'); h.key('keydown', 'Control'); h.binding('Shift'); h.key('keyup', 'Control')
    expect(h.toggle).not.toHaveBeenCalled(); h.dispose()
  })
  it('matches combinations by physical code and ignores repeats', () => {
    const h = keyboard('Ctrl+Shift+K'); h.key('keydown', 'Control'); h.key('keydown', 'Shift')
    h.key('keydown', 'л', { code: 'KeyK' }); h.key('keydown', 'л', { code: 'KeyK', repeat: true })
    expect(h.toggle).toHaveBeenCalledOnce(); h.dispose()
  })
  it('accepts modifier-only bindings and rejects plain text or duplicate modifiers', () => {
    for (const value of ['Ctrl', 'Alt', 'Shift', 'Meta', 'Ctrl+Shift', 'Ctrl+Alt+Shift+Meta', 'Ctrl+Shift+Space', 'Ctrl+Alt+F24']) expect(validShortcut(value)).toBe(true)
    for (const value of ['', 'x', 'Ctrl+Ctrl', 'Ctrl+Ctrl+K', 'Ctrl+']) expect(validShortcut(value)).toBe(false)
    expect(shortcutFromEvent({ key: 'Control', code: 'ControlLeft', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })).toBe('ControlLeft')
  })
  it.each(['ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'ShiftLeft', 'ShiftRight', 'MetaLeft', 'MetaRight'])('matches only the bound side of %s', code => {
    const h = keyboard(code), key = code.startsWith('Control') ? 'Control' : modifierName(code)!, other = code.replace(/Left|Right/, side => side === 'Left' ? 'Right' : 'Left')
    h.key('keydown', key, { code: other }); h.key('keyup', key, { code: other }); expect(h.toggle).not.toHaveBeenCalled()
    h.key('keydown', key, { code }); expect(h.toggle).not.toHaveBeenCalled()
    h.key('keyup', key, { code }); expect(h.toggle).toHaveBeenCalledOnce(); h.dispose()
  })
  it('does not rearm after both sides of a single bound modifier were pressed', () => {
    const h = keyboard('ControlLeft')
    h.key('keydown', 'Control', { code: 'ControlLeft' }); h.key('keydown', 'Control', { code: 'ControlRight' })
    h.key('keyup', 'Control', { code: 'ControlRight' }); h.key('keyup', 'Control', { code: 'ControlLeft' })
    expect(h.toggle).not.toHaveBeenCalled(); h.dispose()
  })
  it('supports a left Ctrl + right Alt chord and waits for both releases', () => {
    const h = keyboard('ControlLeft+AltRight')
    h.key('keydown', 'Control'); h.key('keydown', 'Alt', { code: 'AltLeft' }); h.key('keyup', 'Alt', { code: 'AltLeft' }); h.key('keyup', 'Control')
    expect(h.toggle).not.toHaveBeenCalled()
    h.key('keydown', 'Alt', { code: 'AltRight' }); h.key('keydown', 'Control'); h.key('keyup', 'Alt', { code: 'AltRight' }); expect(h.toggle).not.toHaveBeenCalled()
    h.key('keyup', 'Control'); expect(h.toggle).toHaveBeenCalledOnce(); h.dispose()
  })
  it('distinguishes modifier sides in physical letter combinations', () => {
    const h = keyboard('ControlRight+ShiftLeft+K')
    for (const code of ['ControlLeft', 'ControlRight']) {
      h.key('keydown', 'Control', { code }); h.key('keydown', 'Shift'); h.key('keydown', 'л', { code: 'KeyK' }); h.key('keydown', 'л', { code: 'KeyK', repeat: true })
      h.key('keyup', 'л', { code: 'KeyK' }); h.key('keyup', 'Shift'); h.key('keyup', 'Control', { code })
    }
    expect(h.toggle).toHaveBeenCalledOnce(); h.dispose()
  })
  it('can bind both Ctrl keys while rejecting ambiguous generic/side combinations', () => {
    expect(validShortcut('ControlLeft+ControlRight')).toBe(true)
    for (const binding of ['Ctrl+ControlLeft', 'Alt+AltRight+K', 'ControlLeft+ControlLeft', 'ControlLeft+ControlRight+ControlLeft']) expect(validShortcut(binding)).toBe(false)
    const h = keyboard('ControlLeft+ControlRight')
    h.key('keydown', 'Control', { code: 'ControlLeft' }); h.key('keydown', 'Control', { code: 'ControlRight' }); h.key('keyup', 'Control', { code: 'ControlLeft' })
    expect(h.toggle).not.toHaveBeenCalled(); h.key('keyup', 'Control', { code: 'ControlRight' }); expect(h.toggle).toHaveBeenCalledOnce(); h.dispose()
  })
  it('records physical sides in stable order regardless of modifier press order', () => {
    const event = { key: 'Control', code: 'ControlLeft', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false }
    expect(shortcutFromEvent(event, ['AltRight', 'ControlLeft'])).toBe('ControlLeft+AltRight')
    expect(shortcutFromEvent({ ...event, key: 'K', code: 'KeyK' }, ['AltRight', 'KeyK', 'ControlLeft'])).toBe('ControlLeft+AltRight+K')
    expect(shortcutFromEvent({ ...event, key: 'K', code: 'KeyK' })).toBe('')
    expect(shortcutLabel('ControlLeft+AltRight+K')).toBe('左 Ctrl + 右 Alt + K')
    expect(shortcutKeyLabel('MetaRight', 'macos')).toBe('右 ⌘')
    expect(shortcutKeyLabel('MetaLeft', 'windows')).toBe('左 Win')
  })
  it('allows an explicitly bound bare right Alt reported as AltGraph but yields to AltGr typing', () => {
    const h = keyboard('AltRight'), altGraph = { code: 'AltRight', ctrlKey: true, getModifierState: (key: string) => key === 'AltGraph' }
    h.key('keydown', 'AltGraph', altGraph); h.key('keyup', 'AltGraph', { code: 'AltRight' }); expect(h.toggle).toHaveBeenCalledOnce()
    h.key('keydown', 'AltGraph', altGraph); h.key('keydown', '@', { code: 'KeyQ', ctrlKey: true, getModifierState: altGraph.getModifierState })
    h.key('keyup', '@', { code: 'KeyQ' }); h.key('keyup', 'AltGraph', { code: 'AltRight' }); expect(h.toggle).toHaveBeenCalledOnce(); h.dispose()
  })
  it('does not infer the side of a modifier whose keydown was never observed', () => {
    const h = keyboard('ControlRight+K'); h.key('keydown', 'k', { ctrlKey: true }); h.key('keyup', 'k'); expect(h.toggle).not.toHaveBeenCalled(); h.dispose()
  })
})
