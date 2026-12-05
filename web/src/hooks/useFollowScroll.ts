import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'

/** A scroll counts as the user's when a scroll gesture (wheel, touch drag, scroll key, scrollbar) preceded it. */
export const USER_SCROLL_WINDOW_MS = 800
/** Wait this long after the last user scroll before checking whether to resume following. */
export const SCROLL_SETTLE_MS = 200

const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End', ' '])

export interface Viewport {
  top: number
  bottom: number
}

function isEditable(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
}

/**
 * "Follow" mode for the lyrics: while on, `scrollToCurrent` keeps the current line centered. A scroll by the
 * user turns it off (programmatic scrolls such as `scrollIntoView` don't, because no scroll gesture precedes
 * them); it comes back on via `resumeFollow` or when the user scrolls the current line back into the middle
 * of `getViewport()` (the area between the sticky header and footer).
 */
export function useFollowScroll(currentRef: RefObject<HTMLElement | null>, getViewport: () => Viewport) {
  const [follow, setFollowState] = useState(true)
  const followRef = useRef(true)
  const intentAt = useRef(-Infinity)
  const leftMiddle = useRef(false)
  const viewport = useRef(getViewport)

  useEffect(() => {
    viewport.current = getViewport
  })

  const setFollow = useCallback((on: boolean) => {
    followRef.current = on
    setFollowState(on)
  }, [])

  const resumeFollow = useCallback(() => {
    leftMiddle.current = false
    setFollow(true)
  }, [setFollow])

  const scrollToCurrent = useCallback(() => {
    // Whatever gesture came before, the scroll that follows is ours.
    intentAt.current = -Infinity
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    currentRef.current?.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
  }, [currentRef])

  useEffect(() => {
    const inMiddle = () => {
      const el = currentRef.current
      if (!el) return false
      const { top, bottom } = viewport.current()
      const r = el.getBoundingClientRect()
      const center = (r.top + r.bottom) / 2
      const quarter = (bottom - top) / 4
      return center >= top + quarter && center <= bottom - quarter
    }
    const markIntent = () => (intentAt.current = Date.now())
    const onKeyDown = (e: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(e.key) || e.altKey || e.ctrlKey || e.metaKey || isEditable(e.target)) return
      // Space on a button presses it rather than scrolling.
      if (e.key === ' ' && e.target instanceof HTMLElement && e.target.closest('button')) return
      markIntent()
    }
    const onPointerDown = (e: PointerEvent) => {
      // The page scrollbar: pointerdown on <html> itself or beyond the content width.
      if (e.target === document.documentElement || e.clientX >= document.documentElement.clientWidth) markIntent()
    }
    let settle: ReturnType<typeof setTimeout> | undefined
    const onScroll = (e: Event) => {
      if (Date.now() - intentAt.current > USER_SCROLL_WINDOW_MS) return
      // The page (window/document) or the lyrics list itself, not e.g. a scrollable dialog.
      const t = e.target
      const pageOrLyrics = !(t instanceof Element) || (!!currentRef.current && t.contains(currentRef.current))
      if (!pageOrLyrics) return
      if (followRef.current) {
        setFollow(false)
        leftMiddle.current = !inMiddle()
      } else if (!inMiddle()) {
        leftMiddle.current = true
      }
      clearTimeout(settle)
      settle = setTimeout(() => {
        if (!followRef.current && leftMiddle.current && inMiddle()) {
          leftMiddle.current = false
          setFollow(true)
        }
      }, SCROLL_SETTLE_MS)
    }
    const passive = { passive: true } as const
    window.addEventListener('wheel', markIntent, passive)
    window.addEventListener('touchmove', markIntent, passive)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('pointerdown', onPointerDown, passive)
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => {
      clearTimeout(settle)
      window.removeEventListener('wheel', markIntent)
      window.removeEventListener('touchmove', markIntent)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('scroll', onScroll, { capture: true })
    }
  }, [currentRef, setFollow])

  return { follow, resumeFollow, scrollToCurrent }
}
