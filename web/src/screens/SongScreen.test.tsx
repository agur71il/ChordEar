import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { SyncClock } from '@chordear/core'
import { SongScreen } from './SongScreen'
import { demoSong } from '../api/demo'
import { saveBlockedSites } from '../siteStatus'

let t = 0
const now = () => t

function renderSong(position = 0) {
  const clock = new SyncClock(now)
  clock.anchor(position)
  render(<SongScreen song={demoSong} clock={clock} />)
  return clock
}

const openKeyCapo = () => fireEvent.click(screen.getByRole('button', { name: /^טון / }))

const chordsOfLine = (index: number) =>
  Array.from(screen.getAllByRole('listitem')[index]!.querySelectorAll('bdi')).map((b) => b.textContent)

describe('SongScreen', () => {
  beforeEach(() => {
    t = 0
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('renders chords above lyrics in an RTL list with LTR chord names', () => {
    renderSong()
    expect(screen.getByRole('list')).toHaveAttribute('dir', 'rtl')
    expect(chordsOfLine(0)).toEqual(['Am', 'F'])
    expect(screen.getAllByRole('listitem')[0]!.querySelector('bdi')).toHaveAttribute('dir', 'ltr')
  })

  it.each([
    { lang: 'en', text: 'שורה בעברית לצורך בדיקה', dir: 'rtl' },
    { lang: 'he', text: 'An English line for this test', dir: 'ltr' },
    { lang: 'en', text: 'שורה בעברית עם המילה rock לצורך בדיקה', dir: 'rtl' },
  ] as const)('uses displayed words ($dir), not cached language ($lang), for lyrics direction', ({ lang, text, dir }) => {
    const song = {
      ...demoSong,
      title: 'Cached song',
      artist: 'Cached artist',
      lang,
      lines: [{ timeMs: 0, text: 'Outdated lyric text', matched: true, segments: [{ chord: 'G/B', text }] }],
    }
    render(<SongScreen song={song} clock={new SyncClock(now)} />)

    expect(screen.getByRole('list')).toHaveAttribute('dir', dir)
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'G/B' }).querySelector('bdi')).toHaveAttribute('dir', 'ltr')
  })

  it('uses the chorus chords for the repeated chorus line', () => {
    renderSong()
    expect(chordsOfLine(4)).toEqual(['C', 'G/B'])
    expect(chordsOfLine(6)).toEqual(['C', 'G/B'])
  })

  it('transposes all chords and shows the new key', () => {
    renderSong()
    openKeyCapo()
    fireEvent.click(screen.getByRole('button', { name: 'העלה טון' }))
    fireEvent.click(screen.getByRole('button', { name: 'העלה טון' }))
    expect(chordsOfLine(0)).toEqual(['Bm', 'G'])
    expect(chordsOfLine(4)).toEqual(['D', 'A/C#'])
    expect(within(screen.getByRole('status', { name: 'טון' })).getByText('Bm')).toBeInTheDocument()
  })

  it('applies capo shapes and clamps capo at 0', () => {
    renderSong()
    openKeyCapo()
    fireEvent.click(screen.getByRole('button', { name: 'הורד קאפו' }))
    expect(screen.getByRole('status', { name: 'קאפו' })).toHaveTextContent('0')
    fireEvent.click(screen.getByRole('button', { name: 'העלה קאפו' }))
    fireEvent.click(screen.getByRole('button', { name: 'העלה קאפו' }))
    expect(chordsOfLine(0)).toEqual(['Gm', 'Eb'])
  })

  it('moves the highlight as the song plays and dims past lines', () => {
    renderSong(2_500)
    const items = () => screen.getAllByRole('listitem')
    expect(items()[0]).toHaveAttribute('aria-current', 'true')

    act(() => {
      t = 4_000 // 2.5s + 4s = 6.5s -> second line
      vi.advanceTimersByTime(200)
    })
    expect(items()[1]).toHaveAttribute('aria-current', 'true')
    expect(items()[0]).toHaveClass('past')
    expect(items()[2]).not.toHaveClass('past')
  })

  it('pauses and resumes the clock', () => {
    const clock = renderSong(1_000)
    fireEvent.click(screen.getByRole('button', { name: 'השהה' }))
    expect(clock.isRunning).toBe(false)
    expect(screen.getByText('מושהה')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'נגן' }))
    expect(clock.isRunning).toBe(true)
  })

  it('opens a diagram for the displayed chord and closes it with Escape', () => {
    renderSong()
    openKeyCapo()
    fireEvent.click(screen.getByRole('button', { name: 'העלה קאפו' }))
    fireEvent.click(screen.getByRole('button', { name: 'העלה קאפו' })) // Am -> Gm shape
    fireEvent.click(within(screen.getAllByRole('listitem')[0]!).getByRole('button', { name: 'Gm' }))

    const dialog = screen.getByRole('dialog', { name: 'אקורד Gm' })
    expect(within(dialog).getByRole('img', { name: 'אקורד Gm' })).toBeInTheDocument()
    expect(dialog.querySelector('.barre')).not.toBeNull()
    expect(within(dialog).getByRole('button', { name: 'סגור' })).toHaveFocus()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows "no diagram" for unknown chords and closes from the button', () => {
    const song = {
      ...demoSong,
      lines: [{ timeMs: 0, text: 'x', matched: true, segments: [{ chord: 'Cdim', text: 'x' }] }],
    }
    render(<SongScreen song={song} clock={new SyncClock(now)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Cdim' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('אין תרשים לאקורד הזה')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'סגור' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('switches the chord source from the ⋮ menu', () => {
    const onChangeSource = vi.fn()
    const song = { ...demoSong, sources: { chords: 'tab4u' } }
    render(<SongScreen song={song} clock={new SyncClock(now)} onChangeSource={onChangeSource} />)

    const menuButton = screen.getByRole('button', { name: 'אפשרויות נוספות' })
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(menuButton)
    const menu = screen.getByRole('menu', { name: 'מקור האקורדים' })
    const items = within(menu).getAllByRole('menuitemradio')
    expect(items.map((i) => i.textContent)).toEqual(['Tab4U', 'Nagnu', 'Ultimate Guitar', 'E-Chords', 'Tavim Lekulam', 'Unichord', 'Tabs4Acoustic'])
    expect(within(menu).getByRole('menuitemradio', { name: 'Tab4U' })).toHaveAttribute('aria-checked', 'true')

    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Ultimate Guitar' }))
    expect(onChangeSource).toHaveBeenCalledWith('ultimate-guitar')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('marks the chord sites the server is not asking now with a red dot', () => {
    saveBlockedSites(['unichord', 'nagnu'])
    render(<SongScreen song={demoSong} clock={new SyncClock(now)} onChangeSource={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'אפשרויות נוספות' }))
    const menu = screen.getByRole('menu', { name: 'מקור האקורדים' })
    const unichord = within(menu).getByRole('menuitemradio', { name: /^Unichord/ })
    expect(unichord).toHaveTextContent('Unichord (לא זמין כרגע: האתר חוסם את השרת שלנו)')
    expect(unichord.querySelector('.source-dot')).not.toBeNull()
    expect(within(menu).getByRole('menuitemradio', { name: 'Tab4U' }).querySelector('.source-dot')).toBeNull()
    expect(menu.querySelectorAll('.source-dot')).toHaveLength(2)
    saveBlockedSites([])
  })

  it('closes the ⋮ menu on a tap outside it', () => {
    render(<SongScreen song={demoSong} clock={new SyncClock(now)} onChangeSource={() => {}} />)
    const menuButton = screen.getByRole('button', { name: 'אפשרויות נוספות' })
    fireEvent.click(menuButton)
    fireEvent.pointerDown(screen.getByRole('menu'))
    expect(screen.getByRole('menu')).toBeInTheDocument()

    fireEvent.pointerDown(screen.getByRole('list'))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows a note when the song has no chords', () => {
    const song = {
      ...demoSong,
      lines: demoSong.lines.map((l) => ({ ...l, segments: [{ text: l.text }] })),
    }
    render(<SongScreen song={song} clock={new SyncClock(now)} />)
    expect(screen.getByText('לא נמצאו אקורדים לשיר הזה.')).toBeInTheDocument()
  })

  it('does not show the no-chords note when chords exist', () => {
    renderSong()
    expect(screen.queryByText('לא נמצאו אקורדים לשיר הזה.')).not.toBeInTheDocument()
  })

  it('keeps key/capo in a popover whose button shows the current state', () => {
    renderSong()
    expect(screen.queryByRole('button', { name: 'העלה טון' })).not.toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: 'טון Am, קאפו 0' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    // Capo is shown – and labelled – even at 0.
    expect(toggle.querySelector('.capo-badge')).toHaveTextContent('קאפו 0')
    // A small triangle on top marks it as something that opens (and flips when open).
    expect(toggle.querySelector('.keycapo-caret')).toHaveTextContent('▲')

    fireEvent.click(toggle)
    const popover = screen.getByRole('dialog', { name: 'טון וקאפו' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle.querySelector('.keycapo-caret')).toHaveTextContent('▼')
    fireEvent.click(within(popover).getByRole('button', { name: 'העלה קאפו' }))
    fireEvent.click(within(popover).getByRole('button', { name: 'העלה קאפו' }))
    fireEvent.click(within(popover).getByRole('button', { name: 'הורד טון' }))
    const label = screen.getByRole('button', { name: 'טון Abm, קאפו 2' })
    expect(label.querySelector('.keycapo-value')).toHaveAttribute('dir', 'ltr')
    expect(label.querySelector('.keycapo-value')).toHaveTextContent('Abm')
    expect(label.querySelector('.capo-badge')).toHaveTextContent('קאפו 2')

    // Stays open while the song plays.
    act(() => {
      t = 10_000
      vi.advanceTimersByTime(500)
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'השהה' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    fireEvent.click(screen.getAllByRole('listitem')[3]!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    fireEvent.click(toggle)
    fireEvent.click(screen.getByRole('button', { name: 'סגור' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('changes the text size from the popover', () => {
    renderSong()
    openKeyCapo()
    fireEvent.click(screen.getByRole('button', { name: 'טקסט גדול יותר' }))
    expect(screen.getByRole('list')).toHaveStyle({ fontSize: '22px' })
  })

  describe('long press on a line', () => {
    const hold = (el: Element, ms: number) => {
      fireEvent.pointerDown(el, { pointerId: 1, button: 0, isPrimary: true, clientX: 5, clientY: 5 })
      act(() => vi.advanceTimersByTime(ms))
      fireEvent.pointerUp(el, { pointerId: 1 })
    }

    it('seeks to the line, resumes playback and confirms with a toast', () => {
      const vibrate = vi.fn()
      Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true })
      const clock = new SyncClock(now)
      clock.seek(0) // paused at 0:00, like a searched song
      render(<SongScreen song={demoSong} clock={clock} />)
      const line = screen.getAllByRole('listitem')[3]!

      fireEvent.pointerDown(line, { pointerId: 1, button: 0, isPrimary: true, clientX: 5, clientY: 5 })
      act(() => vi.advanceTimersByTime(300))
      expect(line).toHaveClass('holding')
      act(() => vi.advanceTimersByTime(300))
      fireEvent.pointerUp(line, { pointerId: 1 })

      expect(clock.position()).toBe(demoSong.lines[3]!.timeMs)
      expect(clock.isRunning).toBe(true)
      expect(vibrate).toHaveBeenCalled()
      expect(screen.getByText('סונכרן לשורה זו')).toHaveAttribute('role', 'status')
      act(() => vi.advanceTimersByTime(200))
      expect(line).toHaveAttribute('aria-current', 'true')
      expect(screen.getByRole('button', { name: 'השהה' })).toBeInTheDocument()

      act(() => vi.advanceTimersByTime(2_000))
      expect(screen.queryByText('סונכרן לשורה זו')).not.toBeInTheDocument()
      Reflect.deleteProperty(navigator, 'vibrate')
    })

    it('ignores a simple tap; a tapped chord still opens its diagram', () => {
      const clock = renderSong(1_000)
      const line = screen.getAllByRole('listitem')[3]!
      hold(line, 150)
      expect(clock.position()).toBe(1_000)

      const chord = within(screen.getAllByRole('listitem')[0]!).getByRole('button', { name: 'Am' })
      hold(chord, 100)
      fireEvent.click(chord)
      expect(screen.getByRole('dialog', { name: 'אקורד Am' })).toBeInTheDocument()
      expect(clock.position()).toBe(1_000)
    })

    it('does not open the chord diagram after a long press on a chord', () => {
      const clock = renderSong()
      const chord = within(screen.getAllByRole('listitem')[2]!).getAllByRole('button')[0]!
      hold(chord, 600)
      fireEvent.click(chord)
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(clock.position()).toBe(demoSong.lines[2]!.timeMs)
    })

    it('syncs with Shift+Enter from the keyboard', () => {
      const clock = renderSong()
      const line = screen.getAllByRole('listitem')[4]!
      expect(line).toHaveAttribute('tabindex', '0')
      expect(line).toHaveAttribute('aria-description', expect.stringContaining('Shift+Enter'))
      fireEvent.keyDown(line, { key: 'Enter' })
      expect(clock.position()).toBe(0)
      fireEvent.keyDown(line, { key: 'Enter', shiftKey: true })
      expect(clock.position()).toBe(demoSong.lines[4]!.timeMs)
    })
  })

  describe('follow mode', () => {
    const scrollIntoView = vi.fn()
    beforeEach(() => {
      scrollIntoView.mockClear()
      Element.prototype.scrollIntoView = scrollIntoView
    })
    afterEach(() => Reflect.deleteProperty(Element.prototype, 'scrollIntoView'))

    const pill = () => screen.queryByRole('button', { name: 'חזרה לשורה הנוכחית' })
    const advance = (ms: number) =>
      act(() => {
        t += ms
        vi.advanceTimersByTime(ms)
      })
    const userScroll = (gesture: () => void = () => fireEvent.wheel(window)) => {
      gesture()
      fireEvent.scroll(window)
      advance(300)
    }
    /** Places the current line at `y` (viewport px) for the "is it in the middle" check. */
    const placeCurrentLine = (y: number) => {
      const li = screen.getAllByRole('listitem').find((el) => el.getAttribute('aria-current') === 'true')!
      vi.spyOn(li, 'getBoundingClientRect').mockReturnValue({ top: y, bottom: y + 40 } as DOMRect)
    }

    it('stops re-centering after a user scroll; the highlight keeps moving', () => {
      renderSong(2_500)
      expect(scrollIntoView).toHaveBeenCalled()
      expect(pill()).not.toBeInTheDocument()
      placeCurrentLine(-200)
      userScroll()
      expect(pill()).toBeInTheDocument()

      scrollIntoView.mockClear()
      advance(4_000)
      expect(screen.getAllByRole('listitem')[1]).toHaveAttribute('aria-current', 'true')
      expect(scrollIntoView).not.toHaveBeenCalled()
    })

    it.each([
      ['touch drag', () => fireEvent.touchMove(window)],
      ['PageDown', () => fireEvent.keyDown(document.body, { key: 'PageDown' })],
    ])('treats a %s scroll as the user’s', (_, gesture) => {
      renderSong(2_500)
      userScroll(gesture)
      expect(pill()).toBeInTheDocument()
    })

    it('ignores programmatic scrolls and stale gestures', () => {
      renderSong(2_500)
      fireEvent.scroll(window)
      fireEvent.click(screen.getByRole('button', { name: 'השהה' }))
      fireEvent.scroll(window)
      fireEvent.keyDown(document.body, { key: 'a' })
      fireEvent.scroll(window)
      fireEvent.wheel(window)
      advance(1_000)
      fireEvent.scroll(window)
      expect(pill()).not.toBeInTheDocument()
    })

    it('the pill re-centers the current line and follows again', () => {
      renderSong(2_500)
      placeCurrentLine(-200)
      userScroll()
      scrollIntoView.mockClear()
      fireEvent.click(pill()!)
      expect(pill()).not.toBeInTheDocument()
      expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }))
      // The smooth scroll that follows (even right after the wheel) doesn't turn follow off again.
      fireEvent.scroll(window)
      advance(300)
      expect(pill()).not.toBeInTheDocument()
      scrollIntoView.mockClear()
      advance(4_000)
      expect(scrollIntoView).toHaveBeenCalled()
    })

    it('a long press on a line syncs and follows again', () => {
      renderSong(2_500)
      userScroll()
      expect(pill()).toBeInTheDocument()
      const line = screen.getAllByRole('listitem')[3]!
      fireEvent.pointerDown(line, { pointerId: 1, button: 0, isPrimary: true, clientX: 5, clientY: 5 })
      advance(600)
      fireEvent.pointerUp(line, { pointerId: 1 })
      advance(2_100) // toast gone
      expect(line).toHaveAttribute('aria-current', 'true')
      expect(pill()).not.toBeInTheDocument()
    })

    it('resumes when the user scrolls the current line back into the middle', () => {
      renderSong(2_500)
      placeCurrentLine(400) // jsdom: header/footer have no size, so the middle is 192–576px of 768px
      userScroll()
      expect(pill()).toBeInTheDocument() // a small scroll that keeps the line in the middle doesn't resume
      placeCurrentLine(-300)
      userScroll()
      expect(pill()).toBeInTheDocument()
      placeCurrentLine(350)
      userScroll()
      expect(pill()).not.toBeInTheDocument()
    })
  })

  it('toggles the favorite heart', () => {
    const onToggleFavorite = vi.fn()
    const { rerender } = render(
      <SongScreen song={demoSong} clock={new SyncClock(now)} onToggleFavorite={onToggleFavorite} />,
    )
    const heart = screen.getByRole('button', { name: 'שמור במועדפים' })
    expect(heart).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(heart)
    expect(onToggleFavorite).toHaveBeenCalledTimes(1)
    rerender(
      <SongScreen
        song={demoSong}
        clock={new SyncClock(now)}
       
        favorite
        onToggleFavorite={onToggleFavorite}
      />,
    )
    expect(screen.getByRole('button', { name: 'שמור במועדפים' })).toHaveAttribute('aria-pressed', 'true')
  })

})

describe('SongScreen rating', () => {
  it('opens the rating sheet from the ⋮ menu and reports the screen state', () => {
    t = 0
    const clock = new SyncClock(now)
    clock.anchor(1_000)
    const onRate = vi.fn()
    render(<SongScreen song={demoSong} clock={clock} onRate={onRate} />)
    // Shift+Enter on line 3 (starts at 10s) while at 1s: a long-press re-sync 9s ahead.
    fireEvent.keyDown(screen.getAllByRole('listitem')[2]!, { key: 'Enter', shiftKey: true })
    fireEvent.click(screen.getByRole('button', { name: /^טון / }))
    fireEvent.click(screen.getByRole('button', { name: 'העלה טון' }))

    fireEvent.click(screen.getByRole('button', { name: 'אפשרויות נוספות' }))
    expect(screen.queryByRole('menuitemradio')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('menuitem', { name: /דרג/ }))
    const dialog = screen.getByRole('dialog', { name: 'דרג את איכות השיר' })
    fireEvent.click(within(within(dialog).getByRole('radiogroup', { name: 'אקורדים' })).getByRole('radio', { name: '2 מתוך 5' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'שלח' }))

    expect(onRate).toHaveBeenCalledWith(
      { ratings: { chords: 2 }, comment: '' },
      expect.objectContaining({ paused: false, transpose: 1, capo: 0, fontSize: 20, longPressResyncs: [{ driftMs: 9_000 }] }),
    )
    expect(screen.queryByRole('dialog', { name: 'דרג את איכות השיר' })).not.toBeInTheDocument()
    expect(screen.getByText('תודה על המשוב!')).toBeInTheDocument()
  })
})
