// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const host = vi.hoisted(() => ({
  call: vi.fn(),
  start: vi.fn(),
  dismiss: vi.fn(),
  seen: vi.fn(),
  changed: null as (() => void) | null
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: host.call }))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: (listener: () => void) => {
    host.changed = listener
    return () => {}
  }
}))
vi.mock('@/components/bots/bot-up-next-actions', () => ({
  startSuggestion: host.start,
  dismissSuggestion: host.dismiss
}))
vi.mock('@/lib/bot-up-next-unseen', () => ({ markBotUpNextSeen: host.seen }))
vi.mock('@/components/bots/BotAvatar', () => ({ BotAvatar: () => null }))

import { PelagoEmployeeSuggestions } from './PelagoEmployeeSuggestions'

const bot = (id: string, name: string): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the list reads only these fields.
  ({ id, name, hostId: LOCAL_EXECUTION_HOST_ID }) as Bot
const ada = bot('ada', 'Ada')
const ben = bot('ben', 'Ben')
const suggestion = (id: string, createdAt: number) => ({
  id,
  title: `Do ${id}`,
  why: `Because of ${id}`,
  ask: `Please do ${id}`,
  createdAt
})

function show(bots: readonly Bot[], offline = false) {
  return render(
    <PelagoEmployeeSuggestions hostId={LOCAL_EXECUTION_HOST_ID} bots={bots} offline={offline} />
  )
}

describe('suggestions of employees', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    host.call.mockResolvedValue({
      suggestions: {
        ada: [suggestion('one', 10), suggestion('two', 30)],
        ben: [suggestion('three', 20), suggestion('four', 5)],
        gone: [suggestion('five', 99)]
      }
    })
  })
  afterEach(cleanup)

  it('lists the newest first with who suggests them, and starts or drops one', async () => {
    show([ada, ben])
    await screen.findByText('Do two')
    expect(screen.getAllByText(/^Do /).map((title) => title.textContent)).toEqual([
      'Do two',
      'Do three',
      'Do one'
    ])
    expect(screen.getAllByText(/Ada/).map((name) => name.textContent)).toEqual(['Ada \u00b7 ', 'Ada \u00b7 '])
    fireEvent.click(screen.getByRole('button', { name: 'Show all 4' }))
    expect(screen.getByText('Do four')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Start' })[1]!)
    expect(host.start).toHaveBeenCalledWith(ben, 'three')
    fireEvent.click(screen.getAllByRole('button', { name: 'Dismiss' })[0]!)
    expect(host.dismiss).toHaveBeenCalledWith(ada, 'two')
    expect(host.seen).toHaveBeenCalledWith({ hostId: LOCAL_EXECUTION_HOST_ID, id: 'ada' })
  })

  it("leaves the name out of one employee's own list, and follows changes", async () => {
    show([ada])
    await screen.findByText('Do two')
    expect(screen.queryByText(/Ada/)).toBeNull()
    expect(screen.queryByText('Do three')).toBeNull()
    host.call.mockResolvedValue({ suggestions: {} })
    act(() => host.changed?.())
    await waitFor(() => expect(screen.queryByText('Do two')).toBeNull())
  })

  it('shows nothing without suggestions, offline, or from a host that has no such list', async () => {
    host.call.mockRejectedValue(new Error('method_not_found'))
    const { container } = show([ada, ben])
    await waitFor(() => expect(host.call).toHaveBeenCalled())
    expect(container.textContent).toBe('')
    host.call.mockClear()
    show([ada], true)
    expect(host.call).not.toHaveBeenCalled()
  })
})
