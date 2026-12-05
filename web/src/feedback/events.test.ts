import { beforeEach, describe, expect, it } from 'vitest'
import { EVENTS_KEY, recentEvents, recordEvent } from './events'

describe('recordEvent', () => {
  beforeEach(() => localStorage.removeItem(EVENTS_KEY))

  it('keeps the last 20 events with compact timestamps', () => {
    for (let i = 0; i < 25; i++) recordEvent('listen', { n: i }, 1_000_000 + i * 1000)
    const events = recentEvents()
    expect(events).toHaveLength(20)
    expect(events[0]).toEqual({ t: 1005, type: 'listen', n: 5 })
    expect(events.at(-1)).toEqual({ t: 1024, type: 'listen', n: 24 })
  })

  it('drops undefined values and invalid keys and caps long text', () => {
    recordEvent('open', { title: 'x'.repeat(300), skip: undefined, 'bad.key': 1 })
    const [event] = recentEvents()
    expect(event!.title).toHaveLength(120)
    expect(event).not.toHaveProperty('skip')
    expect(event).not.toHaveProperty('bad.key')
  })

  it('survives corrupt storage', () => {
    localStorage.setItem(EVENTS_KEY, '{not json')
    expect(recentEvents()).toEqual([])
    recordEvent('song')
    expect(recentEvents()).toHaveLength(1)
  })
})
