// @vitest-environment happy-dom
// Regression tests for Round 3 Area F renderer fixes (F-03, F-04, F-05, F-07).
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { buildPipelineBlueprintFilename, parsePelagoPipelineBlueprintJson } from '../../../../shared/ztc-bots/pelago-pipeline-blueprint-export'

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  warning: vi.fn()
}))

vi.mock('sonner', () => ({ toast: toastMocks }))

import { PelagoOfficeSnapshotView } from '../pelago-evidence/PelagoOfficeSnapshotView'
import { PelagoPipelineCard } from './PelagoPipelineCard'
import { formatPipelineCostCapUsd } from './pelago-pipeline-status-styles'
import { PelagoPipelineEvalReportCard } from './PelagoPipelineEvalReportCard'
import { PelagoRunTrajectoryActions } from './PelagoRunTrajectoryActions'
import {
  formatLocalizedBlueprintError,
  formatLocalizedGateReason
} from './pelago-pipeline-localized-messages'
import { downloadPipelineRunReport, safeReportFilename } from './pelago-pipeline-run-export'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  toastMocks.success.mockReset()
  toastMocks.error.mockReset()
})

describe('Round 3 Area F Renderer Fixes (F-03, F-04, F-05, F-07)', () => {
  it('[F-03] preserves CJK filenames & full 21-char runId, uses 60s blob revoke delay, and shows export toasts', () => {
    const runId21 = 'prun_1234567890abcdef' // 21 chars
    expect(safeReportFilename('华东区财报审计流水线', runId21, 'md')).toBe(
      `pelago-华东区财报审计流水线-${runId21}.md`
    )
    expect(safeReportFilename('Q1: Risk / Triage?*<>|"', runId21, 'json')).toBe(
      `pelago-Q1-Risk-Triage-${runId21}.json`
    )
    expect(safeReportFilename('CON', runId21, 'md')).toBe(`pelago-pipeline-${runId21}.md`)
    expect(buildPipelineBlueprintFilename('月度财报审计流水线')).toBe(
      '月度财报审计流水线.pelago-pipeline.json'
    )

    vi.useFakeTimers()
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-report')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    const run = {
      runId: runId21,
      pipelineId: 'p1',
      pipelineName: '华东区审计',
      status: 'completed',
      input: {},
      state: {},
      cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1 },
      totalCostUsd: 0.0042,
      createdAt: 1000,
      startedAt: 1000,
      updatedAt: 2000,
      settledAt: 2000,
      errorMessage: null,
      pausedReason: null,
      dryRunSinks: false
    } as unknown as PelagoPipelineRun
    const step = {
      stepExecId: 's1',
      runId: runId21,
      nodeId: 'n1',
      nodeTitle: 'Step 1',
      nodeKind: 'agent_step',
      iteration: 1,
      attempt: 1,
      status: 'completed',
      executionMode: 'direct_http',
      botId: null,
      modelUsed: 'fake-local@fake-chat',
      costUsd: 0.0042,
      artifactIds: [],
      output: { summary: 'Done' },
      gateResult: null,
      errorMessage: null
    } as unknown as PelagoPipelineStepExecution

    const filename = downloadPipelineRunReport(run, [step], [], 'md')
    expect(filename).toBe(`pelago-华东区审计-${runId21}.md`)
    expect(createUrl).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(10_000)
    expect(revokeUrl).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50_000)
    expect(revokeUrl).toHaveBeenCalledWith('blob:mock-report')

    render(
      <PelagoRunTrajectoryActions
        run={run}
        steps={[step]}
        bots={[]}
        target={{ kind: 'local' }}
        offline={false}
        busy={false}
        onRunAction={async (fn) => {
          await fn()
        }}
        onSelectRun={vi.fn()}
        onOpenEval={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Export \.md/i }))
    fireEvent.click(screen.getByRole('button', { name: /Export \.json/i }))
    expect(toastMocks.success).toHaveBeenCalledTimes(2)
    expect(toastMocks.success.mock.calls[0]?.[0]).toContain(`pelago-华东区审计-${runId21}.md`)
    expect(toastMocks.success.mock.calls[1]?.[0]).toContain(`pelago-华东区审计-${runId21}.json`)
  })

  it('[F-04] renders eval compare ArrowRight with shrink-0 so it never collapses to 0px', () => {
    const report: PelagoPipelineEvalReport = {
      evalId: 'peval_1',
      pipelineId: 'p1',
      pipelineName: 'Audit',
      status: 'completed',
      overrides: [],
      cases: [],
      aggregate: {
        completedCases: 1,
        totalCases: 1,
        avgGroundingDelta: 0,
        baselineGatePassRate: 1,
        candidateGatePassRate: 1,
        avgIterationsDelta: 0,
        avgTrajectoryMatchRate: 1,
        avgOutputSimilarityScore: 0.95,
        totalBaselineCostUsd: 0.02,
        totalCandidateCostUsd: 0.005,
        totalCostSavingsPct: 75,
        avgLatencyDeltaMs: -100
      },
      createdAt: 1,
      updatedAt: 2,
      settledAt: 2
    }
    const { container } = render(<PelagoPipelineEvalReportCard report={report} />)
    const svgs = Array.from(container.querySelectorAll('svg'))
    const arrow = svgs.find((svg) => svg.getAttribute('class')?.includes('size-2.5'))
    expect(arrow).toBeTruthy()
    expect(arrow?.getAttribute('class')).toContain('shrink-0')
  })

  it('[F-05] formats small cost caps (< $0.01) accurately instead of rounding to $0.00', () => {
    expect(formatPipelineCostCapUsd(0.001)).toBe('0.001')
    expect(formatPipelineCostCapUsd(0.0015)).toBe('0.0015')
    expect(formatPipelineCostCapUsd(0.01)).toBe('0.01')
    expect(formatPipelineCostCapUsd(2.5)).toBe('2.50')

    const pipeline: PelagoPipelineDefinition = {
      pipelineId: 'pipe-cap',
      name: 'Small Cap Pipeline',
      description: null,
      version: 1,
      enabled: true,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [{ id: 's1', kind: 'agent_step', title: 'Step', botTarget: '$chief', promptTemplate: 'Hi' }]
      },
      defaultState: {},
      schedule: null,
      maxTotalCostUsd: 0.001,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    }
    render(
      <PelagoPipelineCard
        pipeline={pipeline}
        lastRun={null}
        bots={[]}
        offline={false}
        runningBusy={false}
        onRun={vi.fn()}
        onToggle={vi.fn()}
        onEdit={vi.fn()}
        onDuplicate={vi.fn()}
        onExport={vi.fn()}
        onDelete={vi.fn()}
        onInspectRun={vi.fn()}
      />
    )
    expect(screen.getByText('Cap $0.001')).toBeTruthy()
    expect(screen.queryByText('Cap $0.00')).toBeNull()
  })

  it('[F-07] localizes Office PPTX slide/intro badges, gate reasons (code + legacy), and blueprint import errors', () => {
    render(
      <PelagoOfficeSnapshotView
        kind="pptx"
        label="deck.pptx"
        text={'Overview text\n\n--- Slide 1 ---\nRevenue grew 20%'}
      />
    )
    expect(screen.getByText('Intro')).toBeTruthy()
    expect(screen.getByText('Slide 1')).toBeTruthy()

    const zhT = ((key: string, fallback: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'pelago.pipelines.gateReason.jsonPassed': 'JSON 条件门已通过（0 Token）。',
        'pelago.pipelines.gateReason.jsonMissingKeys': `缺少必填字段：${String(opts?.keys ?? '')}`,
        'pelago.pipelines.gateReason.groundingPassed': `已通过 · 溯源率 ${String(opts?.pct ?? '')}%（${String(opts?.grounded ?? '')}/${String(opts?.total ?? '')} 条陈述）`,
        'pelago.pipelines.importErrorInvalidJson': '流水线蓝图 JSON 语法无效。',
        'pelago.pipelines.importErrorSchemaInvalid': `流水线蓝图格式无效：${String(opts?.detail ?? '')}`
      }
      return map[key] ?? fallback
    }) as never

    expect(
      formatLocalizedGateReason(zhT, {
        reason: 'JSON condition gate passed (0 tokens).',
        reasonCode: 'json_passed'
      })
    ).toBe('JSON 条件门已通过（0 Token）。')
    // Legacy persisted run without reasonCode also localizes cleanly.
    expect(
      formatLocalizedGateReason(zhT, { reason: 'Missing required keys: prev.summary' })
    ).toBe('缺少必填字段：prev.summary')
    expect(
      formatLocalizedGateReason(zhT, { reason: 'Passed · groundingRate 95% (19/20 claims)' })
    ).toBe('已通过 · 溯源率 95%（19/20 条陈述）')

    const badJson = parsePelagoPipelineBlueprintJson('{not valid json')
    expect(badJson.ok).toBe(false)
    if (!badJson.ok) {
      expect(badJson.errorCode).toBe('invalid_json')
      expect(formatLocalizedBlueprintError(zhT, badJson)).toBe('流水线蓝图 JSON 语法无效。')
    }
    const badSchema = parsePelagoPipelineBlueprintJson('{"schemaVersion":99}')
    expect(badSchema.ok).toBe(false)
    if (!badSchema.ok) {
      expect(badSchema.errorCode).toBe('schema_invalid')
      expect(formatLocalizedBlueprintError(zhT, badSchema)).toContain('流水线蓝图格式无效：')
    }
  })
})
