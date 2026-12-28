// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { ZtcEventsPanel } from './ZtcEventsPanel'
import { emitZtcEvent } from './ztc-events-client'

const refresh = vi.hoisted(() => vi.fn())
vi.mock('./ztc-events-client', () => ({
  useZtcEventsData: () => ({
    rules: [],
    events: Array.from({ length: 50 }, (_, index) => ({
      eventId: String(index),
      type: 'automation.completed',
      source: 'local',
      correlationId: `id-${index}`,
      result: {},
      createdAt: Date.now()
    })),
    totalEvents: 55,
    webhook: null,
    loading: false,
    refresh
  }),
  emitZtcEvent: vi.fn(async () => ({ event: { correlationId: 'sent' }, dispatches: [] }))
}))
vi.mock('./ZtcEventTraceSheet', () => ({ ZtcEventTraceSheet: () => null }))

afterEach(cleanup)

it('shows the retained count separately from local search results', () => {
  const confirm = vi.fn()
  render(
    <ConfirmationDialogContext.Provider value={confirm}>
      <ZtcEventsPanel />
    </ConfirmationDialogContext.Provider>
  )
  expect(screen.getByText('55')).toBeTruthy()
  fireEvent.change(screen.getByPlaceholderText('Filter recent events…'), {
    target: { value: 'id-45' }
  })
  expect(screen.getByText('1 / 50')).toBeTruthy()
  expect(screen.getByText('55')).toBeTruthy()
})

it('only sends the live test after confirmation and supplies the name used by presets', async () => {
  const confirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  render(
    <ConfirmationDialogContext.Provider value={confirm}>
      <ZtcEventsPanel />
    </ConfirmationDialogContext.Provider>
  )
  const button = screen.getAllByRole('button', { name: 'Send test event' })[0]!
  fireEvent.click(button)
  await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
  expect(confirm).toHaveBeenCalledWith(
    expect.objectContaining({ description: expect.stringContaining('Matching rules really run') })
  )
  expect(emitZtcEvent).not.toHaveBeenCalled()
  fireEvent.click(button)
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce())
  expect(emitZtcEvent).toHaveBeenCalledOnce()
  expect(emitZtcEvent).toHaveBeenCalledWith(
    expect.objectContaining({
      payload: expect.objectContaining({ automationName: 'Manual test' })
    }),
    undefined
  )
})
