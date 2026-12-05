import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MicError, recordMicrophone, resetAudioContextForTests } from './recorder'

class FakeNode {
  connect = vi.fn()
  disconnect = vi.fn()
}

class FakeWorkletNode extends FakeNode {
  static last: FakeWorkletNode | undefined
  port = { onmessage: null as ((e: { data: Float32Array[] }) => void) | null }
  constructor() {
    super()
    FakeWorkletNode.last = this
  }
  emit(frames: number, channels = 1) {
    this.port.onmessage?.({ data: Array.from({ length: channels }, () => new Float32Array(frames).fill(0.25)) })
  }
}

class FakeAudioContext {
  static last: FakeAudioContext | undefined
  sampleRate = 48_000
  state: AudioContextState = 'suspended'
  destination = new FakeNode()
  onstatechange: (() => void) | null = null
  audioWorklet = { addModule: vi.fn(async () => {}) }
  resume = vi.fn(async () => {
    this.state = 'running'
  })
  close = vi.fn(async () => {
    this.state = 'closed'
  })
  createGain = () => Object.assign(new FakeNode(), { gain: { value: 1 } })
  createMediaStreamSource = vi.fn(() => Object.assign(new FakeNode(), { channelCount: 1 }))
  constructor() {
    FakeAudioContext.last = this
  }
}

const track = { stop: vi.fn() }
const getUserMedia = vi.fn()

/** Runs microtasks until the worklet node exists. */
async function workletNode(): Promise<FakeWorkletNode> {
  await vi.waitFor(() => expect(FakeWorkletNode.last).toBeDefined())
  return FakeWorkletNode.last!
}

beforeEach(() => {
  resetAudioContextForTests()
  FakeAudioContext.last = undefined
  FakeWorkletNode.last = undefined
  track.stop.mockClear()
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [track] })
  vi.stubGlobal('AudioContext', FakeAudioContext)
  vi.stubGlobal('AudioWorkletNode', FakeWorkletNode)
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  URL.createObjectURL = vi.fn(() => 'blob:worklet')
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => vi.unstubAllGlobals())

describe('recordMicrophone', () => {
  it('creates and resumes the AudioContext synchronously (iOS user-gesture requirement)', () => {
    void recordMicrophone(1000).catch(() => {})
    expect(FakeAudioContext.last?.resume).toHaveBeenCalled()
  })

  it('reuses the AudioContext from the first (tapped) recording for later ones', async () => {
    const first = recordMicrophone(100)
    const node = await workletNode()
    node.emit(4800)
    await first
    const context = FakeAudioContext.last
    FakeWorkletNode.last = undefined
    const second = recordMicrophone(100)
    ;(await workletNode()).emit(4800)
    await second
    expect(FakeAudioContext.last).toBe(context)
  })

  it('returns a 16 kHz mono WAV of the requested duration and releases the mic', async () => {
    const promise = recordMicrophone(1000)
    const node = await workletNode()
    const before = performance.now()
    for (let i = 0; i < 24; i++) node.emit(2048)
    const { blob, startedAt } = await promise

    expect(blob.type).toBe('audio/wav')
    expect(blob.size).toBe(44 + 16_000 * 2)
    expect(startedAt).toBeLessThan(before + 1)
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
    expect(track.stop).toHaveBeenCalled()
    expect(FakeAudioContext.last?.close).not.toHaveBeenCalled()
    expect(node.port.onmessage).toBeNull()
  })

  it('falls back to ScriptProcessor when AudioWorklet is unavailable', async () => {
    let processor: { onaudioprocess: ((e: unknown) => void) | null } | undefined
    class NoWorkletContext extends FakeAudioContext {
      override audioWorklet = undefined as never
      createScriptProcessor = () => (processor = Object.assign(new FakeNode(), { onaudioprocess: null }))
    }
    vi.stubGlobal('AudioContext', undefined)
    vi.stubGlobal('webkitAudioContext', NoWorkletContext)
    const promise = recordMicrophone(500)
    await vi.waitFor(() => expect(processor).toBeDefined())
    const inputBuffer = { numberOfChannels: 2, getChannelData: () => new Float32Array(4096).fill(0.5) }
    for (let i = 0; i < 6; i++) processor!.onaudioprocess?.({ inputBuffer })
    const { blob } = await promise
    expect(blob.size).toBe(44 + 8000 * 2)
  })

  it.each([
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'unsupported'],
  ])('maps %s to MicError(%s)', async (name, kind) => {
    getUserMedia.mockRejectedValue(new DOMException('no', name))
    const error = await recordMicrophone(1000).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(MicError)
    expect((error as MicError).kind).toBe(kind)
  })

  it.each([
    ['no getUserMedia', () => vi.stubGlobal('navigator', {})],
    ['no AudioContext', () => vi.stubGlobal('AudioContext', undefined)],
    ['insecure context', () => vi.stubGlobal('isSecureContext', false)],
  ])('rejects with MicError(unsupported) when %s', async (_, setup) => {
    setup()
    const error = await recordMicrophone(1000).catch((e: unknown) => e)
    expect((error as MicError).kind).toBe('unsupported')
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('stops the tracks on abort', async () => {
    const abort = new AbortController()
    const promise = recordMicrophone(10_000, abort.signal)
    const node = await workletNode()
    node.emit(2048)
    abort.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(track.stop).toHaveBeenCalled()
  })

  it('stops the tracks when aborted while waiting for permission', async () => {
    const abort = new AbortController()
    const promise = recordMicrophone(10_000, abort.signal)
    abort.abort()
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(track.stop).toHaveBeenCalled()
  })
})
