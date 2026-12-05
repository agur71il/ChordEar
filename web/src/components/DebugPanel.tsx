import { useDebugEntries } from '../debug'

/** Shown only in debug mode: lets you hear exactly what the microphone recorded and what the server answered. */
export function DebugPanel() {
  const entries = useDebugEntries()
  return (
    <section className="debug-panel" dir="ltr" aria-label="Debug">
      <h2>Debug – last recordings</h2>
      {entries.length === 0 && <p>No recordings yet. Tap 🎤.</p>}
      <ol>
        {entries.map((e) => (
          <li key={e.url}>
            <div>
              {e.at.toLocaleTimeString()} · {e.seconds?.toFixed(1) ?? '?'}s · rms {e.rms?.toFixed(4) ?? '?'} · peak{' '}
              {e.peak?.toFixed(3) ?? '?'}
            </div>
            <div className="debug-result">{e.result}</div>
            <audio controls src={e.url} preload="metadata" />
          </li>
        ))}
      </ol>
      <p className="debug-help">
        rms &lt; 0.002 = silence · typical music 0.01–0.2 · turn off with <code>?debug=0</code>
      </p>
    </section>
  )
}
