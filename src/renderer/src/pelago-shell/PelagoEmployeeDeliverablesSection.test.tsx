// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  usePelagoOrgState: vi.fn(),
  listPelagoVerifiedArtifacts: vi.fn()
}))

vi.mock('@/components/pelago-org/pelago-org-client', () => ({
  usePelagoOrgState: (...args: unknown[]) => mocks.usePelagoOrgState(...args)
}))

vi.mock('@/components/pelago-evidence/pelago-artifacts-client', () => ({
  listPelagoVerifiedArtifacts: (...args: unknown[]) => mocks.listPelagoVerifiedArtifacts(...args)
}))

vi.mock('@/components/pelago-evidence/PelagoEvidenceDrawer', () => ({
  PelagoEvidenceDrawer: ({ evidence }: { evidence: { artifactId: string } | null }) =>
    evidence ? <div data-testid="employee-evidence-drawer">{evidence.artifactId}</div> : null
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))

import { PelagoEmployeeDeliverablesSection } from './PelagoEmployeeDeliverablesSection'

const BOT = {
  id: 'bot-analyst',
  hostId: LOCAL_EXECUTION_HOST_ID,
  name: 'Analyst Bot',
  agent: 'pelago-direct',
  folder: 'analyst',
  folderWorkspaceId: 'fw-analyst',
  paused: false
} as unknown as Bot

describe('PelagoEmployeeDeliverablesSection (P1-1)', () => {
  beforeEach(() => {
    mocks.usePelagoOrgState.mockReset()
    mocks.listPelagoVerifiedArtifacts.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('queries bot-scoped artifacts, deduplicates delegation-linked artifacts, handles offline state, and opens PelagoEvidenceDrawer on click', async () => {
    mocks.usePelagoOrgState.mockReturnValue({
      state: {
        delegations: [
          {
            delegationId: 'D-emp-1',
            issuerBotId: 'bot-chief',
            assigneeBotId: 'bot-analyst',
            title: 'Q4 Market Deep Dive',
            body: 'Prepare report',
            status: 'submitted',
            revisionCount: 0,
            maxRevisions: 2,
            notifyPolicy: 'each',
            grantScopes: [],
            resultJson: JSON.stringify({
              artifactIds: ['art_emp001'],
              deliverablePaths: ['/shared/_departments/research/deliverables/q4-deep-dive.md']
            })
          }
        ]
      },
      loading: false,
      error: null,
      refresh: vi.fn(async () => {})
    })
    mocks.listPelagoVerifiedArtifacts.mockResolvedValue({
      artifacts: [
        {
          artifactId: 'art_emp001',
          title: 'Q4 Market Deep Dive.md',
          producerBotId: 'bot-analyst',
          producerKind: 'pelago_direct',
          sourceLabels: ['q4-deep-dive.md'],
          spanCount: 2,
          verification: {
            verdict: 'verified',
            groundedCount: 2,
            totalClaims: 2
          },
          createdAt: Date.now(),
          updatedAt: Date.now()
        },
        {
          artifactId: 'art_emp002',
          title: 'Standalone Competitor Matrix.md',
          producerBotId: 'bot-analyst',
          producerKind: 'pelago_direct',
          sourceLabels: ['competitors.md'],
          spanCount: 1,
          verification: {
            verdict: 'verified',
            groundedCount: 1,
            totalClaims: 1
          },
          createdAt: Date.now(),
          updatedAt: Date.now()
        }
      ]
    })

    const { rerender } = render(
      <PelagoEmployeeDeliverablesSection
        bot={BOT}
        target={{ kind: 'local' }}
        offline={false}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('q4-deep-dive.md')).toBeTruthy()
      expect(screen.getByText('Standalone Competitor Matrix.md')).toBeTruthy()
    })
    // Queries scoped by botId rather than global top-40.
    expect(mocks.listPelagoVerifiedArtifacts).toHaveBeenCalledWith(
      { botId: 'bot-analyst', limit: 16 },
      { kind: 'local' }
    )
    // Deduplicates delegation-linked artifact so it is not rendered twice.
    expect(screen.queryByText('Q4 Market Deep Dive.md')).toBeNull()

    fireEvent.click(screen.getByText('Standalone Competitor Matrix.md').closest('button')!)
    expect(screen.getByTestId('employee-evidence-drawer').textContent).toBe('art_emp002')

    // Offline state renders explicit offline guidance rather than stale deliverables or empty copy.
    rerender(
      <PelagoEmployeeDeliverablesSection
        bot={BOT}
        target={{ kind: 'local' }}
        offline={true}
      />
    )
    expect(
      screen.getByText(
        'Host offline — reconnect to view shared deliverables and verified evidence.'
      )
    ).toBeTruthy()
  })
})
