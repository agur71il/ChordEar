/** A tuning fork with sound waves, for the guitar tuner. */
export function TuningForkIcon({ size = 26 }: { size?: number }) {
  return (
    <svg className="fork-icon" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
      <path
        d="M12 3 v11 a4 4 0 0 0 8 0 V3"
        fill="none"
        stroke="#d9d9d9"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path d="M16 18 v11" stroke="#d9d9d9" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="16" cy="29" r="1.8" fill="#d9d9d9" />
      <g className="fork-waves" fill="none" stroke="#2ec4b6" strokeWidth="1.6" strokeLinecap="round">
        <path d="M7.5 6.5 a6 6 0 0 0 0 7" />
        <path d="M4.5 4.5 a9.5 9.5 0 0 0 0 11" />
        <path d="M24.5 6.5 a6 6 0 0 1 0 7" />
        <path d="M27.5 4.5 a9.5 9.5 0 0 1 0 11" />
      </g>
    </svg>
  )
}
