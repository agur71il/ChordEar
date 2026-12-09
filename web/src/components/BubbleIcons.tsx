/** Header icons: speech bubbles for "comments & suggestions" and "help". */
export function ChatIcon() {
  return (
    <svg className="bubble-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        d="M4 4.5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8.5L6.5 21v-3.5H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z"
        fill="#e9e4f5"
        stroke="#b9acd9"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="11" r="1.3" fill="#6b5a99" />
      <circle cx="12" cy="11" r="1.3" fill="#6b5a99" />
      <circle cx="16" cy="11" r="1.3" fill="#6b5a99" />
    </svg>
  )
}

export function HelpIcon() {
  return (
    <svg className="bubble-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        d="M4 4.5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8.5L6.5 21v-3.5H4a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2z"
        fill="#2ec4b6"
        stroke="#1f9e93"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M9.6 9.2a2.5 2.5 0 1 1 3.4 2.3c-.7.3-1 .8-1 1.4v.4"
        fill="none"
        stroke="#062b28"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <circle cx="12" cy="15.6" r="1.1" fill="#062b28" />
    </svg>
  )
}
