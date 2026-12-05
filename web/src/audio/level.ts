export interface WavLevel {
  seconds: number
  rms: number
  peak: number
}

/** Below this the clip is effectively silence (quiet room, muted or blocked mic). */
export const SILENT_RMS = 0.002

/** Duration and loudness of a 16-bit PCM WAV blob (what the recorder produces); null for anything else. */
export async function wavLevel(blob: Blob): Promise<WavLevel | null> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const ascii = (o: number) => String.fromCharCode(bytes[o]!, bytes[o + 1]!, bytes[o + 2]!, bytes[o + 3]!)
  if (bytes.length < 44 || ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const rate = view.getUint32(24, true)
  const channels = view.getUint16(22, true) || 1
  if (view.getUint16(34, true) !== 16 || !rate) return null
  const samples = Math.floor((bytes.length - 44) / 2)
  let sum = 0
  let peak = 0
  for (let i = 0; i < samples; i++) {
    const x = view.getInt16(44 + i * 2, true) / 32768
    sum += x * x
    peak = Math.max(peak, Math.abs(x))
  }
  return { seconds: samples / channels / rate, rms: samples ? Math.sqrt(sum / samples) : 0, peak }
}

export const isSilent = (level: WavLevel | null) => level !== null && level.rms < SILENT_RMS
