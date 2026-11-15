import { useEffect, useRef } from 'react'
import type { FlowState } from './flow.js'

/** A full-width history of measured microphone levels, drawn as quiet dots at rest. */
export function Waveform({ state }: { state: FlowState }) {
  const canvas = useRef<HTMLCanvasElement>(null), current = useRef(state); current.current = state
  useEffect(() => {
    const node = canvas.current; if (!node) return
    const context = node.getContext('2d'); if (!context) return
    let width = 0, height = 28, frame = 0, lastFrame = performance.now()
    let lastLevels: number[] = [], lastSample = performance.now(), interval = 32
    const smoothed: number[] = []
    const resize = (): void => {
      const rect = node.getBoundingClientRect(), scale = window.devicePixelRatio || 1
      width = rect.width; height = rect.height
      node.width = Math.max(1, Math.round(width * scale)); node.height = Math.max(1, Math.round(height * scale))
      context.setTransform(scale, 0, 0, scale, 0, 0)
    }
    const observer = new ResizeObserver(resize); observer.observe(node); resize()
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const draw = (now: number): void => {
      const elapsed = Math.min(50, Math.max(1, now - lastFrame)); lastFrame = now
      const count = Math.max(2, Math.floor(width / 4.5)), values = current.current.levels
      const active = current.current.phase === 'recording'
      if (values !== lastLevels) {
        if (lastLevels.length) {
          const step = Math.min(80, Math.max(16, now - lastSample))
          interval += (step - interval) * .2
          smoothed.shift()
        }
        lastSample = now; lastLevels = values
      }
      // Slide between measured samples rather than snapping the entire bar train.
      const drift = active && !media.matches ? Math.min(1, (now - lastSample) / interval) : 0
      const sourceStart = Math.max(0, values.length - count - 1), padding = Math.max(0, count + 1 - values.length)
      const spacing = width / count
      context.clearRect(0, 0, width, height)
      context.strokeStyle = getComputedStyle(node).color; context.lineWidth = 1.45; context.lineCap = 'round'
      for (let i = 0; i <= count; i++) {
        const level = i < padding ? 0 : values[sourceStart + i - padding] ?? 0
        const target = Math.max(.25, level * (height - 5) * (active ? 1 : .35))
        const previous = smoothed[i] ?? .25, response = target > previous ? 48 : 135
        smoothed[i] = media.matches ? target : previous + (target - previous) * (1 - Math.exp(-elapsed / response))
        const x = (i - drift) * spacing
        const edge = Math.min(1, Math.max(0, Math.min(x, width - x)) / 14)
        context.globalAlpha = (active ? .42 + level * .38 : .32) * (.35 + edge * .65)
        context.beginPath(); context.moveTo(x, (height - smoothed[i]) / 2); context.lineTo(x, (height + smoothed[i]) / 2); context.stroke()
      }
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); observer.disconnect() }
  }, [])
  return <canvas ref={canvas} className="vf-waveform" aria-hidden="true"/>
}
