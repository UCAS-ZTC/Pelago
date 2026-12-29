// @vitest-environment happy-dom
// UI tests for P1-5: Node ID editor, depth-guarded Add Node menu, personaMode/outputKey, shell gate fields,
// defaultWorktreeId persistence, collapsible Rendered Prompt viewer, and flagship blueprint verification.
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PELAGO_MAX_AST_NESTING,
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineDefinition,
  type PelagoPipelineGateStepNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PELAGO_PIPELINE_BLUEPRINTS } from './pelago-pipeline-blueprints'
import { PelagoPipelineAgentStepFields } from './PelagoPipelineAgentStepFields'
import {
  buildComposerUpsertPayload,
  resolveInitialComposerWorktreeId
} from './pelago-pipeline-composer-payload'
import { PelagoPipelineGateFields } from './PelagoPipelineGateFields'
import {
  PelagoPipelineAddChildMenu,
  PelagoPipelineNodeIdEditor
} from './PelagoPipelineNodeControls'
import { PelagoRunStepPromptBlock } from './PelagoRunStepPromptBlock'
import { SHARED_EXPORTS_WORKTREE_VALUE } from './use-pelago-pipeline-actions'

afterEach(() => {
  cleanup()
})

describe('P1-5: Pipeline Studio Editor & Run Trace UI', () => {
  it('commits valid node ID renames on Enter and blocks duplicate/invalid IDs with alert feedback', () => {
    const onRename = vi.fn()
    render(
      <PelagoPipelineNodeIdEditor
        nodeId="step_1"
        allNodeIds={new Set(['step_1', 'step_2'])}
        onRename={onRename}
      />
    )
    const input = screen.getByLabelText(/Number for references/i) as HTMLInputElement
    expect(input.value).toBe('step_1')

    // Duplicate ID rejected
    fireEvent.change(input, { target: { value: 'step_2' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onRename).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toContain('Duplicate')

    // Valid rename commits cleanly
    fireEvent.change(input, { target: { value: 'fetch_metrics' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onRename).toHaveBeenCalledWith('fetch_metrics')
  })

  it('keeps Add Node menu enabled for leaf steps at depth MAX-1', () => {
    const onAdd = vi.fn()
    render(
      <PelagoPipelineAddChildMenu
        depth={PELAGO_MAX_AST_NESTING - 1}
        nextIndex={2}
        onAdd={onAdd}
      />
    )
    const trigger = screen.getByRole('button', { name: /Add a step/i })
    expect(trigger).toBeTruthy()
    expect((trigger as HTMLButtonElement).disabled).toBe(false)
  })

  it('exposes outputKey, personaMode (inherit/stateless), and workspace template chips in Agent Step editor', () => {
    function Harness() {
      const [node, setNode] = useState<PelagoPipelineAgentStepNode>({
        id: 'draft',
        kind: 'agent_step',
        title: 'Draft',
        botTarget: '$chief',
        executionMode: 'direct_http',
        promptTemplate: 'Analyze'
      })
      return (
        <div>
          <PelagoPipelineAgentStepFields node={node} bots={[]} onChange={setNode} />
          <output data-testid="out-key">{node.outputKey ?? ''}</output>
          <output data-testid="prompt">{node.promptTemplate}</output>
        </div>
      )
    }

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: /More settings/ }))
    const outputKeyInput = screen.getByLabelText(/Keep the result under a name/i)
    fireEvent.change(outputKeyInput, { target: { value: 'release_notes' } })
    expect(screen.getByTestId('out-key').textContent).toBe('release_notes')

    // Click workspace path chip inserts {{workspace.path}}
    fireEvent.click(screen.getByRole('button', { name: 'Quote a detail in your words' }))
    fireEvent.click(screen.getByRole('button', { name: 'project folder' }))
    expect(screen.getByTestId('prompt').textContent).toContain('{{workspace.path}}')
  })

  it('exposes expectedExitCode, captureJsonStdout, and rework feedbackTemplate in Shell Gate editor', () => {
    function GateHarness() {
      const [node, setNode] = useState<PelagoPipelineGateStepNode>({
        id: 'test-gate',
        kind: 'gate_step',
        title: 'Tests',
        gate: { kind: 'shell', command: 'npm test', timeoutMs: 60_000 },
        onFail: 'loop_continue'
      })
      return (
        <div>
          <PelagoPipelineGateFields node={node} insideLoop onChange={setNode} />
          <output data-testid="exit-code">
            {node.gate.kind === 'shell' ? String(node.gate.expectedExitCode ?? '') : ''}
          </output>
          <output data-testid="capture-json">
            {node.gate.kind === 'shell' ? String(node.gate.captureJsonStdout === true) : ''}
          </output>
          <output data-testid="feedback">{node.feedbackTemplate ?? ''}</output>
        </div>
      )
    }

    render(<GateHarness />)
    const exitInput = screen.getByLabelText(/Expected Exit Code/i)
    fireEvent.change(exitInput, { target: { value: '2' } })
    expect(screen.getByTestId('exit-code').textContent).toBe('2')

    const jsonSwitch = screen.getByRole('switch')
    fireEvent.click(jsonSwitch)
    expect(screen.getByTestId('capture-json').textContent).toBe('true')

    const feedbackInput = screen.getByPlaceholderText(/steps\.qa-review\.summary/i)
    fireEvent.change(feedbackInput, { target: { value: 'Fix {{steps.test-gate.stderr}}' } })
    expect(screen.getByTestId('feedback').textContent).toBe('Fix {{steps.test-gate.stderr}}')
  })

  it('collapses Rendered Prompt by default and expands to display full prompt text', () => {
    render(<PelagoRunStepPromptBlock renderedPrompt="Real rendered prompt with [MARKER-P15]" />)
    expect(screen.queryByText(/MARKER-P15/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /What the employee was asked/i }))
    expect(screen.getByText(/MARKER-P15/)).toBeTruthy()
  })

  it('persists defaultWorktreeId via composer payload and restores it on reopen', () => {
    const baseDef: PelagoPipelineDefinition = {
      pipelineId: 'pipe-wt',
      name: 'WS Pipe',
      description: null,
      version: 1,
      enabled: true,
      defaultWorktreeId: 'wt-project-1',
      rootNode: { id: 'root', kind: 'sequence', steps: [] },
      defaultState: {},
      schedule: null,
      maxTotalCostUsd: null,
      maxDurationMs: null,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: 1,
      updatedAt: 1
    }
    expect(resolveInitialComposerWorktreeId(baseDef, null)).toBe('wt-project-1')

    const sampleSteps = [
      {
        id: 'step-1',
        kind: 'agent_step' as const,
        title: 'Step 1',
        botTarget: '$chief',
        executionMode: 'direct_http' as const,
        promptTemplate: 'Run'
      }
    ]
    const bound = buildComposerUpsertPayload({
      editing: baseDef,
      name: 'WS Pipe',
      description: '',
      maxTotalCostUsd: '',
      maxConcurrentRuns: '1',
      runWorktreeId: 'wt-project-1',
      scheduleEnabled: false,
      scheduleCron: '@daily',
      scheduleTimezone: '',
      scheduleCatchUpMinutes: 15,
      scheduleSkipIfRunning: true,
      scheduleInputEntries: [],
      defaultStateEntries: [],
      rootNode: { id: 'root', kind: 'sequence', steps: sampleSteps },
      messages: { nameRequired: 'Required', invalidCostCap: 'Invalid', stepNeedsWords: (title) => `${title}?` }
    })
    expect(bound.ok).toBe(true)
    if (bound.ok) {
      expect(bound.payload.defaultWorktreeId).toBe('wt-project-1')
    }

    const unbound = buildComposerUpsertPayload({
      editing: null,
      name: 'Unbound',
      description: '',
      maxTotalCostUsd: '',
      maxConcurrentRuns: '1',
      runWorktreeId: SHARED_EXPORTS_WORKTREE_VALUE,
      scheduleEnabled: false,
      scheduleCron: '@daily',
      scheduleTimezone: '',
      scheduleCatchUpMinutes: 15,
      scheduleSkipIfRunning: true,
      scheduleInputEntries: [],
      defaultStateEntries: [],
      rootNode: { id: 'root', kind: 'sequence', steps: sampleSteps },
      messages: { nameRequired: 'Required', invalidCostCap: 'Invalid', stepNeedsWords: (title) => `${title}?` }
    })
    expect(unbound.ok).toBe(true)
    if (unbound.ok) {
      expect(unbound.payload.defaultWorktreeId).toBeNull()
    }
  })

  it('ships upgraded code-review-loop with auto_test shell gate + requiresWorkspace + parallel QA/Sec and explicit stateless A2A brief', () => {
    const codeBp = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'code-review-loop')
    expect(codeBp).toBeTruthy()
    expect(codeBp?.requiresWorkspace).toBe(true)
    expect(codeBp?.defaultState?.task).toBeTruthy()
    expect(codeBp?.defaultState?.testCommand).toBe('auto')
    const built = codeBp!.buildRootNode({ builder: 'b1', reviewer: 'r1' })
    const loopNode = built.steps[0]
    expect(loopNode?.kind).toBe('loop')
    if (loopNode?.kind === 'loop') {
      expect(loopNode.body.map((n) => n.id)).toEqual([
        'builder-step',
        'test-gate',
        'parallel-verify',
        'quality-gate'
      ])
      const testGate = loopNode.body[1]
      expect(testGate?.kind).toBe('gate_step')
      if (testGate?.kind === 'gate_step' && testGate.gate.kind === 'shell') {
        expect(testGate.gate.commandMode).toBe('auto_test')
        expect(testGate.gate.commandOverrideInputKey).toBe('testCommand')
      }
    }

    const a2aBp = PELAGO_PIPELINE_BLUEPRINTS.find((b) => b.id === 'a2a-readonly-brief')
    expect(a2aBp).toBeTruthy()
    const a2aBuilt = a2aBp!.buildRootNode({ analyst: 'a1' })
    expect(a2aBuilt.steps[0]?.kind).toBe('agent_step')
    if (a2aBuilt.steps[0]?.kind === 'agent_step') {
      expect(a2aBuilt.steps[0].personaMode).toBe('stateless')
    }
  })
})
