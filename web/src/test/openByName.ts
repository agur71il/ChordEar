import { screen } from '@testing-library/react'
import type userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import type { Api, SearchResult } from '../api/types'

/** A search that lists exactly the typed song (no artist), for opening songs by name in App tests. */
export const echoSearch = () =>
  vi.fn<NonNullable<Api['search']>>(async (q) => {
    const title = q.title ?? q.query ?? ''
    return [{ id: `r:${title}`, title, artist: q.artist ?? '', lang: /[\u0590-\u05FF]/.test(title) ? 'he' : 'en', source: 'itunes' } satisfies SearchResult]
  })

/** Home → "Find a song" → type the song → open the first result. */
export async function openByName(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(screen.getByRole('button', { name: 'חיפוש ידני' }))
  await user.type(screen.getByRole('searchbox', { name: 'שיר או זמר' }), `${title}{Enter}`)
  const list = await screen.findByRole('list')
  await user.click(list.querySelector('button')!)
}
