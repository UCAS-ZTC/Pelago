// @vitest-environment happy-dom
// A corrected report on the cards of Home: the button accepts the report the card shows, never one that came since.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { reportCorrectionTime } from '../../../../shared/ztc-bots/pelago-delegation-correction'
import type { ZtcCardAction } from '../../../../shared/ztc-cards/ztc-card-types'

const rpc = vi.hoisted(() => ({ act: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('./pelago-org-client', async (original) => ({
  ...(await original<object>()),
  actOnPelagoDelegationRpc: rpc.act
}))

import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { buildPelagoNeedsYouItems } from '../ztc-dashboard/pelago-needs-you-inbox-items'
import { ZtcCardActionButtons } from '../ztc-dashboard/ZtcCardActionButtons'
import { PelagoCorrectedReportMark } from './PelagoCorrectedReportMark'

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

const LONG_AGO = Date.now() - 60_000

function acceptAction(id: string, shown?: { reportVersion: number; correctedAt: number }): ZtcCardAction {
  return {
    id: 'accept-delegation',
    label: 'Accept',
    kind: 'delegation_decision',
    delegationId: id,
    decision: 'accept',
    ...(shown ? { payload: shown } : {})
  }
}

function card(action: ZtcCardAction): React.JSX.Element {
  return (
    <ZtcCardActionButtons
      card={{ cardId: 'directive-d-1', ownerBotId: 'ada' }}
      actions={[action]}
      onActionCompleted={completed}
    />
  )
}
const completed = vi.fn()
const click = () => fireEvent.click(screen.getByRole('button', { name: 'Accept' }))

it('accepts the version on the card, and says so when a newer one stood there', async () => {
  const newest = { delegationId: 'D-1', revisionCount: 0, revisionHistory: [{}] } as never
  rpc.act.mockRejectedValueOnce(
    new RuntimeRpcCallError({
      id: '1',
      ok: false,
      error: { code: 'delegation_report_corrected', message: 'x', data: { delegation: newest } }
    } as never)
  )
  const view = render(card(acceptAction('D-1')))
  click()
  expect((await screen.findByRole('status')).textContent).toContain('just corrected')
  expect(rpc.act.mock.lastCall?.[0]).toEqual({ delegationId: 'D-1', action: 'accept' })
  expect(completed).toHaveBeenCalledTimes(1)

  // The card was drawn again with the new report: this yes is for that one, however quick it comes.
  rpc.act.mockResolvedValue({})
  view.rerender(card(acceptAction('D-1', { reportVersion: 2, correctedAt: Date.now() })))
  click()
  await waitFor(() =>
    expect(rpc.act.mock.lastCall?.[0]).toEqual({
      delegationId: 'D-1',
      action: 'accept',
      reportVersion: 2
    })
  )
})

it('takes no click that was meant for the report which stood there a moment ago', async () => {
  rpc.act.mockResolvedValue({})
  render(card(acceptAction('D-2', { reportVersion: 2, correctedAt: Date.now() })))
  click()
  expect((await screen.findByRole('status')).textContent).toContain('just corrected')
  expect(rpc.act).not.toHaveBeenCalled()
  click()
  await waitFor(() => expect(rpc.act).toHaveBeenCalledTimes(1))
})

it('marks the task in the list of what waits for the owner', () => {
  const task = {
    delegationId: 'D-3',
    title: 'Poster',
    status: 'submitted',
    issuerBotId: null,
    assigneeBotId: 'ada',
    summary: 'Now in the right file.',
    revisionCount: 0,
    revisionHistory: [{ revision: 0, status: 'submitted', summary: 'x', feedback: null, correctedAt: LONG_AGO }],
    updatedAt: LONG_AGO
  } as unknown as PelagoDelegationRecord
  const t = ((_key: string, text: string, values?: Record<string, unknown>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => String(values?.[name]))) as never
  const [item] = buildPelagoNeedsYouItems({
    hostId: 'local',
    orgState: null,
    waitingDelegations: [task],
    accessRequests: [],
    botNameById: new Map([['ada', 'Ada']]),
    botNeedsYou: [],
    liveBotById: new Map(),
    dashboardCards: [],
    now: Date.now(),
    t
  } as never)
  expect(item?.subtitle).toBe(`Ada \u00b7 Corrected \u00b7 ${reportCorrectionTime(LONG_AGO)} \u00b7 Now in the right file.`)
})

it('shows a report that came after the task was sent back as one that does not count', () => {
  const item = {
    delegationId: 'D-4',
    status: 'in_progress',
    revisionCount: 1,
    revisionHistory: [
      { revision: 0, status: 'submitted', summary: 'Sixth of January.', feedback: 'Seventh.', rejectedAt: LONG_AGO },
      { revision: 0, status: 'submitted', summary: 'Fifth of January.', feedback: null, settledAt: LONG_AGO, isTooLate: true }
    ]
  } as unknown as PelagoDelegationRecord
  const { container, rerender } = render(<PelagoCorrectedReportMark item={item} expanded={false} canOpenLocalFile={false} />)
  expect(container.childElementCount).toBe(0)
  rerender(<PelagoCorrectedReportMark item={item} expanded canOpenLocalFile={false} />)
  expect(screen.getByText(/Came after it was sent back, does not count/)).toBeTruthy()
  expect(screen.getByText('Fifth of January.')).toBeTruthy()
  expect(screen.queryByText(/^Corrected/)).toBeNull()
})
