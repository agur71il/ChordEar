import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { pwaMock } from '../test/pwaRegisterMock'
import { useAppUpdate, type UpdateCheckResult } from '../appUpdate'
import { UpdateBanner } from './UpdateBanner'
import { UPDATE_CHECK_INTERVAL_MS, UpdateProvider } from './UpdateProvider'

function fakeRegistration(onUpdate: (r: { waiting: unknown; installing: unknown }) => void = () => {}) {
  const r = {
    waiting: null as unknown,
    installing: null as unknown,
    update: vi.fn(async () => onUpdate(r)),
  }
  return r
}

let lastCheck: UpdateCheckResult | undefined
function CheckButton() {
  const { check } = useAppUpdate()
  return (
    <button type="button" onClick={() => void check().then((r) => (lastCheck = r))}>
      check
    </button>
  )
}

function setup() {
  const reload = vi.fn()
  render(
    <UpdateProvider reload={reload}>
      <CheckButton />
      <UpdateBanner />
    </UpdateProvider>,
  )
  return { reload, user: userEvent.setup() }
}

const register = (r: ReturnType<typeof fakeRegistration>) =>
  act(() => pwaMock.options!.onRegisteredSW!('/sw.js', r as unknown as ServiceWorkerRegistration))

beforeEach(() => {
  lastCheck = undefined
  pwaMock.updateServiceWorker.mockClear()
})

afterEach(() => vi.useRealTimers())

describe('UpdateProvider', () => {
  it('shows the update banner when a new version is waiting, and updates on tap', async () => {
    const { user } = setup()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    act(() => pwaMock.setNeedRefresh!(true))
    const banner = screen.getByRole('status', { name: 'גרסה חדשה זמינה' })
    await user.click(screen.getByRole('button', { name: 'עדכן' }))
    expect(pwaMock.updateServiceWorker).toHaveBeenCalledWith(true)

    await user.click(screen.getByRole('button', { name: 'סגור' }))
    expect(banner).not.toBeInTheDocument()
  })

  it('checks for updates on start, every hour and when the app becomes visible', () => {
    vi.useFakeTimers()
    setup()
    const r = fakeRegistration()
    register(r)
    expect(r.update).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS)
    expect(r.update).toHaveBeenCalledTimes(2)

    document.dispatchEvent(new Event('visibilitychange'))
    expect(r.update).toHaveBeenCalledTimes(3)
  })

  it('"Check for updates" reports up to date, or shows the banner when a new version was found', async () => {
    const { user } = setup()
    let found = false
    const r = fakeRegistration((reg) => {
      if (found) reg.waiting = {}
    })
    register(r)

    await user.click(screen.getByRole('button', { name: 'check' }))
    await vi.waitFor(() => expect(lastCheck).toBe('up-to-date'))
    expect(screen.queryByRole('status')).not.toBeInTheDocument()

    found = true
    await user.click(screen.getByRole('button', { name: 'check' }))
    await vi.waitFor(() => expect(lastCheck).toBe('update-available'))
    expect(screen.getByRole('status', { name: 'גרסה חדשה זמינה' })).toBeInTheDocument()
  })

  it('"Check for updates" reports a failed check', async () => {
    const { user } = setup()
    const r = fakeRegistration()
    r.update.mockRejectedValue(new Error('offline'))
    register(r)
    await user.click(screen.getByRole('button', { name: 'check' }))
    await vi.waitFor(() => expect(lastCheck).toBe('error'))
  })

  it('"Check for updates" hard-reloads without a service worker', async () => {
    const { reload, user } = setup()
    await user.click(screen.getByRole('button', { name: 'check' }))
    await vi.waitFor(() => expect(lastCheck).toBe('reloading'))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
