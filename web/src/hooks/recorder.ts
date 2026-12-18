import type { RecordFn, RecordOptions, Recording } from '../api/types'
import { downsampleToMono, encodeWav16 } from '../audio/wav'
import { isIos } from '../platform'

export class MicError extends Error {
  /** `interrupted`: the system took the microphone away mid-recording (e.g. a phone call). */
  readonly kind: 'denied' | 'unsupported' | 'interrupted'
  constructor(kind: MicError['kind']) {
    super(`microphone ${kind}`)
    this.kind = kind
  }
}

export const RECORD_SAMPLE_RATE = 16_000
/** Give up if the audio graph delivers too little for this long past the requested duration. */
const STALL_GRACE_MS = 4_000
const CHUNK_FRAMES = 2048

// Batches 128-frame render quanta into larger messages to keep main-thread traffic low.
const WORKLET_SOURCE = `
class ChordEarCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buffers = null; this.filled = 0; }
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0) {
      if (!this.buffers) this.buffers = input.map(() => new Float32Array(${CHUNK_FRAMES}));
      const frames = input[0].length;
      if (this.filled + frames > ${CHUNK_FRAMES}) this.flush();
      input.forEach((channel, c) => this.buffers[c] && this.buffers[c].set(channel, this.filled));
      this.filled += frames;
    }
    return true;
  }
  flush() {
    const chunk = this.buffers.map((b) => b.slice(0, this.filled));
    this.port.postMessage(chunk, chunk.map((c) => c.buffer));
    this.filled = 0;
  }
}
registerProcessor('chordear-capture', ChordEarCapture);
`

type AudioContextCtor = typeof AudioContext

function audioContextCtor(): AudioContextCtor | undefined {
  const w = globalThis as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return w.AudioContext ?? w.webkitAudioContext
}

const abortError = () => new DOMException('Aborted', 'AbortError')

function micErrorFor(error: unknown): MicError {
  const name = (error as { name?: unknown } | null)?.name
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'TypeError') {
    return new MicError('unsupported')
  }
  return new MicError('denied')
}

interface Capture {
  stop(): void
}

/** Feeds Float32 chunks (one array per channel) to `onChunk` via an AudioWorklet, or a ScriptProcessor if unavailable. */
async function startCapture(
  context: AudioContext,
  source: MediaStreamAudioSourceNode,
  onChunk: (channels: Float32Array[]) => void,
): Promise<Capture> {
  // Nodes must reach the destination to be processed everywhere; a muted gain keeps the speaker silent.
  const sink = context.createGain()
  sink.gain.value = 0
  sink.connect(context.destination)

  if (context.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }))
    try {
      await context.audioWorklet.addModule(url)
      const node = new AudioWorkletNode(context, 'chordear-capture')
      node.port.onmessage = (e: MessageEvent<Float32Array[]>) => onChunk(e.data)
      source.connect(node)
      node.connect(sink)
      return {
        stop: () => {
          node.port.onmessage = null
          source.disconnect()
          node.disconnect()
          sink.disconnect()
        },
      }
    } catch {
      // Fall back to ScriptProcessor (e.g. Blob-URL modules blocked).
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  const channels = Math.max(1, Math.min(2, source.channelCount || 1))
  const node = context.createScriptProcessor(4096, channels, 1)
  node.onaudioprocess = (e) => {
    const chunk: Float32Array[] = []
    for (let c = 0; c < e.inputBuffer.numberOfChannels; c++) chunk.push(e.inputBuffer.getChannelData(c).slice())
    onChunk(chunk)
  }
  source.connect(node)
  node.connect(sink)
  return {
    stop: () => {
      node.onaudioprocess = null
      source.disconnect()
      node.disconnect()
      sink.disconnect()
    },
  }
}

/**
 * One AudioContext for the page's lifetime. It is first created (and resumed) inside a user gesture, which iOS
 * requires; reusing it lets later recordings that aren't directly tapped (automatic second attempt, re-sync) work.
 */
let sharedContext: AudioContext | undefined
/** True when the shared context renders to no output device at all. */
let sharedContextSilent = false
/** Recordings / live inputs currently using the shared context. */
let activeUsers = 0

/**
 * The app only listens, so where the browser allows it (Chromium 110+) the context gets no output device. A running
 * context with an output makes Android Auto switch the car to the phone and pause the radio being identified.
 */
function createContext(Ctor: AudioContextCtor): { context: AudioContext; silent: boolean } {
  if (typeof (Ctor.prototype as { setSinkId?: unknown } | undefined)?.setSinkId === 'function') {
    try {
      return { context: new Ctor({ sinkId: { type: 'none' } } as AudioContextOptions), silent: true }
    } catch {
      // Fall back to a regular context.
    }
  }
  return { context: new Ctor(), silent: false }
}

function getContext(Ctor: AudioContextCtor): AudioContext {
  if (!sharedContext || sharedContext.state === 'closed') {
    const created = createContext(Ctor)
    sharedContext = created.context
    sharedContextSilent = created.silent
  }
  return sharedContext
}

function acquireContext() {
  activeUsers++
}

/**
 * Without a silent sink, an idle running context still holds the audio output, so it is suspended once nothing uses
 * it. Not on iOS: there a context may only start inside a tap, and the automatic second attempt / re-sync must work.
 */
function releaseContext(context: AudioContext) {
  activeUsers = Math.max(0, activeUsers - 1)
  if (activeUsers > 0 || sharedContextSilent || context !== sharedContext || isIos()) return
  if (context.state === 'running' && typeof context.suspend === 'function') void context.suspend().catch(() => {})
}

/** Test hook: forget the shared context. */
export function resetAudioContextForTests() {
  sharedContext = undefined
  sharedContextSilent = false
  activeUsers = 0
}

/**
 * Records `durationMs` of raw microphone PCM and returns it as a 16 kHz mono 16-bit WAV, identical on every
 * browser. Rejects with MicError or AbortError. With `options.onSnapshot`, also delivers WAVs of the audio
 * captured so far at `options.snapshotAtMs` (default 4 s and 7 s) for early recognition.
 *
 * Call it synchronously from a user gesture (click handler) the first time: iOS Safari only lets an AudioContext
 * start inside one, so the context is created and resumed before the first `await`.
 */
export const recordMicrophone: RecordFn = (durationMs, signal, options) => {
  const Ctor = audioContextCtor()
  if (!Ctor || !navigator.mediaDevices?.getUserMedia || globalThis.isSecureContext === false) {
    return Promise.reject(new MicError('unsupported'))
  }
  if (signal?.aborted) return Promise.reject(abortError())

  let context: AudioContext
  try {
    context = getContext(Ctor)
  } catch {
    return Promise.reject(new MicError('unsupported'))
  }
  void context.resume().catch(() => {})

  return record(context, durationMs, signal, options)
}

export const DEFAULT_SNAPSHOT_AT_MS = [4_000, 7_000]

/** Live microphone frames (the tuner): `onFrame` gets the latest samples about 15 times a second; resolves to a stop function. */
export type LiveInput = (onFrame: (samples: Float32Array, sampleRate: number) => void) => Promise<() => void>

const LIVE_FRAME_SIZE = 4096
const LIVE_FRAME_MS = 66

/** Creates / resumes the shared AudioContext. Call it synchronously from a tap before a live input starts (iOS). */
export function primeAudioContext(): void {
  const Ctor = audioContextCtor()
  if (!Ctor) return
  try {
    void getContext(Ctor).resume().catch(() => {})
  } catch {
    // The live input reports the problem.
  }
}

/** The microphone through an AnalyserNode on the shared AudioContext. Rejects with MicError. */
export const liveMicrophone: LiveInput = async (onFrame) => {
  const Ctor = audioContextCtor()
  if (!Ctor || !navigator.mediaDevices?.getUserMedia || globalThis.isSecureContext === false) {
    throw new MicError('unsupported')
  }
  let context: AudioContext
  try {
    context = getContext(Ctor)
  } catch {
    throw new MicError('unsupported')
  }
  acquireContext()
  let stream: MediaStream
  try {
    stream = await openMicrophone()
  } catch (error) {
    releaseContext(context)
    throw error
  }
  const resume = () => {
    if (context.state !== 'running' && context.state !== 'closed') void context.resume().catch(() => {})
  }
  resume()
  let source: MediaStreamAudioSourceNode | undefined
  let analyser: AnalyserNode | undefined
  let sink: GainNode | undefined
  try {
    source = context.createMediaStreamSource(stream)
    analyser = context.createAnalyser()
    analyser.fftSize = LIVE_FRAME_SIZE
    // Nodes must reach the destination to be processed everywhere; a muted gain keeps the speaker silent.
    sink = context.createGain()
    sink.gain.value = 0
    source.connect(analyser)
    analyser.connect(sink)
    sink.connect(context.destination)
  } catch {
    // E.g. Firefox refuses a microphone whose sample rate differs from the context's: don't leave the mic on.
    source?.disconnect()
    analyser?.disconnect()
    sink?.disconnect()
    stream.getTracks().forEach((t) => t.stop())
    releaseContext(context)
    throw new MicError('unsupported')
  }
  const graph = { source: source!, analyser: analyser!, sink: sink! }
  const frame = new Float32Array(graph.analyser.fftSize)
  let stopped = false
  let last = -Infinity
  let raf = 0
  const tick = (time: number) => {
    if (stopped) return
    if (time - last >= LIVE_FRAME_MS) {
      last = time
      resume()
      graph.analyser.getFloatTimeDomainData(frame)
      onFrame(frame, context.sampleRate)
    }
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)
  let stopWatching = () => {}
  const stop = () => {
    if (stopped) return
    stopped = true
    cancelAnimationFrame(raf)
    stopWatching()
    graph.source.disconnect()
    graph.analyser.disconnect()
    graph.sink.disconnect()
    stream.getTracks().forEach((t) => t.stop())
    releaseContext(context)
  }
  // The microphone was taken away (e.g. a phone call): let it go instead of holding the audio route.
  stopWatching = watchMicrophoneLoss(stream, stop)
  return stop
}

/** Why capturing the tab's sound failed: cancelled / refused, or the user shared without "Share tab audio". */
export class TabCaptureError extends Error {
  readonly kind: 'denied' | 'no-audio' | 'unsupported'
  constructor(kind: TabCaptureError['kind']) {
    super(`tab capture ${kind}`)
    this.name = 'TabCaptureError'
    this.kind = kind
  }
}

/** The tab's own sound, recorded in chunks (no microphone, no room noise). */
export interface TabCapture {
  record: (durationMs: number, signal?: AbortSignal) => Promise<Recording>
  stop: () => void
}

/**
 * Tab audio capture works only in desktop Chromium browsers (getDisplayMedia with tab audio); no mobile browser
 * supports it, so it is not offered on phones and tablets.
 */
export function tabCaptureSupported(nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator): boolean {
  if (!nav?.mediaDevices || typeof nav.mediaDevices.getDisplayMedia !== 'function') return false
  const mobile = (nav as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile
  return !(mobile ?? /Android|iPhone|iPad|iPod|Mobile/i.test(nav.userAgent))
}

/**
 * Asks to share this tab with its audio (Chrome preselects the current tab) and returns a recorder of its sound.
 * Must be called from a user gesture, before any `await`.
 */
export async function captureTabAudio(): Promise<TabCapture> {
  const Ctor = audioContextCtor()
  if (!Ctor || !tabCaptureSupported()) throw new TabCaptureError('unsupported')
  const context = getContext(Ctor)
  void context.resume().catch(() => {})
  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      // Chrome-only hints: offer this tab first, and keep playing its sound to the user while it is captured.
      preferCurrentTab: true,
      selfBrowserSurface: 'include',
      suppressLocalAudioPlayback: false,
    } as DisplayMediaStreamOptions)
  } catch (error) {
    throw new TabCaptureError(error instanceof DOMException && error.name === 'NotAllowedError' ? 'denied' : 'unsupported')
  }
  const audio = stream.getAudioTracks()
  if (audio.length === 0) {
    stream.getTracks().forEach((t) => t.stop())
    throw new TabCaptureError('no-audio')
  }
  // Only the sound is needed.
  stream.getVideoTracks().forEach((t) => t.stop())
  const audioOnly = new MediaStream(audio)
  return {
    record: (durationMs, signal) => record(context, durationMs, signal, {}, async () => audioOnly, false),
    stop: () => audioOnly.getTracks().forEach((t) => t.stop()),
  }
}

const MIC_CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
/** Microphones of a car (Android Auto / CarPlay over Bluetooth hands-free) or a headset, not of the phone itself. */
const EXTERNAL_MIC = /bluetooth|headset|headphone|earbud|airpods|hands[- ]?free|carplay|\bcar\b|\bsco\b|\bhfp\b/i
/** Preferred labels of the phone's own microphone; Chrome on Android also lists it as "Headset earpiece". */
const PHONE_MIC = /speaker|built-?in|internal|iphone|phone/i
const DEVICE_LIST_TIMEOUT_MS = 500
/** A muted microphone for this long counts as taken away (a call), not as a short glitch. */
const MIC_MUTE_GRACE_MS = 1_500

const isExternalMic = (label: string) => EXTERNAL_MIC.test(label) && !/earpiece/i.test(label)

/**
 * The phone's own microphone when a car or headset microphone is also connected (otherwise undefined: the default).
 * The browser's default then is usually the car's hands-free microphone, which switches the car to call mode (muting
 * the radio) and filters music out. Labels are only known once the microphone permission was granted.
 */
async function phoneMicrophoneId(): Promise<string | undefined> {
  const devices = navigator.mediaDevices
  if (typeof devices.enumerateDevices !== 'function') return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const list = await Promise.race([
      devices.enumerateDevices(),
      new Promise<undefined>((resolve) => (timer = setTimeout(resolve, DEVICE_LIST_TIMEOUT_MS))),
    ])
    const inputs = (list ?? []).filter((d) => d.kind === 'audioinput' && d.label && d.deviceId)
    if (!inputs.some((d) => isExternalMic(d.label))) return undefined
    const phone = inputs.filter((d) => !isExternalMic(d.label) && d.deviceId !== 'default' && d.deviceId !== 'communications')
    return (phone.find((d) => PHONE_MIC.test(d.label)) ?? phone[0])?.deviceId
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

const openMicrophone = async () => {
  const deviceId = await phoneMicrophoneId()
  if (deviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: { ...MIC_CONSTRAINTS, deviceId: { exact: deviceId } } })
    } catch {
      // Fall back to the default microphone.
    }
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS })
  } catch (error) {
    throw micErrorFor(error)
  }
}

/** Calls `onLost` once if the microphone ends or stays muted (the system gave it to a call). Returns an unsubscribe. */
function watchMicrophoneLoss(stream: MediaStream, onLost: () => void): () => void {
  const tracks = stream.getTracks().filter((t) => typeof t.addEventListener === 'function')
  let muteTimer: ReturnType<typeof setTimeout> | undefined
  const lost = () => {
    unsubscribe()
    onLost()
  }
  const onMute = () => {
    clearTimeout(muteTimer)
    muteTimer = setTimeout(lost, MIC_MUTE_GRACE_MS)
  }
  const onUnmute = () => clearTimeout(muteTimer)
  const unsubscribe = () => {
    clearTimeout(muteTimer)
    tracks.forEach((t) => {
      t.removeEventListener('ended', lost)
      t.removeEventListener('mute', onMute)
      t.removeEventListener('unmute', onUnmute)
    })
  }
  tracks.forEach((t) => {
    t.addEventListener('ended', lost)
    t.addEventListener('mute', onMute)
    t.addEventListener('unmute', onUnmute)
  })
  return unsubscribe
}

/**
 * Records from `openStream()` (default: the microphone). A stream passed in by the caller (`ownStream` false, e.g.
 * a captured tab used for several chunks) is left running.
 */
async function record(
  context: AudioContext,
  durationMs: number,
  signal?: AbortSignal,
  options: RecordOptions = {},
  openStream: () => Promise<MediaStream> = openMicrophone,
  ownStream = true,
) {
  let stream: MediaStream | undefined
  let capture: Capture | undefined
  let finished = false
  let stopWatching = () => {}
  const cleanup = () => {
    finished = true
    stopWatching()
    capture?.stop()
    if (ownStream) stream?.getTracks().forEach((t) => t.stop())
    context.onstatechange = null
    releaseContext(context)
  }

  acquireContext()
  try {
    stream = await openStream()
    if (signal?.aborted) throw abortError()
    const opened = stream

    // iOS can suspend/interrupt the context when the mic session starts (or on a phone call); resume it.
    const resume = () => {
      if (context.state !== 'running' && context.state !== 'closed') void context.resume().catch(() => {})
    }
    context.onstatechange = resume
    resume()

    const source = context.createMediaStreamSource(stream)
    const rate = context.sampleRate
    const targetFrames = Math.ceil((durationMs / 1000) * rate)
    const chunks: Float32Array[][] = []
    let frames = 0
    let startedAt = 0
    const { onSnapshot } = options
    const snapshotFrames = onSnapshot
      ? (options.snapshotAtMs ?? DEFAULT_SNAPSHOT_AT_MS)
          .filter((ms) => ms > 0 && ms < durationMs)
          .sort((a, b) => a - b)
          .map((ms) => Math.ceil((ms / 1000) * rate))
      : []
    let nextSnapshot = 0
    const takeSnapshot = () => {
      let due = false
      while (nextSnapshot < snapshotFrames.length && frames >= snapshotFrames[nextSnapshot]!) {
        nextSnapshot++
        due = true
      }
      if (!due || !onSnapshot || finished || signal?.aborted) return
      try {
        onSnapshot({ blob: encode(chunks, frames, rate), startedAt })
      } catch {
        // A failing listener must not break the recording.
      }
    }

    await new Promise<void>((resolve, reject) => {
      const done = (error?: unknown) => {
        clearTimeout(stall)
        stopWatching()
        signal?.removeEventListener('abort', onAbort)
        if (error) reject(error)
        else resolve()
      }
      const onAbort = () => done(abortError())
      signal?.addEventListener('abort', onAbort)
      // The system took the microphone (e.g. a phone call): give up rather than compete with the call.
      if (ownStream) stopWatching = watchMicrophoneLoss(opened, () => done(new MicError('interrupted')))
      const stall = setTimeout(
        () => (frames > 0 ? done() : done(new MicError('unsupported'))),
        durationMs + STALL_GRACE_MS,
      )

      startCapture(context, source, (chunk) => {
        const length = chunk[0]?.length ?? 0
        if (length === 0 || frames >= targetFrames) return
        // The first chunk's samples were captured `length` frames before it reached us.
        if (frames === 0) startedAt = performance.now() - (length / rate) * 1000
        chunks.push(chunk)
        frames += length
        if (frames >= targetFrames) done()
        else takeSnapshot()
      }).then(
        (c) => {
          if (finished) c.stop()
          else capture = c
        },
        () => done(new MicError('unsupported')),
      )
    })

    return { blob: encode(chunks, Math.min(frames, targetFrames), rate), startedAt }
  } finally {
    cleanup()
  }
}

/** The first `length` frames of the captured chunks as a 16 kHz mono 16-bit WAV. */
function encode(chunks: Float32Array[][], length: number, rate: number): Blob {
  const channelCount = chunks[0]?.length ?? 1
  const channels = Array.from({ length: channelCount }, (_, c) =>
    concat(
      chunks.map((chunk) => chunk[c] ?? chunk[0]!),
      length,
    ),
  )
  return encodeWav16(downsampleToMono(channels, rate, RECORD_SAMPLE_RATE), RECORD_SAMPLE_RATE)
}

function concat(parts: Float32Array[], length: number): Float32Array {
  const out = new Float32Array(length)
  let offset = 0
  for (const part of parts) {
    if (offset >= length) break
    out.set(part.subarray(0, length - offset), offset)
    offset += part.length
  }
  return out
}
