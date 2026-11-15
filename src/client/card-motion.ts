/** Animate only the public composer card. Its theme, editor and surrounding UI stay owned by Harness. */
export interface CardMotion {
  card: HTMLElement | null
  restingHeight: number
  restingRadius: string
  morph?: Animation
  contentMorphs?: Animation[]
  restoreFrame?: number
  release?: () => void
}
function reducedMotion(): boolean { return matchMedia('(prefers-reduced-motion: reduce)').matches }

export function captureCard(motion: CardMotion, card: HTMLElement): void {
  if (motion.restoreFrame !== undefined) cancelAnimationFrame(motion.restoreFrame)
  const current = card.getBoundingClientRect()
  motion.restingHeight = current.height
  motion.restingRadius = getComputedStyle(card).borderRadius
  motion.morph?.cancel()
  motion.release?.()
  motion.contentMorphs?.forEach(animation => animation.cancel())
  delete card.dataset.vfRestoring
  motion.card = card
}

export function contractCard(motion: CardMotion): void {
  const card = motion.card
  if (!card || reducedMotion() || typeof card.animate !== 'function') return
  motion.morph?.cancel()
  const target = card.getBoundingClientRect().height, radius = getComputedStyle(card).borderRadius
  if (Math.abs(motion.restingHeight - target) < .5) return
  motion.morph = card.animate([
    { height: `${motion.restingHeight}px`, borderRadius: motion.restingRadius, offset: 0 },
    { height: `${target}px`, borderRadius: radius, offset: 1 },
  ], { duration: 360, easing: 'cubic-bezier(.16,1,.3,1)' })
}

export function restoreCard(motion: CardMotion): void {
  const card = motion.card
  if (!card?.isConnected) return
  const from = card.getBoundingClientRect().height, radius = getComputedStyle(card).borderRadius
  const restoreFocus = document.activeElement === document.body || card.contains(document.activeElement)
  motion.morph?.cancel()
  motion.contentMorphs?.forEach(animation => animation.cancel())
  delete card.dataset.vfRestoring
  if (motion.restoreFrame !== undefined) cancelAnimationFrame(motion.restoreFrame)
  motion.release?.()
  // Withdrawing an overlay renders the native auto-height card before the next
  // RAF. Pin it now, then measure and animate in that same RAF to avoid a full
  // native frame flashing before the opening animation starts.
  const height = card.style.height, overflow = card.style.overflow
  card.style.height = `${from}px`; card.style.overflow = 'clip'
  const release = (): void => {
    card.style.height = height; card.style.overflow = overflow
    if (motion.release === release) motion.release = undefined
  }
  motion.release = release
  motion.restoreFrame = requestAnimationFrame(() => {
    motion.restoreFrame = undefined
    release()
    // A rapid new dictation or an unloaded conversation owns its own layout.
    if (!card.isConnected || !card.getClientRects().length || card.querySelector('[data-vf-composer]')) return
    if (restoreFocus && (document.activeElement === document.body || card.contains(document.activeElement))) {
      card.querySelector<HTMLElement>('[data-composer-input]')?.focus({ preventScroll: true })
    }
    if (reducedMotion() || typeof card.animate !== 'function') return
    const to = card.getBoundingClientRect().height, finalRadius = getComputedStyle(card).borderRadius
    if (Math.abs(to - from) < .5) return
    // Keep native text at its final layout size while the card reveals it.
    // Flex shrinking and translate/blur on glyphs caused the last-frame nudge.
    card.dataset.vfRestoring = ''
    motion.morph = card.animate([
      { height: `${from}px`, borderRadius: radius, overflow: 'clip', offset: 0 },
      { height: `${to}px`, borderRadius: finalRadius, overflow: 'clip', offset: 1 },
    ], { duration: 320, easing: 'cubic-bezier(.16,1,.3,1)' })
    const animation = motion.morph
    void animation.finished.then(() => {
      if (motion.morph === animation) { delete card.dataset.vfRestoring; motion.morph = undefined }
    }).catch(() => {})
    motion.contentMorphs = []
    for (const child of Array.from(card.children)) {
      if (!(child instanceof HTMLElement) || child.hasAttribute('data-composer-overlay') || child.getAttribute('data-slot') === 'conversation.input.attachments') continue
      motion.contentMorphs.push(child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 170, delay: 60, fill: 'backwards', easing: 'ease-out' }))
    }
  })
}
