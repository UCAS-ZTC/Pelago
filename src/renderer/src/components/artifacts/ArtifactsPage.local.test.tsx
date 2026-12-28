// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setSharedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useAppStore } from '@/store'
import type {
  PelagoVerifiedArtifact,
  PelagoVerifiedArtifactSummary
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { ArtifactPublishButton } from './ArtifactPublishButton'
import ArtifactsPage from './ArtifactsPage'
import { parseManualVerifyClaims } from './pelago-local-artifact-create-helpers'

const mocks = vi.hoisted(() => ({
  listArtifacts: vi.fn(),
  verifyArtifact: vi.fn(),
  extractArtifact: vi.fn(),
  callRuntimeRpc: vi.fn()
}))

vi.mock('@/components/pelago-evidence/pelago-artifacts-client', () => ({
  listPelagoVerifiedArtifacts: (...args: unknown[]) => mocks.listArtifacts(...args),
  verifyPelagoArtifact: (...args: unknown[]) => mocks.verifyArtifact(...args),
  extractPelagoArtifact: (...args: unknown[]) => mocks.extractArtifact(...args),
  toPelagoArtifactSummary: (artifact: PelagoVerifiedArtifact): PelagoVerifiedArtifactSummary => {
    const { sources, parts: _parts, spans, ...rest } = artifact
    return {
      ...rest,
      sourceLabels: sources.map((s) => s.label),
      spanCount: spans.length
    }
  }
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

function makeFullArtifact(id: string, title: string, label: string): PelagoVerifiedArtifact {
  return {
    artifactId: id,
    schemaVersion: 1,
    title,
    description: null,
    producerKind: 'user_manual',
    producerBotId: null,
    sessionId: null,
    taskId: null,
    contextId: null,
    worktreeId: null,
    sources: [
      {
        sourceId: 'src-1',
        kind: 'file',
        label,
        contentSha256: 'sha256-demo',
        charLength: 120
      }
    ],
    parts: [],
    spans: [
      {
        spanId: 'span-1',
        sourceIndex: 0,
        extractionClass: 'metric',
        extractionText: '$4.2M Q1 revenue',
        charStart: 0,
        charEnd: 16,
        lineStart: 1,
        lineEnd: 1,
        colStart: 1,
        matchedText: '$4.2M Q1 revenue',
        alignmentStatus: 'exact',
        confidence: 1
      }
    ],
    verification: {
      totalClaims: 1,
      groundedCount: 1,
      exactCount: 1,
      fuzzyCount: 0,
      ungroundedCount: 0,
      groundingRate: 1,
      schemaValid: true,
      verdict: 'verified',
      ungroundedTexts: []
    },
    modelUsed: null,
    createdAt: Date.UTC(2026, 3, 1, 10, 0),
    updatedAt: Date.UTC(2026, 3, 1, 10, 0),
    expiresAt: null
  }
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
  setSharedPelagoHostId('local')
  setCloudCompat(false)
  mocks.listArtifacts.mockReset()
  mocks.verifyArtifact.mockReset()
  mocks.extractArtifact.mockReset()
  mocks.callRuntimeRpc.mockReset()
})

afterEach(() => {
  cleanup()
  setSharedPelagoHostId('local')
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
    fireEvent.click(screen.getByRole('button', { name: /See sources/i }))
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

  it('runs the local quote check from the manual local-file dialog and opens PelagoEvidenceDrawer immediately', async () => {
    const created = makeFullArtifact('art-manual-verify', 'Q1 Memo Check', 'docs/memo.md')
    mocks.listArtifacts.mockResolvedValue({ artifacts: [] })
    mocks.verifyArtifact.mockResolvedValue({ artifact: created })

    render(
      <TooltipProvider>
        <ArtifactsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText(/No verified artifacts yet/i)).toBeTruthy()
    })

    fireEvent.click(screen.getAllByRole('button', { name: /Verify \/ Extract File/i })[0]!)
    expect(screen.getByText(/Verify or Extract Local File/i)).toBeTruthy()

    fireEvent.change(screen.getByLabelText(/Local file path/i), {
      target: { value: '/tmp/docs/memo.md' }
    })
    fireEvent.change(screen.getByLabelText(/Artifact title/i), {
      target: { value: 'Q1 Memo Check' }
    })
    fireEvent.change(screen.getByLabelText(/Claims or quotes to verify/i), {
      target: { value: 'metric: $4.2M Q1 revenue\nVendor renewal confirmed' }
    })
    fireEvent.click(screen.getByRole('button', { name: /Verify locally/i }))

    await waitFor(() => {
      expect(mocks.verifyArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Q1 Memo Check',
          filePath: '/tmp/docs/memo.md',
          producerKind: 'user_manual',
          claims: [
            { extractionClass: 'metric', extractionText: '$4.2M Q1 revenue' },
            { extractionClass: 'fact', extractionText: 'Vendor renewal confirmed' }
          ]
        }),
        { kind: 'local' }
      )
    })
    await waitFor(() => {
      expect(screen.getByTestId('evidence-drawer').textContent).toBe(
        'Q1 Memo Check:art-manual-verify'
      )
    })
  })

  it('runs Extract with AI from the manual dialog and opens PelagoEvidenceDrawer', async () => {
    const extracted = makeFullArtifact('art-manual-extract', 'board.pdf', 'board.pdf')
    mocks.listArtifacts.mockResolvedValue({ artifacts: [] })
    mocks.extractArtifact.mockResolvedValue({ artifact: extracted })

    render(
      <TooltipProvider>
        <ArtifactsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByText(/No verified artifacts yet/i)).toBeTruthy()
    })

    fireEvent.click(screen.getAllByRole('button', { name: /Verify \/ Extract File/i })[0]!)
    fireEvent.click(screen.getByRole('tab', { name: /Extract with AI and cite/i }))
    fireEvent.change(screen.getByLabelText(/Local file path/i), {
      target: { value: '/tmp/board.pdf' }
    })
    fireEvent.change(screen.getByLabelText(/Extraction instructions/i), {
      target: { value: 'Extract revenue metrics and key dates' }
    })
    fireEvent.change(screen.getByLabelText(/Schema categories/i), {
      target: { value: 'metric, date' }
    })
    fireEvent.click(screen.getByRole('button', { name: /Extract and cite/i }))

    await waitFor(() => {
      expect(mocks.extractArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'board.pdf',
          filePath: '/tmp/board.pdf',
          instructions: 'Extract revenue metrics and key dates',
          classes: ['metric', 'date'],
          producerKind: 'user_manual'
        }),
        { kind: 'local' }
      )
    })
    await waitFor(() => {
      expect(screen.getByTestId('evidence-drawer').textContent).toBe(
        'board.pdf:art-manual-extract'
      )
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

  it('gates ArtifactPublishButton behind pelagoCloudCompatEnabled', () => {
    setCloudCompat(false)
    const { container, rerender } = render(
      <TooltipProvider>
        <ArtifactPublishButton
          sourceKey="file:demo"
          createRequest={async () => ({
            sourceKey: 'file:demo',
            content: 'hello',
            contentType: 'text/markdown',
            fileName: 'demo.md'
          })}
        />
      </TooltipProvider>
    )
    expect(container.querySelector('button')).toBeNull()

    setCloudCompat(true)
    rerender(
      <TooltipProvider>
        <ArtifactPublishButton
          sourceKey="file:demo"
          createRequest={async () => ({
            sourceKey: 'file:demo',
            content: 'hello',
            contentType: 'text/markdown',
            fileName: 'demo.md'
          })}
        />
      </TooltipProvider>
    )
    expect(screen.getByRole('button', { name: /Share as artifact/i })).toBeTruthy()
  })

  it('[Bug #7] parseManualVerifyClaims preserves URLs, timestamps, and Windows paths while splitting valid class prefixes', () => {
    const parsed = parseManualVerifyClaims(
      [
        'metric: $4.2M Q1 revenue',
        'https://example.com/q1-report',
        '14:30 Q1 review finished',
        'C:\\docs\\report.md',
        'key:no-space'
      ].join('\n')
    )
    expect(parsed).toEqual([
      { extractionClass: 'metric', extractionText: '$4.2M Q1 revenue' },
      { extractionClass: 'fact', extractionText: 'https://example.com/q1-report' },
      { extractionClass: 'fact', extractionText: '14:30 Q1 review finished' },
      { extractionClass: 'fact', extractionText: 'C:\\docs\\report.md' },
      { extractionClass: 'fact', extractionText: 'key:no-space' }
    ])
  })

  it('[Bug #7] clears validation error on Cancel and omits preselected worktreeId for absolute paths', async () => {
    mocks.listArtifacts.mockResolvedValue({ artifacts: [] })
    mocks.verifyArtifact.mockResolvedValue({
      artifact: makeFullArtifact('art-abs', 'report.md', 'report.md')
    })
    useAppStore.setState({
      activeWorktreeId: 'wt-selected',
      worktreesByRepo: {
        'repo-1': [
          {
            id: 'wt-selected',
            repoId: 'repo-1',
            path: '/tmp/repo-1',
            branch: 'main',
            isArchived: false
          } as never
        ]
      }
    })

    render(
      <TooltipProvider>
        <ArtifactsPage />
      </TooltipProvider>
    )
    await waitFor(() => {
      expect(screen.getByText(/No verified artifacts yet/i)).toBeTruthy()
    })

    // Trigger error, click Cancel, reopen -> stale formError must be cleared.
    fireEvent.click(screen.getAllByRole('button', { name: /Verify \/ Extract File/i })[0]!)
    fireEvent.click(screen.getByRole('button', { name: /Verify locally/i }))
    expect(screen.getByRole('alert')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }))

    fireEvent.click(screen.getAllByRole('button', { name: /Verify \/ Extract File/i })[0]!)
    expect(screen.queryByRole('alert')).toBeNull()

    // Submit an absolute Windows path while a workspace is selected -> worktreeId must be omitted.
    fireEvent.change(screen.getByLabelText(/Local file path/i), {
      target: { value: 'C:\\docs\\report.md' }
    })
    fireEvent.change(screen.getByLabelText(/Claims or quotes to verify/i), {
      target: { value: 'metric: $4.2M' }
    })
    fireEvent.click(screen.getByRole('button', { name: /Verify locally/i }))

    await waitFor(() => {
      expect(mocks.verifyArtifact).toHaveBeenCalled()
    })
    const payload = mocks.verifyArtifact.mock.calls[0]?.[0] as Record<string, unknown>
    expect(payload.filePath).toBe('C:\\docs\\report.md')
    expect(payload.worktreeId).toBeUndefined()
  })

  it('renders Local Verified Artifacts and Cloud Artifacts tabs when pelagoCloudCompatEnabled is true', async () => {
    mocks.listArtifacts.mockResolvedValue({ artifacts: [sampleArtifact] })
    const prevSettings = useAppStore.getState().settings
    useAppStore.setState({
      settings: { ...(prevSettings ?? ({} as never)), pelagoCloudCompatEnabled: true }
    })
    try {
      render(
        <TooltipProvider>
          <ArtifactsPage />
        </TooltipProvider>
      )
      expect(screen.getByRole('tab', { name: /Local Verified Artifacts/i })).toBeTruthy()
      expect(screen.getByRole('tab', { name: /Cloud Artifacts/i })).toBeTruthy()
      await waitFor(() => {
        expect(screen.getByText('Q1 Revenue Audit')).toBeTruthy()
      })
    } finally {
      useAppStore.setState({ settings: prevSettings })
    }
  })

  it('[P3-58] queries the currently selected Pelago Host and supports Paste Text source & Extraction Model Tier selection', async () => {
    setSharedPelagoHostId('runtime:env-remote-42')
    mocks.listArtifacts.mockResolvedValue({ artifacts: [] })
    mocks.extractArtifact.mockResolvedValue({
      artifact: makeFullArtifact('art-pasted-tier', 'Pasted Memo', 'Pasted Memo')
    })

    render(
      <TooltipProvider>
        <ArtifactsPage />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(mocks.listArtifacts).toHaveBeenCalledWith(
        { limit: 200 },
        { kind: 'environment', environmentId: 'env-remote-42' }
      )
    })

    fireEvent.click(screen.getAllByRole('button', { name: /Verify \/ Extract File/i })[0]!)
    fireEvent.click(screen.getByRole('tab', { name: /Extract with AI and cite/i }))
    fireEvent.click(screen.getByRole('radio', { name: /Paste Text/i }))
    fireEvent.change(screen.getByLabelText(/Source text/i), {
      target: { value: 'Q4 revenue hit $8.5M with 22% YoY growth.' }
    })
    fireEvent.change(screen.getByLabelText(/Artifact title/i), {
      target: { value: 'Pasted Memo' }
    })
    fireEvent.change(screen.getByLabelText(/Extraction instructions/i), {
      target: { value: 'Extract revenue and growth' }
    })
    fireEvent.click(screen.getByRole('radio', { name: /Frontier/i }))
    fireEvent.click(screen.getByRole('button', { name: /Extract and cite/i }))

    await waitFor(() => {
      expect(mocks.extractArtifact).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Pasted Memo',
          text: 'Q4 revenue hit $8.5M with 22% YoY growth.',
          sourceLabel: 'Pasted Memo',
          modelSpec: 'tier:frontier',
          instructions: 'Extract revenue and growth'
        }),
        { kind: 'environment', environmentId: 'env-remote-42' }
      )
    })
  })
})
