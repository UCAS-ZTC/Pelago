// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'

const mocks = vi.hoisted(() => ({
  openBotChatTab: vi.fn(),
  openBotHomeTab: vi.fn(),
  readHostBots: vi.fn(),
  refreshBotHost: vi.fn(),
  actOnPelagoDelegationRpc: vi.fn(),
  lastDrawerEvidence: null as unknown
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))
vi.mock('@/components/pelago-evidence/PelagoEvidenceDrawer', () => ({
  PelagoEvidenceDrawer: ({ evidence }: { evidence: { artifactId: string } | null }) => {
    mocks.lastDrawerEvidence = evidence
    return evidence ? <div data-testid="mock-evidence-drawer">{evidence.artifactId}</div> : null
  }
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotChatTab: (...args: unknown[]) => mocks.openBotChatTab(...args)
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (...args: unknown[]) => mocks.openBotHomeTab(...args),
  readHostBots: (...args: unknown[]) => mocks.readHostBots(...args),
  refreshBotHost: (...args: unknown[]) => mocks.refreshBotHost(...args)
}))
vi.mock('./pelago-org-client', () => ({
  actOnPelagoDelegationRpc: (...args: unknown[]) => mocks.actOnPelagoDelegationRpc(...args)
}))

import { PelagoDelegationsCard } from './PelagoDelegationsCard'

const ASSIGNEE_BOT = {
  id: 'bot-qa',
  name: 'QA Bot',
  hostId: 'local',
  folderWorkspaceId: 'fw-qa'
} as unknown as Bot

function makeDelegation(overrides: Partial<PelagoDelegationRecord> = {}): PelagoDelegationRecord {
  return {
    delegationId: 'D-101',
    batchId: null,
    parentDelegationId: null,
    issuerBotId: null,
    issuerSessionId: null,
    assigneeBotId: 'bot-qa',
    assigneeSessionId: 'sess-qa-99',
    title: 'Verify release regression suite',
    body: 'Run all tests',
    acceptanceCriteria: null,
    notifyPolicy: 'each',
    grantScopes: [],
    status: 'in_progress',
    autoCaptured: false,
    depth: 1,
    revisionCount: 0,
    maxRevisions: 3,
    timeoutMs: 900_000,
    stallNotifiedAt: null,
    summary: null,
    resultJson: null,
    lastError: null,
    feedback: null,
    lastActivityAt: 100,
    createdAt: 100,
    updatedAt: 100,
    settledAt: null,
    ...overrides
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.readHostBots.mockReturnValue([ASSIGNEE_BOT])
  mocks.openBotChatTab.mockResolvedValue(true)
  mocks.openBotHomeTab.mockResolvedValue(true)
})

afterEach(() => {
  cleanup()
})

describe('PelagoDelegationsCard list', () => {
  it('scrolls instead of squashing the rows, which would hide their review buttons', () => {
    render(
      <PelagoDelegationsCard
        target={{ kind: 'local' }}
        delegations={['D-1', 'D-2'].map((delegationId) => makeDelegation({ delegationId }))}
        botNameById={new Map([['bot-qa', 'QA Bot']])}
        onChanged={vi.fn(async () => {})}
      />
    )
    const list = document.querySelector('.max-h-96')!
    expect(list.children).toHaveLength(2)
    for (const row of list.children) {
      expect(row.classList).toContain('shrink-0')
    }
  })
})

describe('PelagoDelegationsCard words', () => {
  it('shows task and batch numbers and raw data only among the details for troubleshooting', () => {
    render(
      <PelagoDelegationsCard
        target={{ kind: 'local' }}
        delegations={[
          makeDelegation({
            delegationId: 'D-b09f856e306c4816',
            batchId: 'batch-77',
            status: 'stalled',
            resultJson: '{"ok":false}',
            lastError: 'No progress for 30 minutes (timeout 30m).'
          })
        ]}
        botNameById={new Map([['bot-qa', 'QA Bot']])}
        onChanged={vi.fn(async () => {})}
      />
    )
    const list = document.querySelector('.max-h-96')!
    expect(list.textContent).not.toMatch(/D-b09f|batch-77|"ok"/)
    expect(list.textContent).toContain('No progress for 30 min (alert after 30 min).')
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(document.querySelector('details')!.textContent).toMatch(/D-b09f856e306c4816 \u00b7 batch-77.*"ok"/)
  })
})

describe('PelagoDelegationsCard session jump', () => {
  it('opens the assignee structured session when clicking Open Session or the delegation title', async () => {
    render(
      <PelagoDelegationsCard
        target={{ kind: 'local' }}
        delegations={[makeDelegation()]}
        botNameById={new Map([['bot-qa', 'QA Bot']])}
        onChanged={vi.fn(async () => {})}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Open Session/i }))
    await waitFor(() => {
      expect(mocks.openBotChatTab).toHaveBeenCalledWith(ASSIGNEE_BOT, 'sess-qa-99')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Verify release regression suite' }))
    await waitFor(() => {
      expect(mocks.openBotChatTab).toHaveBeenCalledTimes(2)
    })
  })

  it('falls back to openBotHomeTab when assigneeSessionId is absent', async () => {
    render(
      <PelagoDelegationsCard
        target={{ kind: 'local' }}
        delegations={[makeDelegation({ assigneeSessionId: null })]}
        botNameById={new Map([['bot-qa', 'QA Bot']])}
        onChanged={vi.fn(async () => {})}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /Open Chat/i }))
    await waitFor(() => {
      expect(mocks.openBotHomeTab).toHaveBeenCalledWith(ASSIGNEE_BOT)
    })
    expect(mocks.openBotChatTab).not.toHaveBeenCalled()
  })

  it('exposes Accept, Rework, and Close actions for escalated delegations and Close/Rework for failed delegations (G-01 & G-02)', async () => {
    mocks.actOnPelagoDelegationRpc.mockResolvedValue({})
    const onChanged = vi.fn(async () => {})
    const { container } = render(
      <PelagoDelegationsCard
        target={{ kind: 'local' }}
        delegations={[
          makeDelegation({
            delegationId: 'D-esc',
            status: 'escalated',
            lastError: 'Needs founder sign-off',
            revisionCount: 0,
            maxRevisions: 3
          }),
          makeDelegation({
            delegationId: 'D-fail',
            status: 'failed',
            lastError: 'Upstream 502 error',
            revisionCount: 3,
            maxRevisions: 3
          })
        ]}
        botNameById={new Map([['bot-qa', 'QA Bot']])}
        onChanged={onChanged}
      />
    )

    // Escalated row has Accept + Request Rework + Close; Failed at maxRevisions has Close (no Rework)
    expect(screen.getByRole('button', { name: /^Accept$/i })).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /Request Rework/i })).toHaveLength(1)
    const closeButtons = screen.getAllByRole('button', { name: /^Close$/i })
    expect(closeButtons).toHaveLength(2)

    // Verify 21rem overflow guards & flex-wrap action bars exist
    const cardEl = container.querySelector('[data-slot="card"]')
    expect(cardEl?.className).toContain('min-w-0')
    expect(cardEl?.className).toContain('overflow-hidden')
    expect(closeButtons[0]?.parentElement?.className).toContain('flex-wrap')

    fireEvent.click(closeButtons[1]!)
    await waitFor(() => {
      expect(mocks.actOnPelagoDelegationRpc).toHaveBeenCalledWith(
        { delegationId: 'D-fail', action: 'cancel' },
        { kind: 'local' }
      )
    })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('renders clickable verified evidence artifacts, opens safe deliverables, and reveals unsafe extensions in file manager (P1-1)', async () => {
    const openFilePath = vi.fn(async () => true)
    const openInFileManager = vi.fn(async () => ({ ok: true }))
    const writeClipboardText = vi.fn(async () => {})
    const prevApi = (window as unknown as { api?: unknown }).api
    ;(window as unknown as { api?: unknown }).api = {
      ...(typeof prevApi === 'object' && prevApi ? prevApi : {}),
      shell: { openFilePath, openInFileManager },
      ui: { writeClipboardText }
    }
    try {
      render(
        <PelagoDelegationsCard
          target={{ kind: 'local' }}
          delegations={[
            makeDelegation({
              delegationId: 'D-deliv',
              status: 'submitted',
              summary: 'Completed Q4 synthesis.',
              resultJson: JSON.stringify({
                artifactIds: ['art_beef1234'],
                deliverablePaths: [
                  '/shared/deliverables/q4-report.md',
                  '/shared/deliverables/query.iqy'
                ],
                fullReportPath: '/shared/deliverables/delegations/D-deliv-report.md',
                verification: {
                  verdict: 'verified',
                  groundedCount: 3,
                  totalClaims: 3
                }
              })
            })
          ]}
          botNameById={new Map([['bot-qa', 'QA Bot']])}
          onChanged={vi.fn(async () => {})}
        />
      )

      const fileBtn = screen.getByText('q4-report.md').closest('button')!
      expect(fileBtn).toBeTruthy()
      expect(screen.getByText('Full Report')).toBeTruthy()
      fireEvent.click(fileBtn)
      await waitFor(() => {
        expect(openFilePath).toHaveBeenCalledWith('/shared/deliverables/q4-report.md', 'local')
      })

      // Active-content extension (.iqy) must reveal in file manager instead of calling openFilePath.
      const iqyBtn = screen.getByText('query.iqy').closest('button')!
      fireEvent.click(iqyBtn)
      await waitFor(() => {
        expect(openInFileManager).toHaveBeenCalledWith('/shared/deliverables/query.iqy', 'local')
      })
      expect(openFilePath).toHaveBeenCalledTimes(1)

      const artifactBtn = screen.getByRole('button', { name: 'Evidence 1' })
      fireEvent.click(artifactBtn)
      expect(screen.getByTestId('mock-evidence-drawer').textContent).toBe('art_beef1234')
    } finally {
      ;(window as unknown as { api?: unknown }).api = prevApi
    }
  })
})
