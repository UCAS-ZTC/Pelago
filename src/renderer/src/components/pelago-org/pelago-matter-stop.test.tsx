// @vitest-environment happy-dom
// Stopping or accepting a matter with open parts: what the owner sees first, and what reaches the host.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { MatterStopItem } from '../../../../shared/ztc-bots/pelago-matter-stop-contract'

const rpc = vi.hoisted(() => ({ act: vi.fn(), preview: vi.fn() }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('./pelago-org-client', async (original) => ({
  ...(await original<object>()),
  actOnPelagoDelegationRpc: rpc.act
}))
vi.mock('./pelago-matter-stop-client', () => ({ previewPelagoMatterStopRpc: rpc.preview }))

import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { PelagoDelegationReport } from './PelagoDelegationReport'
import { PelagoDelegationRow } from './PelagoDelegationRow'
import { usePelagoDelegationActions } from './use-pelago-delegation-actions'

beforeEach(() => vi.resetAllMocks())
afterEach(cleanup)

const part = (n: number): MatterStopItem => ({ kind: 'task', id: `D-${n}`, title: `Part ${n}`, who: 'Ben' })
const task = (status: string, resultJson: string | null = null): PelagoDelegationRecord =>
  ({
    delegationId: 'D-0', title: 'Shop opening', body: '', status, issuerBotId: null, assigneeBotId: 'nora', assigneeSessionId: null,
    revisionCount: 0, maxRevisions: 3, grantScopes: [], notifyPolicy: 'each', summary: 'Ready.', resultJson, lastError: null, feedback: null
  }) as never

function Row({ item }: { item: PelagoDelegationRecord }): React.JSX.Element {
  const { act } = usePelagoDelegationActions({ kind: 'local' }, async () => {})
  return (
    <PelagoDelegationRow
      item={item} target={{ kind: 'local' }} issuerName="You" assigneeName="Nora" busy={false} expanded={false}
      onToggleExpand={() => {}} onOpenSession={() => {}} onAction={(action, feedback) => act(item, action, feedback)}
    />
  )
}
const show = (item: PelagoDelegationRecord) => render(<ConfirmationDialogProvider><Row item={item} /></ConfirmationDialogProvider>)
const press = (name: string, scope = screen) => fireEvent.click(scope.getByRole('button', { name }))

describe('stopping', () => {
  it('a task with nothing below it asks nothing', async () => {
    rpc.preview.mockResolvedValue({ preview: { below: [], cannotTakeBack: [] } })
    rpc.act.mockResolvedValue({})
    show(task('in_progress'))
    press('Stop this matter')
    await waitFor(() => expect(rpc.act).toHaveBeenCalledWith({ delegationId: 'D-0', action: 'cancel' }, { kind: 'local' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows at most five parts and what cannot be taken back, and stops only on a yes', async () => {
    rpc.preview.mockResolvedValue({
      preview: { below: [1, 2, 3, 4, 5, 6, 7].map(part), cannotTakeBack: [{ kind: 'sent', target: 'Feishu', at: 1 }] }
    })
    rpc.act.mockResolvedValue({ stop: { stopped: [part(1)], kept: [], stillRunning: [part(2)], cannotTakeBack: [] } })
    show(task('in_progress'))
    press('Stop this matter')
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('(7)')
    expect(dialog.textContent).toContain('Part 5')
    expect(dialog.textContent).not.toContain('Part 6')
    expect(dialog.textContent).toContain('and 2 more')
    expect(dialog.textContent).toContain('Sent: Feishu')
    press('Back', within(dialog) as never)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(rpc.act).not.toHaveBeenCalled()

    press('Stop this matter')
    press('Stop this matter', within(await screen.findByRole('dialog')) as never)
    await waitFor(() => expect(toast.warning).toHaveBeenCalled())
    expect(toast.warning.mock.calls[0]![0]).toContain('Part 2')
  })
})

describe('accepting with open parts', () => {
  const refusal = new RuntimeRpcCallError({
    id: '1', ok: false, error: { code: 'delegation_open_parts', message: 'x', data: { parts: [part(1)] } }
  } as never)

  it.each([['keep', null], ['stop', 'Accept and stop the rest']] as const)('sends "%s" as chosen', async (choice, label) => {
    rpc.act.mockRejectedValueOnce(refusal).mockResolvedValue({})
    show(task('submitted'))
    press('Accept')
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Part 1')
    if (label) {
      fireEvent.click(within(dialog).getByRole('radio', { name: label }))
    }
    press('Accept', within(dialog) as never)
    await waitFor(() => expect(rpc.act).toHaveBeenCalledTimes(2))
    expect(rpc.act.mock.lastCall![0]).toEqual({ delegationId: 'D-0', action: 'accept', openParts: choice })
  })

  it('leaves everything as it is when the owner goes back', async () => {
    rpc.act.mockRejectedValueOnce(refusal)
    show(task('submitted'))
    press('Accept')
    press('Back', within(await screen.findByRole('dialog')) as never)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(rpc.act).toHaveBeenCalledTimes(1)
    expect(toast.success).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })
})

it('a report says which parts are still open', () => {
  const openParts = JSON.stringify({ openParts: [{ id: 'D-1', title: 'Posters', who: 'Ben' }] })
  const { container } = render(<PelagoDelegationReport item={task('submitted', openParts)} expanded={false} />)
  expect(container.textContent).toContain('Parts still open (1): Posters \u00b7 Ben')
})
