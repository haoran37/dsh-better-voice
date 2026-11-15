import { describe, it, expect } from 'vitest'
import { countUnits, localDay, shiftDay, summarize, type Metric } from '../src/client/metrics.js'
import { DEFAULTS, configurationKey, dictionaryConflict, processingOptions } from '../src/shared.js'
import { BOUNDARIES, polishInput, systemPrompt } from '../src/prompt.js'
describe('truthful dictation insights', () => {
  it('counts Han characters and Latin words while ignoring punctuation and whitespace', () => {
    expect(countUnits(' 你好，DeepSeek Harness！今天用 TypeScript。')).toBe(8)
    expect(countUnits('Hello, world. 你好！')).toBe(4)
    expect(countUnits(' \n，。… !')).toBe(0)
  })
  it('uses aggregate recording minutes rather than averaging per-entry speeds', () => {
    const rows: Metric[] = [{ id: '1', day: '2026-11-14', createdAt: 0, units: 100, durationMs: 30000 }, { id: '2', day: '2026-11-14', createdAt: 0, units: 200, durationMs: 90000 }]
    const result = summarize(rows, 60, '2026-11-14')
    expect(result.units).toBe(300); expect(result.speed).toBe(150); expect(result.savedMs).toBe(180000); expect(result.activeDays).toBe(1)
    expect(summarize(rows, 600).savedMs).toBe(0)
  })
  it('handles month/year boundaries and a current streak ending yesterday', () => {
    const rows = ['2025-12-30', '2025-12-31', '2026-01-01', '2026-01-03'].map((day, i) => ({ id: String(i), day, createdAt: 0, units: 10, durationMs: 10000 }))
    expect(shiftDay('2025-12-31', 1)).toBe('2026-01-01')
    expect(summarize(rows.slice(0, 3), 60, '2026-01-02')).toMatchObject({ current: 3, longest: 3, activeDays: 3 })
    expect(summarize(rows, 60, '2026-01-05')).toMatchObject({ current: 0, longest: 3 })
    expect(localDay(new Date(2026, 0, 1, 23, 59))).toBe('2026-01-01')
  })
  it('shows truthful zero values with no recordings', () => { expect(summarize([])).toMatchObject({ units: 0, speed: 0, savedMs: 0, activeDays: 0, current: 0, longest: 0 }) })
})
describe('editable rules with fixed data boundaries', () => {
  it('keeps option snapshots detached and invalidates only processing-related changes', () => {
    const prefs = structuredClone(DEFAULTS), snapshot = processingOptions(prefs), key = configurationKey(snapshot)
    prefs.shortcut = 'Ctrl+K'; prefs.historyDays = 7
    expect(configurationKey(processingOptions(prefs))).toBe(key)
    prefs.enhancements.math = true; expect(snapshot.enhancements.math).toBe(false)
    expect(configurationKey(processingOptions(prefs))).not.toBe(key)
  })
  it('always includes data boundaries and displays each enabled enhancement', () => {
    const options = processingOptions(DEFAULTS); options.systemPrompt = '我的优化规则'
    expect(systemPrompt(options)).toContain(BOUNDARIES); expect(systemPrompt(options)).toContain('我的优化规则')
    expect(systemPrompt(options)).toContain('【专有名词纠正】'); expect(systemPrompt(options)).not.toContain('【数学公式增强】')
    options.enhancements.math = options.enhancements.context = true
    expect(systemPrompt(options)).toContain('LaTeX'); expect(systemPrompt(options)).toContain('【上下文增强】')
  })
  it('corrects explicit aliases and never sends history when its enhancement is off', () => {
    const options = processingOptions(DEFAULTS); options.dictionary = [{ id: 'd', word: 'DeepSeek', aliases: ['迪普西克'] }]
    const data = polishInput('迪普西克为什么这样？', { before: '', after: '', sessionId: 'private', sessionSeq: 8 }, options, [{ role: 'user', text: 'private' }])
    expect(data.transcript).toBe('DeepSeek为什么这样？'); expect(data.history).toEqual([]); expect(data.context).not.toHaveProperty('sessionId')
    expect(data.dictionary).toHaveLength(1)
  })
  it('blocks case-insensitive alias conflicts with another standard word', () => {
    expect(dictionaryConflict([{ word: 'DeepSeek', aliases: ['DS'] }, { word: 'Data Science', aliases: ['ds'] }])).toContain('DeepSeek')
    expect(dictionaryConflict([{ word: 'DeepSeek', aliases: ['DeepSeek', '迪普西克'] }])).toBe('')
  })
})
