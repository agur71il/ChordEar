/** A warning triangle with "!", for "report a problem" (SVG: cheaper to draw than a color emoji). */
export function WarningIcon() {
  return (
    <svg className="warning-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
      <path d="M12 2.5 L22.5 20.5 H1.5 Z" fill="#f2b632" stroke="#f2b632" strokeWidth="1.5" strokeLinejoin="round" />
      <rect x="10.9" y="8.5" width="2.2" height="6.8" rx="1.1" fill="#1a1a1a" />
      <circle cx="12" cy="17.6" r="1.3" fill="#1a1a1a" />
    </svg>
  )
}
