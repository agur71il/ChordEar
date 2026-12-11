import { useEffect, useRef } from 'react'
import { deviceId } from '../feedback/context'
import { startTrack, takeReport, tick, updateTrack, usageEnv, type PostUsage, type UsageReport, type UsageTrack, type UsageView } from './usage'

/**
 * Measures how the shown song is used (time open / playing, how far it got) and reports it when the user leaves
 * the song (another song, another screen) or the app goes to the background. A new song session = a new report.
 */
export function useUsageStats(current: UsageView | null, post: PostUsage, uiLang: string, now: () => number, intervalMs = 1000) {
  const viewRef = useRef(current)
  const optionsRef = useRef({ post, uiLang, now })
  const trackRef = useRef<UsageTrack | null>(null)

  // Every render: the latest view and options (same session: flags such as video / rated accumulate).
  useEffect(() => {
    viewRef.current = current
    optionsRef.current = { post, uiLang, now }
    const track = trackRef.current
    if (track && current && track.session === current.session) updateTrack(track, current)
  })

  const session = current?.session ?? null
  useEffect(() => {
    const view = viewRef.current
    if (!session || !view || view.session !== session) return
    const options = () => optionsRef.current
    const track = startTrack(view, options().now())
    trackRef.current = track
    const clock = () => {
      const latest = viewRef.current
      return latest && latest.session === session ? latest.clock : view.clock
    }
    const step = () => {
      const c = clock()
      tick(track, options().now(), { visible: document.visibilityState !== 'hidden', running: c.isRunning, positionMs: c.position() })
    }
    const send = (end: UsageReport['end']) => {
      const report = takeReport(track, usageEnv(deviceId(), options().uiLang), end)
      if (report) options().post(report)
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        step()
        send('hidden')
      } else {
        // Time in the background doesn't count.
        track.lastTick = options().now()
      }
    }
    const onPageHide = () => {
      step()
      send('hidden')
    }
    const timer = setInterval(step, intervalMs)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      step()
      send('leave')
      if (trackRef.current === track) trackRef.current = null
    }
  }, [session, intervalMs])
}
