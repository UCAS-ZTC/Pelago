// @vitest-environment happy-dom
// A finished task is read, opened, accepted and sent back on Home, without a trip to the organization page.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { resetPelagoTriageStoreForTests } from './pelago-triage-snooze-store'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/components/dashboard/snapshot/useLiveDashboardSnapshot', () => ({
  useLiveDashboardSnapshot: () => ({ cards: [] })
}))
vi.mock('@/components/activity/inbox/use-live-access-requests', () => ({
  useLiveAccessRequests: () => []
}))
vi.mock('@/lib/bots-changed-window-event', () => ({ onBotsChanged: () => () => {} }))
vi.mock('../pelago-org/pelago-org-client', () => ({
  actOnPelagoDelegationRpc: vi.fn(async () => ({})),
  decidePelagoProposal: vi.fn(),
  resolveExternalCliAskRpc: vi.fn()
}))

import { actOnPelagoDelegationRpc } from '../pelago-org/pelago-org-client'
import { PelagoNeedsYouInbox } from './PelagoNeedsYouInbox'

const openFilePath = vi.fn(async () => true)
const openInFileManager = vi.fn(async () => ({ ok: true }))
const lastSentence = 'The last sentence of a long report.'
const onRefreshOrg = vi.fn(async () => {})
const onNavigateSection = vi.fn()

function finishedTask(overrides: Partial<PelagoDelegationRecord> = {}): PelagoDelegationRecord {
  return {
    delegationId: 'D-1',
    batchId: null,
    parentDelegationId: null,
    issuerBotId: null,
    issuerSessionId: null,
    assigneeBotId: 'chief',
    assigneeSessionId: null,
    title: 'Shopping list for six',
    body: 'Make an Excel file',
    acceptanceCriteria: null,
    notifyPolicy: 'each',
    grantScopes: [],
    status: 'submitted',
    autoCaptured: false,
    depth: 1,
    revisionCount: 0,
    maxRevisions: 3,
    timeoutMs: 600_000,
    stallNotifiedAt: null,
    summary: `${'The list has six dishes and one soup. '.repeat(30)}\n\n${lastSentence}`,
    resultJson: JSON.stringify({
      deliverablePaths: [
        'C:\\work\\list.xlsx',
        'C:\\work\\notes.pdf',
        'C:\\work\\prices.docx',
        '\\\\server\\share\\far.pdf'
      ]
    }),
    lastError: null,
    feedback: null,
    lastActivityAt: 1,
    createdAt: 1,
    updatedAt: 1,
    settledAt: 1,
    ...overrides
  }
}

function draw(task = finishedTask(), target: { kind: 'local' } = { kind: 'local' }): void {
  render(
    <TooltipProvider>
      <PelagoNeedsYouInbox
        hostId="local"
        bots={[]}
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the inbox reads only these lists.
        orgState={{ pendingProposals: [], delegations: [task] } as never}
        target={target}
        refreshSeq={0}
        bentoCompanion
        onNavigateSection={onNavigateSection}
        onRefreshOrg={onRefreshOrg}
      />
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  resetPelagoTriageStoreForTests()
  Object.assign(window, {
    api: {
      shell: { openFilePath, openInFileManager },
      ui: { writeClipboardText: vi.fn(async () => {}) }
    }
  })
})
afterEach(cleanup)

describe('a finished task on Home', () => {
  it('opens its files from the row, two of them there and the rest in the details', async () => {
    draw()
    const row = screen.getByText('Shopping list for six').closest('li')!
    expect(row.querySelectorAll('[data-pelago-delegation-file]')).toHaveLength(2)
    fireEvent.click(within(row).getByRole('button', { name: 'notes.pdf' }))
    await waitFor(() => expect(openFilePath).toHaveBeenCalledWith('C:\\work\\notes.pdf', 'local'))
    // Office files keep the safety rule: shown in the folder, never opened straight away.
    fireEvent.click(within(row).getByRole('button', { name: 'list.xlsx' }))
    await waitFor(() =>
      expect(openInFileManager).toHaveBeenCalledWith('C:\\work\\list.xlsx', 'local')
    )
    expect(openFilePath).toHaveBeenCalledTimes(1)

    fireEvent.click(within(row).getByRole('button', { name: '2 more' }))
    const dialog = screen.getByRole('dialog', { name: 'Shopping list for six' })
    expect(dialog.querySelectorAll('[data-pelago-delegation-file]')).toHaveLength(4)
  })

  it('shows the whole report where the reader is, and closes after accepting it', async () => {
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Inspect' }))
    const dialog = screen.getByRole('dialog', { name: 'Shopping list for six' })
    expect(dialog.textContent).toContain(lastSentence)
    expect(onNavigateSection).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(actOnPelagoDelegationRpc).toHaveBeenCalledWith(
      { delegationId: 'D-1', action: 'accept' },
      { kind: 'local' }
    )
    expect(onRefreshOrg).toHaveBeenCalled()
  })

  it('sends the task back from the row with what has to change', async () => {
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Request Rework' }))
    const words = screen.getByRole('textbox', { name: 'Request Rework' })
    expect(screen.getByRole('button', { name: 'Send Rework' }).hasAttribute('disabled')).toBe(true)
    fireEvent.change(words, { target: { value: ' Fewer dishes ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send Rework' }))
    await waitFor(() =>
      expect(actOnPelagoDelegationRpc).toHaveBeenCalledWith(
        { delegationId: 'D-1', action: 'reject', feedback: 'Fewer dishes' },
        { kind: 'local' }
      )
    )
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
  })

  it('keeps the words when the task could not be sent back', async () => {
    vi.mocked(actOnPelagoDelegationRpc).mockRejectedValueOnce(new Error('offline'))
    draw()
    fireEvent.click(screen.getByRole('button', { name: 'Request Rework' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Fewer dishes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send Rework' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send Rework' }).hasAttribute('disabled')).toBe(
        false
      )
    )
    expect(screen.getByDisplayValue('Fewer dishes')).toBeTruthy()
  })

  it('names the two small buttons at the end of the row', () => {
    draw()
    expect(
      screen.getByRole('button', { name: 'Snooze Shopping list for six for 2 hours' }).title
    ).toBe('Snooze 2h')
    expect(screen.getByRole('button', { name: 'Mark Shopping list for six as read' }).title).toBe(
      'Mark read'
    )
  })
})
