// @vitest-environment happy-dom
// UI & blueprint regression tests for R3-3: all 7 rebuilt SOP blueprints, required workspace + auto-test preview,
// and non-Git folder snapshot Diff / Apply / Rollback / Discard card.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { validatePipelineAstStructure } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import { analyzePipelineSecurityScope } from '../../../../shared/ztc-bots/pelago-pipeline-security-scope'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PELAGO_PIPELINE_BLUEPRINTS } from './pelago-pipeline-blueprints'
import { PelagoPipelineRunInputDialog } from './PelagoPipelineRunInputDialog'
import { PelagoRunWorkspaceChangesCard } from './PelagoRunWorkspaceChangesCard'
import {
  applyPelagoPipelineRunChanges,
  detectPelagoPipelineTestCommand,
  discardPelagoPipelineRunChanges,
  getPelagoPipelineRunDiff,
  rollbackPelagoPipelineRunChanges
} from './pelago-pipelines-client'

vi.mock('./pelago-pipelines-client', () => ({
  detectPelagoPipelineTestCommand: vi.fn(async () => ({
    command: 'python -m unittest discover',
    stack: 'python',
    packageManager: 'unittest',
    reason: 'Detected Python unittest suite.'
  })),
  getPelagoPipelineRunDiff: vi.fn(async () => ({
    kind: 'folder_snapshot',
    runId: 'prun_snap_ui_1',
    status: 'staged',
    sourceDir: 'D:/demo/plain-folder',
    sandboxDir: 'D:/userdata/pelago-pipeline-snapshots/prun_snap_ui_1/sandbox',
    changedFileCount: 2,
    addedLines: 5,
    removedLines: 1,
    files: [
      { path: 'main.py', status: 'modified', addedLines: 2, removedLines: 1 },
      { path: 'report.md', status: 'added', addedLines: 3, removedLines: 0 }
    ],
    conflicts: [],
    diffPreview: '--- a/main.py\n+++ b/main.py\n@@ -1,1 +1,2 @@\n-old\n+new\n+line2',
    appliedAt: null,
    rolledBackAt: null,
    discardedAt: null
  })),
  applyPelagoPipelineRunChanges: vi.fn(async () => ({
    snapshot: { status: 'applied' },
    appliedCount: 2,
    added: 1,
    modified: 1,
    deleted: 0
  })),
  rollbackPelagoPipelineRunChanges: vi.fn(async () => ({
    snapshot: { status: 'rolled_back' },
    restoredCount: 1,
    removedCount: 1
  })),
  discardPelagoPipelineRunChanges: vi.fn(async () => ({
    snapshot: { status: 'discarded' }
  }))
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('R3-3: All 7 Built-in SOP Blueprints Verification', () => {
  it('validates AST structure and closed-loop contracts across all 7 built-in SOP blueprints', () => {
    expect(PELAGO_PIPELINE_BLUEPRINTS).toHaveLength(7)

    for (const bp of PELAGO_PIPELINE_BLUEPRINTS) {
      const roleBindings = Object.fromEntries(bp.roles.map((r) => [r.slotId, 'bot-1']))
      const root = bp.buildRootNode({ ...roleBindings, a2aPeer: 'peer_1' })
      expect(validatePipelineAstStructure(root, bp.defaultState, bp.id)).toBeNull()
      expect(bp.defaultState && Object.keys(bp.defaultState).length).toBeGreaterThan(0)
    }

    // 1. research-verify-card: gather-if-missing branch + grounded loop
    const research = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'research-verify-card')!
    const researchRoot = research.buildRootNode({ scout: 'b1' })
    expect(researchRoot.steps[0]?.kind).toBe('branch')
    expect(researchRoot.steps[0]?.id).toBe('gather-if-missing')

    // 2. code-review-loop: requiresWorkspace + auto_test + final card summary
    const code = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'code-review-loop')!
    expect(code.requiresWorkspace).toBe(true)
    const codeRoot = code.buildRootNode({ builder: 'b1', reviewer: 'b2' })
    expect(codeRoot.steps.map((s) => s.id)).toEqual(['fix-loop', 'publish-code-summary'])

    // 3. multi-source-briefing: tool-capable delegation scouts
    const briefing = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'multi-source-briefing')!
    const briefingRoot = briefing.buildRootNode({ scoutA: 'b1', scoutB: 'b2', editor: 'b3' })
    const parallel = briefingRoot.steps[0]
    expect(parallel?.kind).toBe('parallel')
    if (parallel?.kind === 'parallel') {
      for (const br of parallel.branches) {
        expect(br.kind).toBe('agent_step')
        if (br.kind === 'agent_step') {
          expect(br.executionMode).toBe('delegation')
        }
      }
    }

    // 4. extract-audit-alert: gather fallback + approval timeoutMs + dynamic status
    const audit = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'extract-audit-alert')!
    const auditRoot = audit.buildRootNode({ analyst: 'b1' })
    expect(auditRoot.steps[0]?.id).toBe('audit-gather-if-missing')
    const signoff = auditRoot.steps[2]
    expect(signoff?.kind).toBe('gate_step')
    if (signoff?.kind === 'gate_step' && signoff.gate.kind === 'human_approval') {
      expect(signoff.gate.timeoutMs).toBeGreaterThan(0)
    }

    // 5. risk-triage-branch: delegation triage + schema gate + canonical 'error' card status (NOT 'alert')
    const risk = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'risk-triage-branch')!
    const riskRoot = risk.buildRootNode({ analyst: 'b1', chief: 'b2' })
    expect(riskRoot.steps[0]?.kind).toBe('agent_step')
    if (riskRoot.steps[0]?.kind === 'agent_step') {
      expect(riskRoot.steps[0].executionMode).toBe('delegation')
    }
    expect(riskRoot.steps[1]?.id).toBe('triage-schema-gate')
    const branch = riskRoot.steps[2]
    expect(branch?.kind).toBe('branch')
    if (branch?.kind === 'branch') {
      const esc = branch.thenSteps[0]
      expect(esc?.kind).toBe('agent_step')
      if (esc?.kind === 'agent_step') {
        const cardSink = esc.sinks?.find((s) => s.kind === 'upsert_card')
        expect(cardSink?.kind === 'upsert_card' && cardSink.statusTemplate).toBe('error')
      }
    }

    // 6. partner-a2a-audit: gather fallback + inputTemplate forwarding topic/context/sourceText
    const partner = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'partner-a2a-audit')!
    const partnerRoot = partner.buildRootNode({ chief: 'b1', a2aPeer: 'peer_x' })
    expect(partnerRoot.steps[0]?.id).toBe('partner-gather-if-missing')
    const pLoop = partnerRoot.steps[1]
    if (pLoop?.kind === 'loop') {
      const rem = pLoop.body[0]
      expect(rem?.kind).toBe('remote_agent_step')
      if (rem?.kind === 'remote_agent_step') {
        expect(rem.inputTemplate).toMatchObject({
          topic: '{{input.topic}}',
          sourceText: '{{input.sourceText}}{{steps.partner-source-gather.summary}}'
        })
      }
    }

    // 7. a2a-readonly-brief: MUST remain A2A-exposure safe (direct_http + stateless + 0 sinks)
    const a2a = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'a2a-readonly-brief')!
    const a2aRoot = a2a.buildRootNode({ analyst: 'b1' })
    const a2aDef: PelagoPipelineDefinition = {
      pipelineId: a2a.id,
      name: 'A2A Read-Only',
      description: null,
      version: 1,
      enabled: true,
      rootNode: a2aRoot,
      defaultState: a2a.defaultState ?? {},
      maxTotalCostUsd: 1,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 2,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    }
    const a2aScope = analyzePipelineSecurityScope([a2aDef], a2aRoot, a2aDef.pipelineId)
    expect(a2aScope.hasShell).toBe(false)
    expect(a2aScope.hasWriteFile).toBe(false)
    expect(a2aScope.hasIm).toBe(false)
    expect(a2aScope.hasSharedSink).toBe(false)
    expect(a2aScope.hasRemote).toBe(false)
    expect(a2aScope.hasToolCapableAgentStep).toBe(false)
    expect(a2aRoot.steps[0]?.kind === 'agent_step' && a2aRoot.steps[0].personaMode).toBe('stateless')
  })
})

describe('R3-3: Non-Git Folder Snapshot UI & Required Workspace Run Dialog', () => {
  it('renders folder snapshot staged diff preview and executes Apply & Discard actions', async () => {
    const run: PelagoPipelineRun = {
      runId: 'prun_snap_ui_1',
      pipelineId: 'code-review-loop',
      pipelineVersion: 1,
      pipelineName: 'Code Review Loop',
      status: 'completed',
      pausedReason: null,
      pauseRequested: false,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true,
      initiatedByBotId: null,
      correlationId: 'c1',
      parentRunId: null,
      pipelineDepth: 0,
      dryRunSinks: false,
      modelOverrides: [],
      worktreeId: 'folder:f1',
      input: {},
      state: {},
      cursor: {
        completedNodeIds: [],
        loopIterations: {},
        totalStepExecutions: 1,
        folderSnapshot: {
          runId: 'prun_snap_ui_1',
          sourceDir: 'D:/demo/plain-folder',
          sandboxDir: 'D:/userdata/pelago-pipeline-snapshots/prun_snap_ui_1/sandbox',
          manifestPath: 'D:/userdata/pelago-pipeline-snapshots/prun_snap_ui_1/manifest.json',
          backupDir: 'D:/userdata/pelago-pipeline-snapshots/prun_snap_ui_1/pre-apply-backup',
          createdAt: 1,
          fileCount: 2,
          totalBytes: 120,
          status: 'staged',
          changedFileCount: 2
        }
      },
      artifactIds: [],
      output: null,
      errorMessage: null,
      totalCostUsd: 0.01,
      startedAt: 1,
      updatedAt: 2,
      settledAt: 2,
      createdAt: 1
    }

    const onRunAction = vi.fn(async (fn: () => Promise<unknown>) => {
      await fn()
    })

    render(
      <PelagoRunWorkspaceChangesCard
        run={run}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={onRunAction}
      />
    )

    expect(await screen.findByText(/Non-Git Folder Snapshot/i)).toBeTruthy()
    expect(screen.getByText(/Isolated Snapshot/i)).toBeTruthy()
    expect(screen.getByText(/\+ main\.py|~ main\.py/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Apply to Live Folder/i }))
    await waitFor(() => {
      expect(applyPelagoPipelineRunChanges).toHaveBeenCalledWith(
        'prun_snap_ui_1',
        { force: false },
        { kind: 'local' }
      )
    })

    fireEvent.click(screen.getByRole('button', { name: /Discard/i }))
    await waitFor(() => {
      expect(discardPelagoPipelineRunChanges).toHaveBeenCalledWith('prun_snap_ui_1', {
        kind: 'local'
      })
    })

    // Applied state shows 1-Click Rollback
    vi.mocked(getPelagoPipelineRunDiff).mockResolvedValueOnce({
      kind: 'folder_snapshot',
      runId: 'prun_snap_ui_1',
      status: 'applied',
      sourceDir: 'D:/demo/plain-folder',
      sandboxDir: 'D:/userdata/pelago-pipeline-snapshots/prun_snap_ui_1/sandbox',
      changedFileCount: 2,
      addedLines: 5,
      removedLines: 1,
      files: [{ path: 'main.py', status: 'modified', addedLines: 2, removedLines: 1 }],
      conflicts: [],
      diffPreview: '+new',
      appliedAt: 100,
      rolledBackAt: null,
      discardedAt: null
    })
    cleanup()
    render(
      <PelagoRunWorkspaceChangesCard
        run={{
          ...run,
          cursor: {
            ...run.cursor,
            folderSnapshot: { ...run.cursor.folderSnapshot!, status: 'applied' }
          }
        }}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={onRunAction}
      />
    )
    const rollbackBtn = await screen.findByRole('button', { name: /1-Click Rollback/i })
    fireEvent.click(rollbackBtn)
    await waitFor(() => {
      expect(rollbackPelagoPipelineRunChanges).toHaveBeenCalledWith('prun_snap_ui_1', {
        kind: 'local'
      })
    })
  })

  it('blocks running a requiresWorkspace pipeline without a workspace and previews auto-detected test command when selected', async () => {
    const codeBp = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'code-review-loop')!
    const pipe: PelagoPipelineDefinition = {
      pipelineId: 'code-review-loop',
      name: 'Code Loop',
      description: null,
      version: 1,
      enabled: true,
      requiresWorkspace: true,
      rootNode: codeBp.buildRootNode({ builder: 'b1', reviewer: 'b2' }),
      defaultState: codeBp.defaultState ?? {},
      maxTotalCostUsd: 2,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    }

    render(
      <PelagoPipelineRunInputDialog
        pipeline={pipe}
        hostId="local"
        target={{ kind: 'local' }}
        initialWorktreeId={null}
        offline={false}
        busy={false}
        onClose={vi.fn()}
        onRun={vi.fn(async () => true)}
      />
    )
    const runBtn = screen.getByRole('button', { name: /^Run$/i }) as HTMLButtonElement
    expect(runBtn.disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toMatch(/requires a Git repository or local folder/i)

    cleanup()
    render(
      <PelagoPipelineRunInputDialog
        pipeline={pipe}
        hostId="local"
        target={{ kind: 'local' }}
        initialWorktreeId="wt-python-1"
        offline={false}
        busy={false}
        onClose={vi.fn()}
        onRun={vi.fn(async () => true)}
      />
    )
    const enabledRunBtn = screen.getByRole('button', { name: /^Run$/i }) as HTMLButtonElement
    expect(enabledRunBtn.disabled).toBe(false)
    await waitFor(() => {
      expect(detectPelagoPipelineTestCommand).toHaveBeenCalledWith('wt-python-1', { kind: 'local' })
      expect(screen.getByText(/python -m unittest discover/i)).toBeTruthy()
    })
  })
})
