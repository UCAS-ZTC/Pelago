// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineDefinition,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineCard } from './PelagoPipelineCard'
import { PelagoPipelineStepEditor } from './PelagoPipelineStepEditor'
import { PelagoRunStepTimeline } from './PelagoRunStepTimeline'
import { buildComposerUpsertPayload } from './pelago-pipeline-composer-payload'

afterEach(() => {
  cleanup()
})

function makePipeline(steps: PelagoPipelineDefinition['rootNode']['steps']): PelagoPipelineDefinition {
  return {
    pipelineId: 'pipe-titles',
    name: 'Daily Review',
    description: null,
    version: 1,
    enabled: true,
    rootNode: { id: 'root', kind: 'sequence', steps },
    defaultState: {},
    schedule: null,
    maxTotalCostUsd: 2,
    maxDurationMs: 60_000,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

describe('workflow step default titles in cards, run history, and composer', () => {
  it('displays derived prompt summaries on pipeline cards without mutating saved default titles', () => {
    const pipeline = makePipeline([
      {
        id: 's1',
        kind: 'agent_step',
        title: '步骤 1',
        botTarget: '$chief',
        promptTemplate: '## 汇总今天所有门店的销售报表并标出异常\n{{input.date}}'
      },
      {
        id: 's2',
        kind: 'agent_step',
        title: '老板审阅',
        botTarget: '$chief',
        promptTemplate: 'Rewrite into three short bullet points for the weekly email'
      },
      {
        id: 's3',
        kind: 'agent_step',
        title: '步骤 3',
        botTarget: '$chief',
        promptTemplate: '{{prev.summary}}'
      }
    ])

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

    expect(screen.getByText('汇总今天所有门店的销售报…')).toBeTruthy()
    expect(screen.getByText('老板审阅')).toBeTruthy()
    expect(screen.getByText('步骤 3')).toBeTruthy()
    // Saved definition object stays untouched.
    expect(pipeline.rootNode.steps[0]!.title).toBe('步骤 1')
  })

  it('displays derived titles for default-named steps in run history using pipeline prompt or renderedPrompt', () => {
    const steps: PelagoPipelineStepExecution[] = [
      {
        stepExecId: 'exec-1',
        runId: 'run-1',
        nodeId: 's1',
        nodeTitle: '步骤 1',
        nodeKind: 'agent_step',
        iteration: 1,
        attempt: 1,
        status: 'completed',
        executionMode: 'direct_http',
        botId: null,
        modelUsed: 'mock@m1',
        delegationId: null,
        sessionId: null,
        input: null,
        renderedPrompt: 'Long expanded text from previous run',
        output: { summary: 'ok' },
        artifactIds: [],
        verification: null,
        gateResult: null,
        feedback: null,
        errorMessage: null,
        costUsd: 0.001,
        startedAt: 1000,
        finishedAt: 2000,
        updatedAt: 2000
      },
      {
        stepExecId: 'exec-2',
        runId: 'run-1',
        nodeId: 's2',
        nodeTitle: 'Step 2',
        nodeKind: 'agent_step',
        iteration: 1,
        attempt: 1,
        status: 'completed',
        executionMode: 'direct_http',
        botId: null,
        modelUsed: 'mock@m1',
        delegationId: null,
        sessionId: null,
        input: null,
        renderedPrompt: 'Summarize all customer questions received today and group by urgency',
        output: { summary: 'ok' },
        artifactIds: [],
        verification: null,
        gateResult: null,
        feedback: null,
        errorMessage: null,
        costUsd: 0.001,
        startedAt: 2000,
        finishedAt: 3000,
        updatedAt: 3000
      },
      {
        stepExecId: 'exec-3',
        runId: 'run-1',
        nodeId: 's3',
        nodeTitle: 'Custom Name',
        nodeKind: 'agent_step',
        iteration: 1,
        attempt: 1,
        status: 'completed',
        executionMode: 'direct_http',
        botId: null,
        modelUsed: 'mock@m1',
        delegationId: null,
        sessionId: null,
        input: null,
        renderedPrompt: 'Something else entirely',
        output: { summary: 'ok' },
        artifactIds: [],
        verification: null,
        gateResult: null,
        feedback: null,
        errorMessage: null,
        costUsd: 0.001,
        startedAt: 3000,
        finishedAt: 4000,
        updatedAt: 4000
      }
    ]
    const pipeline = makePipeline([
      {
        id: 's1',
        kind: 'agent_step',
        title: '步骤 1',
        botTarget: '$chief',
        promptTemplate: '核对财务表格里的合计金额'
      }
    ])

    render(
      <PelagoRunStepTimeline
        steps={steps}
        pipelineRootNode={pipeline.rootNode}
        bots={[]}
        onInspectEvidence={vi.fn()}
      />
    )

    expect(screen.getByText('核对财务表格里的合计金额')).toBeTruthy()
    expect(screen.getByText('Summarize all customer questions received today…')).toBeTruthy()
    expect(screen.getByText('Custom Name')).toBeTruthy()
  })

  it('updates composer step placeholder live from instruction and resolves defaults only for new steps on save', () => {
    function EditorHarness() {
      const [node, setNode] = useState<PelagoPipelineAgentStepNode>({
        id: 'step-new',
        kind: 'agent_step',
        title: 'Step 1',
        botTarget: '$chief',
        promptTemplate: ''
      })
      return (
        <PelagoPipelineStepEditor
          node={node}
          index={0}
          total={1}
          bots={[]}
          onChange={(next) => {
            if (next.kind === 'agent_step') {
              setNode(next)
            }
          }}
          onRemove={vi.fn()}
        />
      )
    }

    render(<EditorHarness />)
    const titleInput = screen.getByPlaceholderText('Step 1') as HTMLInputElement
    expect(titleInput.value).toBe('')
    const promptBox = screen.getByPlaceholderText('Tell the employee what to do in this step')
    fireEvent.change(promptBox, {
      target: { value: 'Check the sales table totals and flag outliers' }
    })
    expect(titleInput.placeholder).toBe('Check the sales table totals and…')

    // Typing a custom name keeps it intact even if it starts like a default name.
    fireEvent.change(titleInput, { target: { value: 'Step 1' } })
    expect(titleInput.value).toBe('Step 1')

    // New workflow saves derived titles; editing an existing workflow leaves saved step titles intact.
    const existing = makePipeline([
      {
        id: 'old-1',
        kind: 'agent_step',
        title: '步骤 1',
        botTarget: '$chief',
        promptTemplate: '核对账单'
      }
    ])
    const baseParams = {
      name: 'My Flow',
      description: '',
      maxTotalCostUsd: '',
      maxConcurrentRuns: '2',
      runWorktreeId: '__shared_exports__',
      scheduleEnabled: false,
      scheduleCron: '@daily',
      scheduleTimezone: '',
      scheduleCatchUpMinutes: 0,
      scheduleSkipIfRunning: true,
      scheduleInputEntries: [],
      defaultStateEntries: [],
      defaultStepTitle: (n: number) => `步骤 ${n}`,
      messages: { nameRequired: 'req', invalidCostCap: 'cap', stepNeedsWords: (s: string) => s }
    }

    const created = buildComposerUpsertPayload({
      ...baseParams,
      editing: null,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'new-1',
            kind: 'agent_step',
            title: '步骤 1',
            botTarget: '$chief',
            promptTemplate: '核对账单里的总金额'
          }
        ]
      }
    })
    expect(created.ok).toBe(true)
    if (created.ok) {
      expect(created.payload.rootNode.steps[0]!.title).toBe('核对账单里的总金额')
    }

    const edited = buildComposerUpsertPayload({
      ...baseParams,
      editing: existing,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          ...existing.rootNode.steps,
          {
            id: 'added-2',
            kind: 'agent_step',
            title: '步骤 2',
            botTarget: '$chief',
            promptTemplate: '把异常发给财务主管'
          }
        ]
      }
    })
    expect(edited.ok).toBe(true)
    if (edited.ok) {
      expect(edited.payload.rootNode.steps[0]!.title).toBe('步骤 1')
      expect(edited.payload.rootNode.steps[1]!.title).toBe('把异常发给财务主管')
    }
  })
})
