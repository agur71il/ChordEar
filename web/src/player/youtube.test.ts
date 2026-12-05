import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlayerClockBridge, PlayerState, loadYouTubeApi, type MediaPlayer } from './youtube'

/** A player whose time advances with the fake wall clock while PLAYING. */
class FakePlayer implements MediaPlayer {
  state: number = PlayerState.CUED
  timeMs = 0
  calls: string[] = []
  private readonly wall: { now: number }
  constructor(wall: { now: number }) {
    this.wall = wall
  }
  private last = 0
  advance() {
    if (this.state === PlayerState.PLAYING) this.timeMs += this.wall.now - this.last
    this.last = this.wall.now
  }
  getCurrentTime() {
    this.advance()
    return this.timeMs / 1000
  }
  getPlayerState() {
    this.advance()
    return this.state
  }
  playVideo() {
    this.advance()
    this.calls.push('play')
  }
  pauseVideo() {
    this.advance()
    this.calls.push('pause')
  }
  seekTo(seconds: number) {
    this.advance()
    this.calls.push(`seek ${seconds}`)
  }
  /** What the real player does a moment after a command. */
  set(state: number, timeMs = this.timeMs) {
    this.advance()
    this.state = state
    this.timeMs = timeMs
  }
}

function setup() {
  const wall = { now: 1_000 }
  const clock = new PlayerClockBridge(() => wall.now, { driftMs: 150, graceMs: 2_000 })
  const player = new FakePlayer(wall)
  const step = (ms: number) => {
    wall.now += ms
    clock.tick()
  }
  return { wall, clock, player, step }
}

describe('PlayerClockBridge', () => {
  it('starts with the player and follows its time', () => {
    const { clock, player, step } = setup()
    clock.attach(player)
    expect(clock.isRunning).toBe(false)

    player.set(PlayerState.PLAYING, 5_000)
    step(250)
    expect(clock.isRunning).toBe(true)
    expect(clock.position()).toBe(5_250)
    step(1_000)
    expect(clock.position()).toBe(6_250)
  })

  it('re-anchors when the player drifts more than 150 ms (seen twice)', () => {
    const { clock, player, step } = setup()
    clock.attach(player)
    player.set(PlayerState.PLAYING, 0)
    step(250)
    // The player stalls for a moment (e.g. a hiccup): its time falls behind the clock.
    player.timeMs -= 400
    step(250)
    expect(clock.position()).toBe(500) // one sample isn't trusted yet
    step(250)
    expect(clock.position()).toBe(player.timeMs)
    expect(clock.position()).toBe(350)

    // Small jitter is left alone.
    player.timeMs += 100
    step(250)
    expect(clock.position()).toBe(600)
  })

  it('pauses with the player and while it buffers, and resumes from its time', () => {
    const { clock, player, step } = setup()
    clock.attach(player)
    player.set(PlayerState.PLAYING, 0)
    step(1_000)

    player.set(PlayerState.BUFFERING)
    step(250)
    expect(clock.isRunning).toBe(false)
    const held = clock.position()
    step(1_000)
    expect(clock.position()).toBe(held)

    player.set(PlayerState.PLAYING)
    step(250)
    expect(clock.isRunning).toBe(true)
    expect(clock.position()).toBe(player.timeMs)

    // Paused from the video's own controls.
    player.set(PlayerState.PAUSED, 20_000)
    step(250)
    expect(clock.isRunning).toBe(false)
    expect(clock.position()).toBe(20_000)
  })

  it('sends ▶/⏸ to the player and waits for it instead of flickering', () => {
    const { clock, player, step } = setup()
    clock.attach(player)
    clock.resume()
    expect(player.calls).toEqual(['play'])
    expect(clock.isRunning).toBe(true)
    step(250) // still CUED: within the grace period the clock keeps running
    expect(clock.isRunning).toBe(true)
    player.set(PlayerState.PLAYING, 0)
    step(250)
    expect(clock.position()).toBe(250)

    clock.pause()
    expect(player.calls).toEqual(['play', 'pause'])
    step(250) // the player still reports PLAYING for a moment
    expect(clock.isRunning).toBe(false)
  })

  it('seeks the player on a long-press line sync and a mic re-sync', () => {
    const { wall, clock, player, step } = setup()
    clock.attach(player)
    player.set(PlayerState.PLAYING, 0)
    step(250)

    clock.seek(10_000)
    expect(player.calls.at(-1)).toBe('seek 10')
    step(250) // the player still reports its old time: no jump back
    expect(clock.position()).toBe(10_250)
    player.set(PlayerState.PLAYING, 10_250)
    step(250)
    expect(clock.position()).toBe(10_500)

    // Re-sync from the mic, recording started 5 s ago at song position 30 s.
    clock.anchorFromRecognition(30_000, wall.now - 5_000)
    expect(player.calls.at(-1)).toBe('seek 35')

    // …but not when it already agrees with the player.
    player.set(PlayerState.PLAYING, 35_000)
    step(250)
    const seeks = player.calls.filter((c) => c.startsWith('seek')).length
    clock.anchorFromRecognition(35_250 - 1_000, wall.now - 1_000)
    expect(player.calls.filter((c) => c.startsWith('seek')).length).toBe(seeks)
  })

  it('flags a play request the player never started (iOS needs a tap on the video)', () => {
    const { clock, player, step } = setup()
    const onChange = vi.fn()
    clock.subscribe(onChange)
    clock.attach(player)
    clock.resume()
    step(2_100)
    expect(clock.stalled).toBe(true)
    expect(clock.isRunning).toBe(false)
    expect(onChange).toHaveBeenCalled()

    player.set(PlayerState.PLAYING, 0)
    step(250)
    expect(clock.stalled).toBe(false)
    expect(clock.isRunning).toBe(true)
  })

  it('is a plain clock once detached', () => {
    const { clock, player, step } = setup()
    clock.attach(player)
    clock.detach()
    clock.resume()
    step(1_000)
    expect(player.calls).toEqual([])
    expect(clock.position()).toBe(1_000)
  })
})

describe('loadYouTubeApi', () => {
  afterEach(() => {
    delete (window as { YT?: unknown }).YT
    delete (window as { onYouTubeIframeAPIReady?: unknown }).onYouTubeIframeAPIReady
    document.head.querySelectorAll('script').forEach((s) => s.remove())
  })

  it('adds the IFrame API script once and resolves when it is ready', async () => {
    const first = loadYouTubeApi()
    const second = loadYouTubeApi()
    expect(document.head.querySelectorAll('script[src="https://www.youtube.com/iframe_api"]')).toHaveLength(1)

    const Player = vi.fn()
    ;(window as { YT?: unknown }).YT = { Player }
    ;(window as { onYouTubeIframeAPIReady?: () => void }).onYouTubeIframeAPIReady?.()
    await expect(first).resolves.toEqual({ Player })
    await expect(second).resolves.toEqual({ Player })
  })
})
