// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import ArtifactsPage from './ArtifactsPage'

const mocks = vi.hoisted(() => ({
  listArtifacts: vi.fn(),
  callRuntimeRpc: vi.fn()
}))

vi.mock('@/components/pelago-evidence/pelago-artifacts-client', () => ({
  listPelagoVerifiedArtifacts: (...args: unknown[]) => mocks.listArtifacts(...args)
}))
vi.mock('@/components/pelago-evidence/PelagoEvidenceDrawer', () => ({
  PelagoEvidenceDrawer: ({
    evidence,
    title
  }: {
    evidence: { artifactId: string } | null
    title?: string
  }) =>
    evidence ? <div data-testid="evidence-drawer">{`${title}:${evidence.artifactId}`}</div> : null
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.callRuntimeRpc(...args)
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [{ id: 'bot-sec', name: 'Secretary' }]
}))
vi.mock('@/lib/bot-hosts', () => ({
  ownBotHost: () => ({ hostId: 'local', target: { kind: 'local' } })
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))

const sampleArtifact: PelagoVerifiedArtifactSummary = {
  artifactId: 'art-q1-report',
  schemaVersion: 1,
  title: 'Q1 Revenue Audit',
  description: 'Grounded figures extracted from Q1 workbook.',
  producerKind: 'bot_cli',
  producerBotId: 'bot-sec',
  sessionId: null,
  taskId: null,
  contextId: null,
  worktreeId: null,
  verification: {
    totalClaims: 5,
    groundedCount: 5,
    exactCount: 5,
    fuzzyCount: 0,
    ungroundedCount: 0,
    groundingRate: 1,
    schemaValid: true,
    verdict: 'verified',
    ungroundedTexts: []
  },
  modelUsed: null,
  createdAt: Date.UTC(2026, 2, 10, 9, 0),
  updatedAt: Date.UTC(2026, 2, 10, 9, 30),
  expiresAt: null,
  sourceLabels: ['finance/q1.xlsx', 'notes/audit.md'],
  spanCount: 5
}

function setCloudCompat(enabled: boolean): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: enabled }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({ pelagoCloudCompatEnabled: enabled } as unknown as typeof state.settings)
  }))
}

beforeEach(() => {
  setCloudCompat(false)
  mocks.listArtifacts.mockReset()
  mocks.callRuntimeRpc.mockReset()
})

afterEach(() => {
  cleanup()
  setCloudCompat(false)
})

describe('ArtifactsPage standalone local verified artifacts browser', () => {
  it('loads and displays real local verified artifacts with inspect drawer and delete RPC without cloud login', async () => {
    mocks.listArtifacts.mockResolvedValue({ artifacts: [sampleArtifact] })
    mocks.callRuntimeRpc.mockResolvedValue({ removed: true })

    render(
      <TooltipProvider>
        <ArtifactsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('Q1 Revenue Audit')).toBeTruthy()
    })
    expect(screen.queryByText(/Sign in to Orca/i)).toBeNull()
    expect(screen.getByText('100%')).toBeTruthy()
    expect(screen.getByText('finance/q1.xlsx')).toBeTruthy()
    expect(screen.getByText('Secretary')).toBeTruthy()
    expect(screen.getByText('Unverified')).toBeTruthy()

    // Inspect opens PelagoEvidenceDrawer with the artifact id.
    fireEvent.click(screen.getByRole('button', { name: /Inspect/i }))
    expect(screen.getByTestId('evidence-drawer').textContent).toBe('Q1 Revenue Audit:art-q1-report')

    // Delete opens confirmation dialog and invokes pelago.artifacts.remove.
    fireEvent.click(screen.getByRole('button', { name: /Delete artifact/i }))
    expect(screen.getByText(/Remove verified artifact/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }))

    await waitFor(() => {
      expect(mocks.callRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'local' },
        'pelago.artifacts.remove',
        { artifactId: 'art-q1-report' }
      )
    })
    await waitFor(() => {
      expect(screen.queryByText('Q1 Revenue Audit')).toBeNull()
    })
  })

  it('shows local empty state with zero Orca Cloud sign-in wall when no verified artifacts exist', async () => {
    mocks.listArtifacts.mockResolvedValue({ artifacts: [] })

    render(
      <TooltipProvider>
        <ArtifactsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText(/No verified artifacts yet/i)).toBeTruthy()
    })
    expect(screen.queryByText(/Sign in to Orca/i)).toBeNull()
    expect(document.body.textContent).not.toContain('login.onorca.dev')
  })

  it('shows error banner without empty state when pelago.artifacts.list fails', async () => {
    mocks.listArtifacts.mockRejectedValue(new Error('SQLite busy'))

    render(
      <TooltipProvider>
        <ArtifactsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText('SQLite busy')).toBeTruthy()
    })
    expect(screen.queryByText(/No verified artifacts yet/i)).toBeNull()
  })
})
