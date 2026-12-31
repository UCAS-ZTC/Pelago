// @vitest-environment happy-dom
// Regression tests for V22-03: localized pipeline run-level failure banners & formatLocalizedPipelineRunError.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TranslationScopeContext, type Translate } from '@/i18n/use-translate'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

const mocks = vi.hoisted(() => ({
  detailByRunId: new Map<string, { run: PelagoPipelineRun; steps: []; artifacts: [] }>()
}))

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

vi.mock('./pelago-pipelines-client', () => ({
  usePelagoPipelineRunDetail: ({ runId }: { runId: string | null }) => ({
    detail: runId ? (mocks.detailByRunId.get(runId) ?? null) : null,
    loading: false,
    refresh: vi.fn(async () => {})
  }),
  pausePelagoPipelineRun: vi.fn(),
  cancelPelagoPipelineRun: vi.fn(),
  decidePelagoPipelineGate: vi.fn(),
  resumePelagoPipelineRun: vi.fn(),
  startPelagoPipelineRun: vi.fn()
}))

import { PelagoRunTrajectoryPanel } from './PelagoRunTrajectoryPanel'
import { formatLocalizedPipelineRunError } from './pelago-pipeline-localized-messages'

function interpolate(template: string, opts?: Record<string, unknown>): string {
  if (!opts) {
    return template
  }
  return template.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(opts[k] ?? ''))
}

function createZhTranslate(): Translate {
  const zhTemplates: Record<string, string> = {
    'pelago.pipelines.gateReason.jsonFailed': 'JSON 条件校验未通过。',
    'pelago.pipelines.gateReason.jsonMissingKeys': '缺少必填字段：{{keys}}',
    'pelago.pipelines.gateReason.shellPassed': '检查命令通过了。',
    'pelago.pipelines.gateReason.shellTimedOut': '检查命令超过 {{seconds}} 秒没有做完，已停止。',
    'pelago.pipelines.checkFail.shareOnly': '只有 {{pct}}% 和原文对得上',
    'pelago.pipelines.checkFail.withMinShare': '{{what}}（至少要有 {{pct}}% 对得上）',
    'pelago.pipelines.gateReason.shellFailed': '检查命令没通过：{{detail}}',
    'pelago.pipelines.gateReason.shellFailedPlain': '检查命令没通过。',
    'pelago.pipelines.gateReason.groundingFailed': '溯源校验未达标：{{detail}}',
    'pelago.pipelines.runError.gateFailed': '门控「{{title}}」未通过：{{reason}}',
    'pelago.pipelines.runError.gateRejected': '审批已被负责人驳回。',
    'pelago.pipelines.runError.gateRejectedWithNote': '审批已驳回：{{note}}',
    'pelago.pipelines.runError.approvalTimedOut': '审批已超时，本次运行失败。',
    'pelago.pipelines.runError.costCapExceeded': '产线累计成本 ${{cost}} 已达到成本上限（${{cap}}）。',
    'pelago.pipelines.runError.maxDurationExceeded': '产线运行超出最大时长限制（{{ms}}ms）。',
    'pelago.pipelines.runError.maxStepsExceeded': '产线运行超出最大步骤执行次数限制（{{max}}）。',
    'pelago.pipelines.runError.canceledByOwner': '已由负责人取消。',
    'pelago.pipelines.runError.runCanceled': '产线运行已取消。',
    'pelago.pipelines.runError.parentCanceled': '父产线已取消：{{reason}}',
    'pelago.pipelines.runError.pausedByOwner': '已由负责人暂停。',
    'pelago.pipelines.runError.hostRestarted': '步骤执行期间主机重启，已中断。',
    'pelago.pipelines.runError.loopExhausted': '循环「{{title}}」已耗尽 {{max}} 次迭代：{{feedback}}',
    'pelago.pipelines.runError.stepBotNotFound': '步骤「{{title}}」未找到目标成员：{{target}}',
    'pelago.pipelines.runError.stepBotPaused': '步骤「{{title}}」无法执行：成员「{{bot}}」已暂停。',
    'pelago.artifacts.sourceFileNotFound': '源文件不存在或无法访问：{{path}}'
  }
  return ((key: string, fallback?: string, opts?: Record<string, unknown>) =>
    interpolate(zhTemplates[key] ?? fallback ?? key, opts)) as Translate
}

const ZH_TRANSLATE = createZhTranslate()
const ZH_SCOPE_VALUE = { t: ZH_TRANSLATE, intlLocale: 'zh-CN' }

afterEach(() => {
  cleanup()
  mocks.detailByRunId.clear()
  vi.clearAllMocks()
})

describe('V22-03: formatLocalizedPipelineRunError & Run Trajectory Error Banner', () => {
  it('localizes gate failures (reusing formatLocalizedGateReason) and common backend run errors into Chinese', () => {
    const zhT = createZhTranslate()

    expect(
      formatLocalizedPipelineRunError(
        zhT,
        'Gate "0-Token JSON条件门" failed: JSON condition evaluated to false.'
      )
    ).toBe('门控「0-Token JSON条件门」未通过：JSON 条件校验未通过。')

    expect(
      formatLocalizedPipelineRunError(
        zhT,
        'Gate "Schema校验" failed: Missing required keys: readyForFix, summary'
      )
    ).toBe('门控「Schema校验」未通过：缺少必填字段：“readyForFix”, the result')

    expect(
      formatLocalizedPipelineRunError(
        zhT,
        'Gate "Lint门" failed: Shell gate timed out after 30000ms'
      )
    ).toBe('门控「Lint门」未通过：检查命令超过 30 秒没有做完，已停止。')

    expect(
      formatLocalizedPipelineRunError(
        zhT,
        'Gate "Lint门" failed: Shell gate exited 1 (expected 0): lint failed'
      )
    ).toBe('门控「Lint门」未通过：检查命令没通过：lint failed')

    expect(
      formatLocalizedPipelineRunError(
        zhT,
        'Gate "Lint门" failed: Shell gate exited 1 (expected 0): '
      )
    ).toBe('门控「Lint门」未通过：检查命令没通过。')

    expect(
      formatLocalizedPipelineRunError(zhT, 'Gate "Lint门" failed: Shell gate exited 0')
    ).toBe('门控「Lint门」未通过：检查命令通过了。')

    expect(
      formatLocalizedPipelineRunError(
        zhT,
        'Gate "溯源校验" failed: Grounding gate missed: groundingRate 0.50 < 0.90'
      )
    ).toBe('门控「溯源校验」未通过：溯源校验未达标：只有 50% 和原文对得上（至少要有 90% 对得上）')

    expect(
      formatLocalizedPipelineRunError(zhT, 'Pipeline cost $1.2500 reached maxTotalCostUsd ($1).')
    ).toBe('产线累计成本 $1.2500 已达到成本上限（$1）。')

    expect(
      formatLocalizedPipelineRunError(zhT, 'Pipeline run exceeded maxDurationMs (60000ms).')
    ).toBe('产线运行超出最大时长限制（60000ms）。')

    expect(
      formatLocalizedPipelineRunError(zhT, 'Pipeline run exceeded max step executions (60).')
    ).toBe('产线运行超出最大步骤执行次数限制（60）。')

    expect(formatLocalizedPipelineRunError(zhT, 'Canceled by owner.')).toBe('已由负责人取消。')
    expect(formatLocalizedPipelineRunError(zhT, 'Canceled by owner')).toBe('已由负责人取消。')
    expect(formatLocalizedPipelineRunError(zhT, 'Pipeline run canceled.')).toBe('产线运行已取消。')
    expect(
      formatLocalizedPipelineRunError(zhT, 'Parent pipeline canceled: Canceled by owner.')
    ).toBe('父产线已取消：已由负责人取消。')

    expect(formatLocalizedPipelineRunError(zhT, 'Gate rejected by owner.')).toBe(
      '审批已被负责人驳回。'
    )
    expect(formatLocalizedPipelineRunError(zhT, 'Gate rejected: needs edits')).toBe(
      '审批已驳回：needs edits'
    )
    expect(formatLocalizedPipelineRunError(zhT, 'Human approval gate timed out.')).toBe(
      '审批已超时，本次运行失败。'
    )
    expect(
      formatLocalizedPipelineRunError(zhT, 'Human approval gate timed out and the run has failed.')
    ).toBe('审批已超时，本次运行失败。')

    expect(
      formatLocalizedPipelineRunError(
        zhT,
        'Loop "复核循环" exhausted 3 iterations: JSON condition evaluated to false.'
      )
    ).toBe('循环「复核循环」已耗尽 3 次迭代：JSON 条件校验未通过。')

    expect(
      formatLocalizedPipelineRunError(zhT, 'Step "审查" target bot not found: $qa')
    ).toBe('步骤「审查」未找到目标成员：$qa')
    expect(
      formatLocalizedPipelineRunError(zhT, 'Step "审查" cannot run because bot "QA" is paused.')
    ).toBe('步骤「审查」无法执行：成员「QA」已暂停。')
    expect(formatLocalizedPipelineRunError(zhT, 'Paused by owner')).toBe('已由负责人暂停。')
    expect(formatLocalizedPipelineRunError(zhT, 'Host restarted while step was in flight.')).toBe(
      '步骤执行期间主机重启，已中断。'
    )

    // R1-41: clean & raw ENOENT missing-source-file localization.
    expect(
      formatLocalizedPipelineRunError(
        zhT,
        'Source file not found or inaccessible: "D:\\demo\\missing.md".'
      )
    ).toBe('源文件不存在或无法访问：D:\\demo\\missing.md')
    expect(
      formatLocalizedPipelineRunError(
        zhT,
        "ENOENT: no such file or directory, realpath 'D:\\demo\\missing.md'"
      )
    ).toBe('源文件不存在或无法访问：D:\\demo\\missing.md')

    // Unknown/custom errors fall back verbatim without modification.
    expect(formatLocalizedPipelineRunError(zhT, 'Upstream 503 service unavailable')).toBe(
      'Upstream 503 service unavailable'
    )
  })

  it('renders the localized Chinese run error banner inside PelagoRunTrajectoryPanel', () => {
    const failedRun = {
      runId: 'run-gate-fail',
      pipelineId: 'pipe-1',
      pipelineName: '测试产线',
      status: 'failed',
      input: {},
      state: {},
      cursor: { completedNodeIds: ['s1'], loopIterations: {}, totalStepExecutions: 2 },
      totalCostUsd: 0.01,
      startedAt: 1000,
      updatedAt: 2000,
      settledAt: 2000,
      errorMessage: 'Gate "0-Token JSON条件门" failed: JSON condition evaluated to false.',
      pausedReason: null,
      dryRunSinks: false
    } as PelagoPipelineRun

    mocks.detailByRunId.set(failedRun.runId, { run: failedRun, steps: [], artifacts: [] })

    render(
      <TranslationScopeContext.Provider value={ZH_SCOPE_VALUE}>
        <PelagoRunTrajectoryPanel
          runs={[failedRun]}
          selectedRunId={failedRun.runId}
          bots={[]}
          hostId="local"
          target={{ kind: 'local' }}
          offline={false}
          onSelectRun={vi.fn()}
          onOpenEval={vi.fn()}
          onInspectEvidence={vi.fn()}
          onMutated={vi.fn()}
        />
      </TranslationScopeContext.Provider>
    )

    expect(screen.getByText('JSON 条件校验未通过。')).toBeTruthy()
    expect(screen.getByText(/0-Token JSON条件门/)).toBeTruthy()
    expect(
      screen.queryByText(/JSON condition evaluated to false/)
    ).toBeNull()
  })
})
