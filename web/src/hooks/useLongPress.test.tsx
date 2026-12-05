import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { useLongPress } from './useLongPress'

function Lines({ onLongPress, onClick }: { onLongPress: (id: number) => void; onClick?: () => void }) {
  const { bind, pressing } = useLongPress(onLongPress)
  return (
    <ul>
      {[0, 1].map((i) => (
        <li key={i} data-testid={`line-${i}`} data-pressing={pressing === i} {...bind(i)}>
          <button type="button" onClick={onClick}>
            chord {i}
          </button>
        </li>
      ))}
    </ul>
  )
}

const down = (el: Element, x = 10, y = 10) => fireEvent.pointerDown(el, { pointerId: 1, clientX: x, clientY: y, button: 0, isPrimary: true })

describe('useLongPress', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('fires after holding for 600 ms and shows the pressed state meanwhile', () => {
    const onLongPress = vi.fn()
    render(<Lines onLongPress={onLongPress} />)
    const line = screen.getByTestId('line-1')
    down(line)
    expect(line).toHaveAttribute('data-pressing', 'true')
    act(() => vi.advanceTimersByTime(599))
    expect(onLongPress).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(1))
    expect(onLongPress).toHaveBeenCalledExactlyOnceWith(1)
    expect(line).toHaveAttribute('data-pressing', 'false')
  })

  it('does nothing on a short press', () => {
    const onLongPress = vi.fn()
    render(<Lines onLongPress={onLongPress} />)
    const line = screen.getByTestId('line-0')
    down(line)
    act(() => vi.advanceTimersByTime(300))
    fireEvent.pointerUp(line, { pointerId: 1 })
    act(() => vi.advanceTimersByTime(1000))
    expect(onLongPress).not.toHaveBeenCalled()
    expect(line).toHaveAttribute('data-pressing', 'false')
  })

  it('cancels when the pointer moves more than 10px, but tolerates jitter', () => {
    const onLongPress = vi.fn()
    render(<Lines onLongPress={onLongPress} />)
    const line = screen.getByTestId('line-0')
    down(line, 100, 100)
    fireEvent.pointerMove(line, { pointerId: 1, clientX: 105, clientY: 106 })
    act(() => vi.advanceTimersByTime(600))
    expect(onLongPress).toHaveBeenCalledTimes(1)

    down(line, 100, 100)
    fireEvent.pointerMove(line, { pointerId: 1, clientX: 100, clientY: 112 })
    act(() => vi.advanceTimersByTime(1000))
    expect(onLongPress).toHaveBeenCalledTimes(1)
  })

  it('cancels when the browser takes over the gesture (scrolling)', () => {
    const onLongPress = vi.fn()
    render(<Lines onLongPress={onLongPress} />)
    const line = screen.getByTestId('line-0')
    down(line)
    fireEvent.pointerCancel(line, { pointerId: 1 })
    act(() => vi.advanceTimersByTime(1000))
    expect(onLongPress).not.toHaveBeenCalled()
  })

  it('ignores secondary mouse buttons', () => {
    const onLongPress = vi.fn()
    render(<Lines onLongPress={onLongPress} />)
    fireEvent.pointerDown(screen.getByTestId('line-0'), { pointerId: 1, button: 2 })
    act(() => vi.advanceTimersByTime(1000))
    expect(onLongPress).not.toHaveBeenCalled()
  })

  it('swallows the click that ends a long press but not later taps', () => {
    const onClick = vi.fn()
    render(<Lines onLongPress={() => {}} onClick={onClick} />)
    const chord = screen.getByRole('button', { name: 'chord 0' })
    down(chord)
    act(() => vi.advanceTimersByTime(600))
    fireEvent.pointerUp(chord, { pointerId: 1 })
    fireEvent.click(chord)
    expect(onClick).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(10))
    down(chord)
    fireEvent.pointerUp(chord, { pointerId: 1 })
    fireEvent.click(chord)
    expect(onClick).toHaveBeenCalledTimes(1)
  })
})
