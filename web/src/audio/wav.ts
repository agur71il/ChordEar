/**
 * Mixes channels to mono and resamples to `outRate`. Downsampling averages each output sample's window of input
 * samples (a box low-pass filter), which works for non-integer ratios such as 44100→16000; upsampling interpolates
 * linearly.
 */
export function downsampleToMono(channels: Float32Array[], inRate: number, outRate = 16_000): Float32Array {
  const length = channels.length === 0 ? 0 : Math.min(...channels.map((c) => c.length))
  const mono = new Float32Array(length)
  for (const channel of channels) {
    for (let i = 0; i < length; i++) mono[i]! += channel[i]! / channels.length
  }
  if (inRate === outRate || length === 0) return mono

  const ratio = inRate / outRate
  const out = new Float32Array(Math.floor(length / ratio))
  if (ratio < 1) {
    for (let i = 0; i < out.length; i++) {
      const pos = i * ratio
      const left = Math.floor(pos)
      const right = Math.min(left + 1, length - 1)
      out[i] = mono[left]! + (mono[right]! - mono[left]!) * (pos - left)
    }
    return out
  }
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio)
    const end = Math.min(length, Math.floor((i + 1) * ratio))
    let sum = 0
    for (let j = start; j < end; j++) sum += mono[j]!
    out[i] = sum / (end - start)
  }
  return out
}

/** 16-bit PCM little-endian mono WAV. Samples are clipped to [-1, 1]. */
export function encodeWav16(samples: Float32Array, rate: number): Blob {
  const dataBytes = samples.length * 2
  const view = new DataView(new ArrayBuffer(44 + dataBytes))
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, dataBytes, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([view.buffer], { type: 'audio/wav' })
}
