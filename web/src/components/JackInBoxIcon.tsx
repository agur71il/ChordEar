/** A jack-in-the-box: a clown head on a spring pops out of an open box ("Surprise me"). */
export function JackInBoxIcon({ size = 30 }: { size?: number }) {
  return (
    <svg className="jack-icon" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
      <g className="jack-pop">
        <polyline
          points="16,22 12.5,20.5 19.5,19 12.5,17.5 19.5,16 16,14.5"
          fill="none"
          stroke="#c9c9c9"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M11.8 7.2 L16 0.9 L20.2 7.2 Z" fill="#2ec4b6" />
        <circle cx="16" cy="1.4" r="1.3" fill="#f2b632" />
        <circle cx="16" cy="10.2" r="4.6" fill="#ffe2c4" />
        <circle cx="13.2" cy="10.4" r="2" fill="#f2b632" opacity="0.9" />
        <circle cx="18.8" cy="10.4" r="2" fill="#f2b632" opacity="0.9" />
        <circle cx="14.4" cy="9.3" r="0.6" fill="#222" />
        <circle cx="17.6" cy="9.3" r="0.6" fill="#222" />
        <circle cx="16" cy="11" r="1.1" fill="#e0353d" />
        <path d="M14.2 12.6 Q16 14 17.8 12.6" fill="none" stroke="#c0282f" strokeWidth="0.7" strokeLinecap="round" />
      </g>
      <path d="M5 21.5 L9 17.5 L11 21.5 Z" fill="#8e1f25" />
      <rect x="5" y="21.5" width="22" height="9.5" rx="1.5" fill="#d9363e" />
      <rect x="5" y="21.5" width="22" height="2" fill="#b02a31" />
      <path d="M16 24.3 l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3z" fill="#f2b632" />
    </svg>
  )
}
