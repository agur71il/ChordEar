import type { Page } from '@playwright/test'

export type MicMode = 'granted' | 'denied'

/**
 * Browser-side script replacing `navigator.mediaDevices.getUserMedia` with a fake microphone:
 * a 440Hz OscillatorNode routed into `createMediaStreamDestination()`. The result is a real
 * MediaStream, so it feeds MediaRecorder as well as AudioContext/AudioWorklet recorders, in both
 * Chromium and WebKit, without engine-specific fake-media launch flags.
 * Must be self-contained: Playwright serializes it into the page.
 */
function fakeMicScript(mode: MicMode) {
  const w = window as typeof window & { webkitAudioContext?: typeof AudioContext }
  const Ctx = w.AudioContext ?? w.webkitAudioContext

  const getUserMedia = async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
    if (mode === 'denied') throw new DOMException('Permission denied', 'NotAllowedError')
    if (!constraints?.audio || constraints.video) throw new DOMException('Fake mic only provides audio', 'NotSupportedError')
    if (!Ctx) throw new DOMException('Web Audio is unavailable', 'NotSupportedError')

    const ctx = new Ctx()
    const osc = ctx.createOscillator()
    osc.frequency.value = 440
    const gain = ctx.createGain()
    gain.gain.value = 0.2
    const dest = ctx.createMediaStreamDestination()
    osc.connect(gain).connect(dest)
    osc.start()
    // Autoplay policies may keep the context suspended; don't block forever on resume().
    await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 500))])

    const stream = dest.stream
    for (const track of stream.getTracks()) {
      const stop = track.stop.bind(track)
      track.stop = () => {
        stop()
        if (stream.getTracks().every((t) => t.readyState === 'ended')) void ctx.close().catch(() => {})
      }
    }
    return stream
  }

  if (navigator.mediaDevices) {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: getUserMedia, configurable: true, writable: true })
  } else {
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })
  }
}

/** Installs the fake microphone for every document the page loads. */
export async function installFakeMic(page: Page, mode: MicMode = 'granted') {
  await page.addInitScript(fakeMicScript, mode)
}

/** Whether the engine can produce a fake mic stream (e.g. Playwright's Windows WebKit lacks Web Audio). */
export const supportsFakeMic = (page: Page) =>
  page.evaluate(() => 'AudioContext' in window || 'webkitAudioContext' in window)
