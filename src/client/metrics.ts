export interface Metric { id: string; createdAt: number; day: string; units: number; durationMs: number }
export function countUnits(text: string): number {
  const han = [...text.matchAll(/\p{Script=Han}/gu)].length
  return han + (text.replace(/\p{Script=Han}/gu, ' ').match(/[\p{L}\p{N}_]+(?:[-.+#'][\p{L}\p{N}_]+)*/gu)?.length ?? 0)
}
export function localDay(value: number | Date): string {
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
export function shiftDay(day: string, days: number): string { const date = new Date(day + 'T12:00:00'); date.setDate(date.getDate() + days); return localDay(date) }
export function summarize(rows: Metric[], typingSpeed = 60, today = localDay(Date.now())) {
  const days = new Map<string, number>(); let units = 0, durationMs = 0
  for (const row of rows) { units += row.units; durationMs += row.durationMs; if (row.units > 0) days.set(row.day, (days.get(row.day) ?? 0) + row.units) }
  let longest = 0, run = 0, previous = ''
  for (const day of [...days.keys()].sort()) { run = previous && shiftDay(previous, 1) === day ? run + 1 : 1; longest = Math.max(longest, run); previous = day }
  let current = 0, cursor = days.has(today) ? today : shiftDay(today, -1)
  while (days.has(cursor)) { current++; cursor = shiftDay(cursor, -1) }
  return { units, durationMs, speed: durationMs > 0 ? units * 60000 / durationMs : 0, savedMs: Math.max(0, units / typingSpeed * 60000 - durationMs), activeDays: days.size, current, longest, days }
}
