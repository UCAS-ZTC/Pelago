// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'

const mocks = vi.hoisted(() => ({
  listPelagoVerifiedArtifacts: vi.fn(),
  evidenceDrawerProps: null as null | { artifactId: string; title?: string }
}))

vi.mock('@/components/pelago-evidence/pelago-artifacts-client', () => ({
  listPelagoVerifiedArtifacts: (...args: unknown[]) => mocks.listPelagoVerifiedArtifacts(...args)
}))
vi.mock('@/components/pelago-evidence/PelagoEvidenceDrawer', () => ({
  PelagoEvidenceDrawer: (props: {
    evidence: { artifactId: string } | null
    title?: string
    onClose: () => void
  }) => {
    mocks.evidenceDrawerProps = props.evidence
      ? { artifactId: props.evidence.artifactId, title: props.title }
      : null
    return props.evidence ? (
      <div data-testid="mock-evidence-drawer">
        <span>{props.evidence.artifactId}</span>
        <span>{props.title}</span>
      </div>
    ) : null
  }
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))

import { PelagoDepartmentArtifactsSection } from './PelagoDepartmentArtifactsSection'

function makeArtifact(
  overrides: Partial<PelagoVerifiedArtifactSummary> = {}
): PelagoVerifiedArtifactSummary {
  return {
    artifactId: 'art-1',
    schemaVersion: 1,
    title: 'Q1 Revenue Grounding',
    description: null,
    producerKind: 'bot_cli',
    producerBotId: 'bot-fe',
    sessionId: null,
    taskId: null,
    contextId: null,
    worktreeId: 'wt-1',
    verification: {
      totalClaims: 4,
      groundedCount: 4,
      exactCount: 4,
      fuzzyCount: 0,
      ungroundedCount: 0,
      groundingRate: 1,
      schemaValid: true,
      verdict: 'verified',
      ungroundedTexts: []
    },
    modelUsed: null,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    expiresAt: null,
    sourceLabels: ['revenue.csv'],
    spanCount: 4,
    ...overrides
  }
}

const GROUP = {
  id: 'grp-1',
  name: '产研中心',
  hostId: 'local',
  folderWorkspaceId: 'fw-grp-1',
  members: [{ botId: 'bot-fe', sessionId: 's-1' }]
} as unknown as BotGroup

const BOTS = [{ id: 'bot-fe', name: 'Frontend Bot', hostId: 'local' }] as unknown as Bot[]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.evidenceDrawerProps = null
})

afterEach(() => {
  cleanup()
})

describe('PelagoDepartmentArtifactsSection (G-03)', () => {
  it('displays verified artifacts for channel members and opens PelagoEvidenceDrawer on click', async () => {
    mocks.listPelagoVerifiedArtifacts.mockResolvedValue({
      artifacts: [
        makeArtifact({ artifactId: 'art-channel', title: 'Channel Spec Check', producerBotId: 'bot-fe' }),
        makeArtifact({ artifactId: 'art-other', title: 'Unrelated Bot Report', producerBotId: 'bot-other', worktreeId: 'wt-other' })
      ]
    })

    render(
      <PelagoDepartmentArtifactsSection
        group={GROUP}
        roomGroup={GROUP}
        sameHostBots={BOTS}
        worktreeId="wt-1"
        offline={false}
        onJump={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('Channel Spec Check')).toBeTruthy()
    })
    expect(screen.queryByText('Unrelated Bot Report')).toBeNull()
    expect(screen.getByText('Frontend Bot')).toBeTruthy()
    expect(screen.getByText('revenue.csv')).toBeTruthy()

    fireEvent.click(screen.getByText('Channel Spec Check'))
    expect(screen.getByTestId('mock-evidence-drawer')).toBeTruthy()
    expect(mocks.evidenceDrawerProps).toEqual({
      artifactId: 'art-channel',
      title: 'Channel Spec Check'
    })
  })

  it('falls back to recent workspace deliverables with clear scope notice when channel has 0 specific artifacts', async () => {
    mocks.listPelagoVerifiedArtifacts.mockResolvedValue({
      artifacts: [
        makeArtifact({
          artifactId: 'art-ws',
          title: 'Workspace Audit Snapshot',
          producerBotId: 'bot-other',
          worktreeId: 'wt-other'
        })
      ]
    })

    render(
      <PelagoDepartmentArtifactsSection
        group={GROUP}
        roomGroup={GROUP}
        sameHostBots={BOTS}
        worktreeId="wt-1"
        offline={false}
        onJump={vi.fn()}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('Workspace Audit Snapshot')).toBeTruthy()
    })
    expect(
      screen.getByText(/No channel-specific artifacts yet — showing recent workspace deliverables/i)
    ).toBeTruthy()
  })
})
