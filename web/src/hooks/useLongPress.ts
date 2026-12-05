import { useCallback, useEffect, useRef, useState } from 'react'
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react'

export interface LongPressOptions {
  /** How long the pointer must stay down. */
  delayMs?: number
  /** Moving further than this (e.g. starting to scroll) cancels the press. */
  moveTolerancePx?: number
}

interface Press<T> {
  id: T
  x: number
  y: number
  pointerId: number | undefined
  timer: ReturnType<typeof setTimeout>
}

/**
 * Long press via Pointer Events (touch, mouse and pen). `bind(id)` returns the handlers for one element;
 * `pressing` is the id currently held (for visual feedback). A short press does nothing, moving more than
 * `moveTolerancePx` or a `pointercancel` (the browser taking over to scroll) cancels, and the click that
 * follows a successful long press is swallowed so it doesn't also trigger e.g. a chord button.
 */
export function useLongPress<T>(onLongPress: (id: T) => void, { delayMs = 600, moveTolerancePx = 10 }: LongPressOptions = {}) {
  const [pressing, setPressing] = useState<T | null>(null)
  const press = useRef<Press<T> | null>(null)
  const suppressClick = useRef(false)
  const callback = useRef(onLongPress)

  useEffect(() => {
    callback.current = onLongPress
  })

  const cancel = useCallback(() => {
    if (!press.current) return
    clearTimeout(press.current.timer)
    press.current = null
    setPressing(null)
  }, [])

  useEffect(() => cancel, [cancel])

  const bind = useCallback(
    (id: T) => ({
      onPointerDown: (e: ReactPointerEvent) => {
        // Only the primary touch / left mouse button; `isPrimary` is missing in some test environments.
        if (e.isPrimary === false || (e.button ?? 0) !== 0) return
        cancel()
        suppressClick.current = false
        const timer = setTimeout(() => {
          press.current = null
          setPressing(null)
          suppressClick.current = true
          callback.current(id)
        }, delayMs)
        press.current = { id, x: e.clientX ?? 0, y: e.clientY ?? 0, pointerId: e.pointerId, timer }
        setPressing(id)
      },
      onPointerMove: (e: ReactPointerEvent) => {
        const p = press.current
        if (!p || e.pointerId !== p.pointerId) return
        if (Math.hypot((e.clientX ?? 0) - p.x, (e.clientY ?? 0) - p.y) > moveTolerancePx) cancel()
      },
      onPointerUp: () => {
        cancel()
        // The click (if any) is dispatched right after pointerup; stop swallowing clicks after that.
        if (suppressClick.current) setTimeout(() => (suppressClick.current = false), 0)
      },
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onContextMenu: (e: ReactMouseEvent) => {
        // Android/desktop open a context menu on long press; the hold is ours.
        if (press.current || suppressClick.current) e.preventDefault()
      },
      onClickCapture: (e: ReactMouseEvent) => {
        if (!suppressClick.current) return
        suppressClick.current = false
        e.preventDefault()
        e.stopPropagation()
      },
    }),
    [cancel, delayMs, moveTolerancePx],
  )

  return { bind, pressing, cancel }
}
