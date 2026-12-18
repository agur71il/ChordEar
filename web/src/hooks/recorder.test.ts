import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MicError, recordMicrophone, resetAudioContextForTests, tabCaptureSupported } from './recorder'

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
  suspend = vi.fn(async () => {
    this.state = 'suspended'
  })
  createGain = () => Object.assign(new FakeNode(), { gain: { value: 1 } })
  createMediaStreamSource = vi.fn(() => Object.assign(new FakeNode(), { channelCount: 1 }))
  options: unknown
  constructor(options?: unknown) {
    this.options = options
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

  it('delivers snapshots of everything captured so far, sharing the recording start time', async () => {
    const snapshots: { blob: Blob; startedAt: number }[] = []
    const promise = recordMicrophone(1000, undefined, { onSnapshot: (r) => snapshots.push(r), snapshotAtMs: [400, 700, 1000] })
    const node = await workletNode()
    node.emit(4800) // 100 ms
    expect(snapshots).toHaveLength(0)
    node.emit(14_400) // 400 ms
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]!.blob.size).toBe(44 + 6400 * 2)
    node.emit(14_400) // 700 ms
    expect(snapshots).toHaveLength(2)
    expect(snapshots[1]!.blob.size).toBe(44 + 11_200 * 2)
    node.emit(14_400) // 1000 ms: final clip, no snapshot at the full duration
    const final = await promise
    expect(snapshots).toHaveLength(2)
    expect(snapshots.every((s) => s.startedAt === final.startedAt)).toBe(true)
    expect(final.blob.size).toBe(44 + 16_000 * 2)
  })

  it('fires each snapshot once even when one chunk crosses several, and survives a throwing listener', async () => {
    const onSnapshot = vi.fn(() => {
      throw new Error('boom')
    })
    const promise = recordMicrophone(1000, undefined, { onSnapshot, snapshotAtMs: [100, 200] })
    const node = await workletNode()
    node.emit(12_000) // 250 ms
    node.emit(2048)
    node.emit(48_000)
    await expect(promise).resolves.toMatchObject({ blob: expect.any(Blob) })
    expect(onSnapshot).toHaveBeenCalledTimes(1)
  })

  it('defaults to snapshots at 4 s and 7 s', async () => {
    const onSnapshot = vi.fn()
    const promise = recordMicrophone(10_000, undefined, { onSnapshot })
    const node = await workletNode()
    for (let i = 0; i < 10; i++) node.emit(48_000)
    await promise
    expect(onSnapshot.mock.calls.map((call) => ((call[0] as { blob: Blob }).blob.size - 44) / 2 / 16_000)).toEqual([4, 7])
  })

  it('takes no snapshots after an abort', async () => {
    const onSnapshot = vi.fn()
    const abort = new AbortController()
    const promise = recordMicrophone(1000, abort.signal, { onSnapshot, snapshotAtMs: [500] })
    const node = await workletNode()
    node.emit(4800)
    abort.abort()
    node.emit(24_000)
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
    expect(onSnapshot).not.toHaveBeenCalled()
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

describe('car audio (Android Auto)', () => {
  const recordOnce = async () => {
    const promise = recordMicrophone(100)
    ;(await workletNode()).emit(4800)
    return promise
  }

  it('gives the context no output device where supported, and keeps it running between recordings', async () => {
    class SinkContext extends FakeAudioContext {
      setSinkId() {}
    }
    vi.stubGlobal('AudioContext', SinkContext)
    await recordOnce()
    expect(FakeAudioContext.last?.options).toEqual({ sinkId: { type: 'none' } })
    expect(FakeAudioContext.last?.suspend).not.toHaveBeenCalled()
  })

  it('suspends an idle context that has an output device, and resumes it for the next recording', async () => {
    await recordOnce()
    const context = FakeAudioContext.last!
    expect(context.options).toBeUndefined()
    expect(context.suspend).toHaveBeenCalledTimes(1)
    context.resume.mockClear()
    FakeWorkletNode.last = undefined
    await recordOnce()
    expect(context.resume).toHaveBeenCalled()
  })

  it('keeps the context running on iOS (a later recording may not start from a tap)', async () => {
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })
    await recordOnce()
    expect(FakeAudioContext.last?.suspend).not.toHaveBeenCalled()
  })

  const devices = (...labels: string[]) =>
    vi.fn(async () => labels.map((label, i) => ({ kind: 'audioinput', label, deviceId: `id-${i}` })))

  it("uses the phone's microphone when a car / Bluetooth microphone is connected", async () => {
    const enumerateDevices = devices('Bluetooth headset', 'Headset earpiece', 'Speakerphone')
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices } })
    await recordOnce()
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(getUserMedia.mock.calls[0]![0]).toMatchObject({ audio: { deviceId: { exact: 'id-2' } } })
  })

  it('keeps the default microphone without a car microphone, and falls back to it when the phone one fails', async () => {
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices: devices('Speakerphone') } })
    await recordOnce()
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })

    getUserMedia.mockClear().mockRejectedValueOnce(new DOMException('no', 'OverconstrainedError'))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia, enumerateDevices: devices('CarPlay', 'iPhone Microphone') } })
    FakeWorkletNode.last = undefined
    await recordOnce()
    expect(getUserMedia).toHaveBeenCalledTimes(2)
    expect(getUserMedia).toHaveBeenLastCalledWith({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
  })

  it('stops with MicError(interrupted) and releases the mic when the system takes it (a phone call)', async () => {
    const listeners: Record<string, () => void> = {}
    const callTrack = {
      stop: vi.fn(),
      addEventListener: (type: string, fn: () => void) => (listeners[type] = fn),
      removeEventListener: vi.fn(),
    }
    getUserMedia.mockResolvedValue({ getTracks: () => [callTrack] })
    const promise = recordMicrophone(10_000)
    ;(await workletNode()).emit(2048)
    listeners.ended!()
    const error = await promise.catch((e: unknown) => e)
    expect((error as MicError).kind).toBe('interrupted')
    expect(callTrack.stop).toHaveBeenCalled()
  })
})

describe('tabCaptureSupported', () => {
  const nav = (userAgent: string, getDisplayMedia?: unknown, mobile?: boolean) =>
    ({ userAgent, mediaDevices: { getDisplayMedia }, ...(mobile === undefined ? {} : { userAgentData: { mobile } }) }) as unknown as Navigator

  it('is offered on desktop browsers with getDisplayMedia only, never on phones', () => {
    const desktop = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
    const android = 'Mozilla/5.0 (Linux; Android 10; SM-G975F) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/131.0 Mobile Safari/537.36'
    expect(tabCaptureSupported(nav(desktop, () => {}))).toBe(true)
    expect(tabCaptureSupported(nav(desktop))).toBe(false)
    expect(tabCaptureSupported(nav(android, () => {}))).toBe(false)
    expect(tabCaptureSupported(nav(desktop, () => {}, true))).toBe(false)
    expect(tabCaptureSupported(undefined)).toBe(false)
  })
})