/** Header icons: a speech bubble for "comments & suggestions" and a question mark for "help". */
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

/** "Help": a plain question mark (no bubble). */
export function HelpIcon() {
  return (
    <svg className="help-icon-mark" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path
        d="M8.2 8.4a3.8 3.8 0 1 1 5.6 3.4c-1.1.6-1.8 1.4-1.8 2.6v.6"
        fill="none"
        stroke="#2ec4b6"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="19.4" r="1.7" fill="#2ec4b6" />
    </svg>
  )
}
