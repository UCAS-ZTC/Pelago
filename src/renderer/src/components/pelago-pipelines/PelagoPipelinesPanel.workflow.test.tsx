// @vitest-environment happy-dom
// The workflow page: "New workflow" asks in plain words, and a saved workflow is a plan one can talk about.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PelagoPipelineStepExecution } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { showWorkflowRequest } from '../automations/overview/automatic-work-requests'
import { ADA, BEN, savedDefinition } from '../pelago-workflows/workflow-plan.test-fixture'

const host = vi.hoisted(() => ({
  pipelines: [] as unknown[],
  send: vi.fn(async (_bot: unknown, _text: string) => 'sess')
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, method: string) => {
    switch (method) {
      case 'pelago.pipelines.list':
        return { pipelines: host.pipelines }
      case 'pelago.pipelines.runs.list':
        return { runs: [], total: 0 }
      case 'pelago.pipelines.drafts.list':
        throw new Error('method_not_found')
      default:
        return {}
    }
  }
}))
vi.mock('@/components/bots/use-bots-waiting-for-model', () => ({ useBotsWaitingForModel: () => 0 }))
vi.mock('@/components/bots/bot-tool-checks', () => ({
  useBotTools: () => ({ view: { status: 'loading' } })
}))
vi.mock('@/components/bots/bot-send-failure', () => ({
  stopSendWithoutModel: vi.fn(async () => false),
  toastBotSendFailure: vi.fn()
}))
vi.mock('@/lib/bot-catalog', async (original) => ({
  ...(await original<object>()),
  sendBotChatMessage: host.send,
  openBotHomeTab: vi.fn(async () => true)
}))

import { PelagoPipelinesPanel } from './PelagoPipelinesPanel'
import { PelagoRunStepTimeline } from './PelagoRunStepTimeline'

function show(): void {
  render(
    <TooltipProvider>
      <PelagoPipelinesPanel
        hostId="local"
        target={{ kind: 'local' }}
        bots={[ADA, BEN]}
        offline={false}
      />
    </TooltipProvider>
  )
}
const question = 'What should an employee do for you regularly?'

beforeEach(() => {
  vi.clearAllMocks()
  window.sessionStorage.clear()
  host.pipelines = [savedDefinition()]
})
afterEach(cleanup)

describe('the workflow page', () => {
  it('asks one question for a new workflow, also when another page opens it', async () => {
    show()
    await screen.findByText('Coffee news')
    fireEvent.click(screen.getByRole('button', { name: 'New Workflow' }))
    expect(screen.getByRole('dialog', { name: question })).toBeTruthy()
    cleanup()
    showWorkflowRequest.request({ id: null })
    show()
    expect(await screen.findByRole('dialog', { name: question })).toBeTruthy()
  })

  it('keeps the ready-made templates and the form within reach', async () => {
    show()
    await screen.findByText('Coffee news')
    fireEvent.click(screen.getByRole('button', { name: 'New Workflow' }))
    fireEvent.click(screen.getByRole('button', { name: 'Start from a ready-made template' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Weekday risk check')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'New Workflow' })[0]!)
    fireEvent.click(screen.getByRole('button', { name: 'Fill it in myself' }))
    expect(await screen.findByRole('dialog', { name: 'New Workflow' })).toBeTruthy()
  })

  it('shows a saved workflow as a plan, short first and whole on demand', async () => {
    show()
    const card = (await screen.findByText('Coffee news')).closest('article')!
    expect(card.textContent).toContain('Every workday at')
    expect(card.textContent).toContain('Ada checks it')
    expect(card.textContent).not.toContain('Write 300 words.')
    fireEvent.click(within(card).getByRole('button', { name: 'Show the whole plan' }))
    expect(card.textContent).toContain('Write 300 words.')
    expect(card.textContent).not.toMatch(/\{\{|1-5/)
  })

  it('tells an employee what to change, and that the present version goes on', async () => {
    show()
    const card = (await screen.findByText('Coffee news')).closest('article')!
    fireEvent.click(within(card).getByRole('button', { name: 'Tell an employee what to change' }))
    fireEvent.change(within(card).getByRole('textbox'), { target: { value: 'Five items' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Send to Ada' }))
    await waitFor(() => expect(host.send).toHaveBeenCalled())
    expect(host.send.mock.calls[0]?.[1]).toMatch(/present version goes on[\s\S]+Five items$/)
    expect(within(card).getByRole('button', { name: 'Edit it myself' })).toBeTruthy()
  })
})

describe('the tools in a run', () => {
  const step = {
    stepExecId: 's1',
    nodeId: 'count',
    nodeTitle: 'Count orders',
    nodeKind: 'agent_step',
    iteration: 1,
    status: 'completed',
    costUsd: 0,
    startedAt: 1,
    finishedAt: 2,
    artifactIds: [],
    output: { summary: '42 cups' }
  } as unknown as PelagoPipelineStepExecution
  const root = {
    id: 'root',
    kind: 'sequence' as const,
    steps: [
      {
        id: 'count',
        kind: 'agent_step' as const,
        title: 'Count orders',
        botTarget: 'ada',
        promptTemplate: 'Count.',
        mustUseTools: [{ kind: 'mcp' as const, name: 'shop', operations: ['list_orders'] }]
      }
    ]
  }

  it('marks a step that had to use a tool and did not', () => {
    render(
      <PelagoRunStepTimeline
        steps={[{ ...step, toolUses: [] } as PelagoPipelineStepExecution]}
        pipelineRootNode={root}
        bots={[]}
        onInspectEvidence={vi.fn()}
      />
    )
    expect(screen.getByRole('alert').textContent).toContain('“shop” had to be used in this step')
  })

  it('shows no block at all on a host that does not count', () => {
    render(
      <PelagoRunStepTimeline
        steps={[step]}
        pipelineRootNode={root}
        bots={[]}
        onInspectEvidence={vi.fn()}
      />
    )
    expect(document.querySelector('[data-workflow-tool-uses]')).toBeNull()
  })
})
