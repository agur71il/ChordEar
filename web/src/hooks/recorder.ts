import type { RecordFn } from '../api/types'

export class MicError extends Error {
  readonly kind: 'denied' | 'unsupported'
  constructor(kind: 'denied' | 'unsupported') {
    super(`microphone ${kind}`)
    this.kind = kind
  }
}

function pickMimeType(): string | undefined {
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
  return candidates.find((t) => MediaRecorder.isTypeSupported?.(t))
}

/** Records `durationMs` of microphone audio. Rejects with MicError or AbortError. */
export const recordMicrophone: RecordFn = async (durationMs, signal) => {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new MicError('unsupported')
  }

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
  } catch {
    throw new MicError('denied')
  }

  const mimeType = pickMimeType()
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
  const chunks: Blob[] = []

  return new Promise((resolve, reject) => {
    const stopTracks = () => stream.getTracks().forEach((t) => t.stop())
    let startedAt = 0

    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
    recorder.onstop = () => {
      stopTracks()
      if (signal?.aborted) reject(new DOMException('Aborted', 'AbortError'))
      else resolve({ blob: new Blob(chunks, { type: recorder.mimeType }), startedAt })
    }

    recorder.start()
    startedAt = performance.now()
    const timer = setTimeout(() => recorder.state !== 'inactive' && recorder.stop(), durationMs)
    signal?.addEventListener('abort', () => {
      clearTimeout(timer)
      if (recorder.state !== 'inactive') recorder.stop()
    })
  })
}
