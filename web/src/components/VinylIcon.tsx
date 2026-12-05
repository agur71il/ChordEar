/** A vinyl record (black disc, grooves, red label), for the background-playback button. */
export function VinylIcon() {
  return (
    <svg className="vinyl-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="11" fill="#111" stroke="#555" strokeWidth="0.8" />
      <circle cx="12" cy="12" r="8.6" fill="none" stroke="#3a3a3a" strokeWidth="0.6" />
      <circle cx="12" cy="12" r="6.8" fill="none" stroke="#3a3a3a" strokeWidth="0.6" />
      <path d="M5.5 7.5 A8 8 0 0 1 9 4.6" fill="none" stroke="#888" strokeWidth="0.9" strokeLinecap="round" />
      <circle cx="12" cy="12" r="4" fill="#d9363e" />
      <circle cx="12" cy="12" r="1" fill="#111" />
    </svg>
  )
}
