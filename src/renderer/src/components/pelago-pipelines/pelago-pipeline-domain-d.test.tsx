// @vitest-environment happy-dom
// Regression tests for Domain D SOP Pipeline fixes: D-05, D-09, D-12, D-13, D-14.
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineDefinition,
  PelagoPipelineGateStepNode,
  PelagoPipelineStepSink
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { useAppStore } from '@/store/index'
import { PelagoPipelineAgentStepFields } from './PelagoPipelineAgentStepFields'
import { PelagoPipelineGateFields } from './PelagoPipelineGateFields'
import { PelagoPipelineRunInputDialog } from './PelagoPipelineRunInputDialog'
import { PelagoPipelineSinksEditor } from './PelagoPipelineSinksEditor'
import { buildSwitchedGateNode } from './pelago-pipeline-gate-helpers'
import { buildInitialComposerRoot } from './pelago-pipeline-composer-helpers'
import { createDefaultAgentStep, stepWithoutWords } from './pelago-pipeline-step-helpers'
import {
  SHARED_EXPORTS_WORKTREE_VALUE,
  usePelagoPipelineWorkspaceOptions
} from './use-pelago-pipeline-actions'

afterEach(() => {
  cleanup()
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    folderWorkspaces: [],
    activeWorkspaceKey: null,
    activeWorktreeId: null
  })
})

describe('Domain D SOP Pipeline fixes (D-05, D-09, D-12, D-13, D-14)', () => {
  it('[P1 D-05] allows clearing and typing decimals like 0.85 into minGroundingRate and integers into maxUngrounded without 0-snap mangling', () => {
    let gateNode: PelagoPipelineGateStepNode = {
      id: 'g-grounding',
      kind: 'gate_step',
      title: '0-Token Grounding >= 90%',
      gate: { kind: 'grounding', minGroundingRate: 0.9, maxUngroundedCount: 0 },
      onFail: 'pause'
    }
    const Harness = () => {
      const [n, setN] = useState(gateNode)
      return (
        <PelagoPipelineGateFields
          node={n}
          insideLoop={false}
          onChange={(next) => {
            gateNode = next
            setN(next)
          }}
        />
      )
    }
    render(<Harness />)

    const rateInput = screen.getByPlaceholderText('0.9') as HTMLInputElement
    const ungroundedInput = screen.getByPlaceholderText('0') as HTMLInputElement

    // Clearing minGroundingRate MUST keep empty string (never snap back to "0" causing "00.85").
    fireEvent.change(rateInput, { target: { value: '' } })
    expect(rateInput.value).toBe('')
    fireEvent.change(rateInput, { target: { value: '0' } })
    expect(rateInput.value).toBe('0')
    fireEvent.change(rateInput, { target: { value: '0.' } })
    expect(rateInput.value).toBe('0.')
    fireEvent.change(rateInput, { target: { value: '0.85' } })
    expect(rateInput.value).toBe('0.85')
    expect(gateNode.gate.kind === 'grounding' && gateNode.gate.minGroundingRate).toBe(0.85)
    fireEvent.blur(rateInput)
    expect(rateInput.value).toBe('0.85')

    // Out-of-range value clamps only on blur.
    fireEvent.change(rateInput, { target: { value: '1.5' } })
    expect(rateInput.value).toBe('1.5')
    fireEvent.blur(rateInput)
    expect(gateNode.gate.kind === 'grounding' && gateNode.gate.minGroundingRate).toBe(1)
    expect(rateInput.value).toBe('1')

    // Clearing maxUngroundedCount MUST keep empty string so typing "5" does not become "05".
    fireEvent.change(ungroundedInput, { target: { value: '' } })
    expect(ungroundedInput.value).toBe('')
    fireEvent.change(ungroundedInput, { target: { value: '5' } })
    expect(ungroundedInput.value).toBe('5')
    expect(gateNode.gate.kind === 'grounding' && gateNode.gate.maxUngroundedCount).toBe(5)
  })

  it('[P2 D-13] updates default gate title when switching gate kind, while preserving custom user titles', () => {
    const mockT = ((key: string, fallback: string) => {
      if (key === 'pelago.pipelines.presetApproval') {
        return '创始人审批门'
      }
      if (key === 'pelago.pipelines.presetGrounding90') {
        return '0-Token 原文溯源门 (>= 90%)'
      }
      if (key === 'pelago.pipelines.gateShell') {
        return 'Shell 命令预检'
      }
      return fallback
    }) as never

    const defaultApproval: PelagoPipelineGateStepNode = {
      id: 'g1',
      kind: 'gate_step',
      title: '创始人审批门',
      gate: { kind: 'human_approval', title: '放行前人工确认' },
      onFail: 'pause'
    }

    const switchedToGrounding = buildSwitchedGateNode(defaultApproval, 'grounding', mockT)
    expect(switchedToGrounding.title).toBe('0-Token 原文溯源门 (>= 90%)')

    const switchedToShell = buildSwitchedGateNode(switchedToGrounding, 'shell', mockT)
    expect(switchedToShell.title).toBe('Shell 命令预检')

    const customNode: PelagoPipelineGateStepNode = {
      ...defaultApproval,
      title: 'CFO Final Sign-Off'
    }
    const switchedCustom = buildSwitchedGateNode(customNode, 'grounding', mockT)
    expect(switchedCustom.title).toBe('CFO Final Sign-Off')
  })

  it('[P1 D-09] defaults workspace selector to Shared exports folder even when home-dir ~ workspace is active', async () => {
    useAppStore.setState({
      repos: [
        {
          id: 'repo-home',
          displayName: '~',
          path: 'C:\\Users\\demo'
        } as never
      ],
      worktreesByRepo: {
        'repo-home': [
          {
            id: 'wt-home',
            repoId: 'repo-home',
            displayName: '~',
            branch: 'main',
            path: 'C:\\Users\\demo',
            isArchived: false
          } as never
        ]
      },
      activeWorkspaceKey: 'worktree:wt-home' as never,
      activeWorktreeId: 'wt-home'
    })

    let observedDefault: string | null = 'unset'
    function Probe() {
      const { defaultWorktreeId, options } = usePelagoPipelineWorkspaceOptions('local')
      observedDefault = defaultWorktreeId
      return <div data-testid="opt-count">{options.length}</div>
    }
    render(<Probe />)
    expect(observedDefault).toBeNull()
    expect(screen.getByTestId('opt-count').textContent).toBe('1')
    cleanup()

    const pipe: PelagoPipelineDefinition = {
      pipelineId: 'pipe-ws-default',
      name: 'Workspace Default Test',
      description: null,
      version: 1,
      enabled: true,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 's1',
            kind: 'agent_step',
            title: 'Step 1',
            botTarget: '$chief',
            promptTemplate: 'Analyze {{input.topic}}'
          }
        ]
      },
      defaultState: { topic: 'Budget' },
      schedule: null,
      maxTotalCostUsd: 2,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 2,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    }
    const onRun = vi.fn().mockResolvedValue(true)
    render(
      <PelagoPipelineRunInputDialog
        pipeline={pipe}
        hostId="local"
        offline={false}
        busy={false}
        onClose={vi.fn()}
        onRun={onRun}
      />
    )
    expect(
      screen.getByRole('combobox', { name: /Project to run in/i }).textContent
    ).toContain('Shared folder for results')
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }))
    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(1))
    expect(onRun.mock.calls[0]?.[2]).toBeNull()
    expect(SHARED_EXPORTS_WORKTREE_VALUE).toBe('__shared_exports__')
  })

  it('starts a new workflow with an empty instruction and names the step that still has none', () => {
    const root = buildInitialComposerRoot(null, ((_key: string, fallback: string) => fallback) as never)
    const [first] = root.steps
    expect(first).toMatchObject({ kind: 'agent_step', promptTemplate: '' })
    expect(stepWithoutWords(root)?.id).toBe(first?.id)
    const written = createDefaultAgentStep(1)
    const unwritten = { ...createDefaultAgentStep(2), promptTemplate: '  ' }
    expect(stepWithoutWords({ id: 'r', kind: 'sequence', steps: [written] })).toBeNull()
    expect(
      stepWithoutWords({
        id: 'r',
        kind: 'sequence',
        steps: [written, { id: 'p', kind: 'parallel', branches: [written, unwritten] } as never]
      })?.id
    ).toBe(unwritten.id)
  })

  it('[P2 D-12/D-14] localizes default step title/prompt, sink kind badges, and stacks execution mode hint vertically', () => {
    const zhT = ((key: string, fallback: string, opts?: Record<string, unknown>) => {
      if (key === 'pelago.pipelines.defaultStepTitle') {
        return `步骤 ${String(opts?.n ?? '')}`
      }
      if (key === 'pelago.pipelines.defaultStepPrompt') {
        return '接着上一步的结果继续做。上一步的结果：{{prev.summary}}'
      }
      return fallback
    }) as never
    const step = createDefaultAgentStep(2, '$chief', zhT)
    expect(step.title).toBe('步骤 2')
    expect(step.promptTemplate).toBe('接着上一步的结果继续做。上一步的结果：{{prev.summary}}')

    const sinks: PelagoPipelineStepSink[] = [
      { kind: 'upsert_card', cardId: 'c1', titleTemplate: 'T', markdownTemplate: '{{prev.summary}}' },
      { kind: 'append_memory', scope: 'shared', factTemplate: '{{prev.summary}}' },
      { kind: 'notify_im', messageTemplate: '{{prev.summary}}' },
      { kind: 'write_file', pathTemplate: 'out.md', contentTemplate: '{{prev.summary}}' }
    ]
    const rSinks = render(
      <PelagoPipelineSinksEditor sinks={sinks} bots={[]} departments={[]} onChange={vi.fn()} />
    )
    expect(screen.getByText('Briefing Card')).toBeTruthy()
    expect(screen.getByText('Append Memory')).toBeTruthy()
    expect(screen.getByText('IM Notification')).toBeTruthy()
    expect(screen.getByText('Write File')).toBeTruthy()
    expect(screen.queryByText('upsert_card')).toBeNull()
    expect(screen.queryByText('append_memory')).toBeNull()
    expect(screen.queryByText('notify_im')).toBeNull()
    expect(screen.queryByText('write_file')).toBeNull()
    rSinks.unmount()

    const agentNode: PelagoPipelineAgentStepNode = {
      id: 'a1',
      kind: 'agent_step',
      title: 'Branch 1',
      botTarget: '$chief',
      executionMode: 'auto',
      promptTemplate: 'Run'
    }
    render(<PelagoPipelineAgentStepFields node={agentNode} bots={[]} onChange={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'More settings' }))
    const hint = screen.getByText('Pelago picks what fits the step.')
    expect(hint.parentElement?.className).toContain('flex-col')
    expect(hint.parentElement?.className).not.toContain('sm:grid-cols-[12rem_minmax(0,1fr)]')
  })
})
