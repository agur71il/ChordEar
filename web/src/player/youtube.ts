import { SyncClock, type Now } from '@chordear/core'

/** `YT.PlayerState` values. */
export const PlayerState = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const

/** The part of the YouTube IFrame player the clock bridge uses (a fake in tests). */
export interface MediaPlayer {
  /** Seconds. */
  getCurrentTime(): number
  getPlayerState(): number
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
}

export interface BridgeOptions {
  /** Re-anchor the clock when the player is further off than this (ms). */
  driftMs?: number
  /** How long a play / pause / seek command may take before the player's state is trusted again (ms). */
  graceMs?: number
}

/**
 * A SyncClock driven by a media player, so the highlighted line follows the song that's playing.
 * - `tick()` (polled + on player state changes) re-anchors the clock when it drifts from the player's time,
 *   and pauses it while the player is paused / buffering / ended.
 * - The song screen's controls go through the clock: `pause`/`resume`/`seek` (▶/⏸, long-press a line) and
 *   `anchor` (mic re-sync) are forwarded to the player.
 * Without an attached player it is a plain SyncClock.
 */
export class PlayerClockBridge extends SyncClock {
  private player: MediaPlayer | null = null
  private readonly clockNow: Now
  private readonly driftMs: number
  private readonly graceMs: number
  private want: 'play' | 'pause' | null = null
  private wantUntil = 0
  private seekUntil = 0
  private driftStrikes = 0
  private readonly listeners = new Set<() => void>()
  private stalledFlag = false

  constructor(now: Now = () => performance.now(), { driftMs = 150, graceMs = 2_500 }: BridgeOptions = {}) {
    super(now)
    this.clockNow = now
    this.driftMs = driftMs
    this.graceMs = graceMs
  }

  /** A play request didn't start the player in time (e.g. iOS wants a tap on the video itself). */
  get stalled(): boolean {
    return this.stalledFlag
  }

  get attached(): boolean {
    return this.player !== null
  }

  attach(player: MediaPlayer): void {
    this.player = player
    this.tick()
  }

  detach(): void {
    this.player = null
    this.want = null
    this.seekUntil = 0
    this.setStalled(false)
  }

  /** Called when `stalled` or the running state changes because of the player. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  override pause(): void {
    super.pause()
    if (!this.player) return
    this.command('pause')
    this.player.pauseVideo()
  }

  override resume(): void {
    super.resume()
    if (!this.player) return
    this.command('play')
    this.player.playVideo()
  }

  override seek(positionMs: number): void {
    super.seek(positionMs)
    if (this.player) this.seekPlayer(Math.max(0, positionMs))
  }

  override anchor(positionMs: number, atMs?: number): number | null {
    const drift = super.anchor(positionMs, atMs)
    const player = this.player
    if (!player) return drift
    const target = this.position()
    // A mic re-sync of the song that's playing here is usually right already: don't skip audibly for nothing.
    if (Math.abs(player.getCurrentTime() * 1000 - target) > this.driftMs * 2) this.seekPlayer(target)
    if (player.getPlayerState() !== PlayerState.PLAYING) {
      this.command('play')
      player.playVideo()
    }
    return drift
  }

  /** Follows the player: call every ~250 ms and on player state changes. */
  tick(): void {
    const player = this.player
    if (!player) return
    const now = this.clockNow()
    const state = player.getPlayerState()
    const playerMs = Math.max(0, player.getCurrentTime() * 1000)
    const playing = state === PlayerState.PLAYING
    const wasRunning = this.isRunning

    let started = false
    if (this.want) {
      if ((this.want === 'play') === playing) {
        started = playing
        this.want = null
      } else if (now < this.wantUntil) return
      else {
        // Still buffering is just a slow network; not starting at all needs the user's tap on the video.
        if (this.want === 'play' && state !== PlayerState.BUFFERING) this.setStalled(true)
        this.want = null
      }
    }
    if (this.seekUntil) {
      // The player reports the old time for a moment after seekTo().
      if (now >= this.seekUntil || Math.abs(playerMs - this.position()) <= this.driftMs * 4) this.seekUntil = 0
      else return
    }

    if (playing) {
      this.setStalled(false)
      if (!this.isRunning || started) {
        super.anchor(playerMs, now)
        this.driftStrikes = 0
      } else if (Math.abs(playerMs - this.position()) > this.driftMs) {
        // The player's time is reported in steps: only correct a drift seen twice in a row.
        if (++this.driftStrikes >= 2) {
          super.anchor(playerMs, now)
          this.driftStrikes = 0
        }
      } else this.driftStrikes = 0
    } else {
      this.driftStrikes = 0
      if (this.isRunning) super.pause()
      const stopped = state === PlayerState.PAUSED || state === PlayerState.ENDED
      if (stopped && Math.abs(this.position() - playerMs) > this.driftMs) super.seek(playerMs)
    }
    if (wasRunning !== this.isRunning) this.emit()
  }

  private command(want: 'play' | 'pause') {
    this.want = want
    this.wantUntil = this.clockNow() + this.graceMs
    if (want === 'pause') this.setStalled(false)
  }

  private seekPlayer(positionMs: number) {
    this.seekUntil = this.clockNow() + this.graceMs
    this.player?.seekTo(positionMs / 1000, true)
  }

  private setStalled(stalled: boolean) {
    if (stalled === this.stalledFlag) return
    this.stalledFlag = stalled
    this.emit()
  }

  private emit() {
    for (const listener of this.listeners) listener()
  }
}

// --- YouTube IFrame API ---------------------------------------------------------------------------------------

export interface YouTubePlayer extends MediaPlayer {
  destroy(): void
}

interface YouTubePlayerOptions {
  videoId: string
  width?: string | number
  height?: string | number
  playerVars?: Record<string, string | number>
  events?: {
    onReady?: (event: { target: YouTubePlayer }) => void
    onStateChange?: (event: { data: number; target: YouTubePlayer }) => void
    onError?: (event: { data: number; target: YouTubePlayer }) => void
  }
}

interface YouTubeNamespace {
  Player: new (element: HTMLElement, options: YouTubePlayerOptions) => YouTubePlayer
}

type YouTubeWindow = Window & { YT?: Partial<YouTubeNamespace>; onYouTubeIframeAPIReady?: () => void }

export const YT_API_URL = 'https://www.youtube.com/iframe_api'
/** onError codes for "the owner doesn't allow embedding" (153: the embedder couldn't be identified). */
export const EMBED_BLOCKED_ERRORS: readonly number[] = [101, 150, 153]

let apiPromise: Promise<YouTubeNamespace> | null = null

/** Loads the IFrame API script once, on first use. */
export function loadYouTubeApi(timeoutMs = 15_000): Promise<YouTubeNamespace> {
  const win = window as YouTubeWindow
  if (typeof win.YT?.Player === 'function') return Promise.resolve(win.YT as YouTubeNamespace)
  apiPromise ??= new Promise<YouTubeNamespace>((resolve, reject) => {
    const fail = (error: Error) => {
      clearTimeout(timer)
      apiPromise = null
      reject(error)
    }
    const timer = setTimeout(() => fail(new Error('YouTube API load timed out')), timeoutMs)
    const previous = win.onYouTubeIframeAPIReady
    win.onYouTubeIframeAPIReady = () => {
      previous?.()
      clearTimeout(timer)
      if (typeof win.YT?.Player === 'function') resolve(win.YT as YouTubeNamespace)
      else fail(new Error('YouTube API has no YT.Player'))
    }
    const script = document.createElement('script')
    script.src = YT_API_URL
    script.async = true
    script.onerror = () => {
      script.remove()
      fail(new Error('YouTube API failed to load'))
    }
    document.head.appendChild(script)
  })
  return apiPromise
}

export interface PlayerEvents {
  onStateChange?: (state: number) => void
  onError?: (code: number) => void
}

/** Creates a player in `host` (YouTube replaces it with the iframe) and resolves once it's ready. */
export async function createYouTubePlayer(
  host: HTMLElement,
  videoId: string,
  events: PlayerEvents = {},
): Promise<YouTubePlayer> {
  const YT = await loadYouTubeApi()
  return new Promise<YouTubePlayer>((resolve, reject) => {
    let ready = false
    new YT.Player(host, {
      videoId,
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, rel: 0, enablejsapi: 1, origin: window.location.origin },
      events: {
        onReady: ({ target }) => {
          ready = true
          resolve(target)
        },
        onStateChange: ({ data }) => events.onStateChange?.(data),
        onError: ({ data }) => {
          if (!ready) reject(Object.assign(new Error(`YouTube error ${data}`), { code: data }))
          events.onError?.(data)
        },
      },
    })
  })
}
