// @vitest-environment happy-dom
// A proposed workflow on the workflow page: everything to judge it by, and each answer.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { ADA, BEN, draft, OWN_TOOL_STEP, plan, savedDefinition } from './workflow-plan.test-fixture'

const simpleRoot: PelagoWorkflowDraft['definition']['rootNode'] = {
  id: 'root',
  kind: 'sequence',
  steps: [
    { id: 'a', kind: 'agent_step', title: 'Find news', botTarget: 'ada', promptTemplate: 'Look.' }
  ]
}
const host = vi.hoisted(() => ({
  answer: {} as Record<string, (params: unknown) => unknown>,
  calls: [] as { method: string; params: unknown }[],
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  send: vi.fn(async (_bot: unknown, _text: string) => 'sess'),
  noModel: vi.fn(async () => false),
  openPage: vi.fn()
}))
vi.mock('sonner', () => ({ toast: host.toast }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: async (_target: unknown, method: string, params: unknown) => {
    host.calls.push({ method, params })
    const answer = host.answer[method]
    if (!answer) {
      throw new Error(`no answer for ${method}`)
    }
    return answer(params)
  }
}))
vi.mock('@/lib/bot-catalog', () => ({
  sendBotChatMessage: host.send,
  openBotHomeTab: vi.fn(async () => true)
}))
vi.mock('@/components/bots/bot-send-failure', () => ({
  stopSendWithoutModel: host.noModel,
  toastBotSendFailure: vi.fn()
}))
vi.mock('@/store/index', () => ({
  useAppStore: { getState: () => ({ openZtcDashboardPage: host.openPage }) }
}))

import { PelagoWorkflowDraftsSection } from './PelagoWorkflowDraftsSection'
import { forgetWorkflowAnswersForTests } from './use-workflow-draft-card'

const withoutQuestions = draft({
  definition: savedDefinition({ rootNode: simpleRoot, defaultState: {} })
})
const LIST = 'pelago.pipelines.drafts.list'

function show(drafts: PelagoWorkflowDraft[], offline = false): void {
  host.answer[LIST] = () => ({ drafts })
  render(
    <PelagoWorkflowDraftsSection
      hostId="local"
      target={{ kind: 'local' }}
      bots={[ADA, BEN]}
      offline={offline}
    />
  )
}
const called = (method: string): unknown[] =>
  host.calls.filter((call) => call.method === method).map((call) => call.params)

beforeEach(() => {
  host.answer = { 'bots.shared.get': () => ({ defaults: {}, sharedSkills: [] }) }
  host.calls = []
  vi.clearAllMocks()
  forgetWorkflowAnswersForTests()
})
afterEach(cleanup)

describe('a workflow that waits for its owner', () => {
  it('shows what for, when, who does and checks what, and what was decided alone', async () => {
    show([draft()])
    const card = await screen.findByRole('article', { name: 'Coffee news' })
    const words = card.textContent ?? ''
    for (const part of [
      'A short report on the coffee trade',
      'Every workday at',
      'Look up the news.',
      'Look things up online',
      'Make Word / Excel / PPT',
      'Ada checks: Links work',
      'At most 3 tries',
      'It goes on once you agree',
      'No social media',
      'Invent nothing'
    ]) {
      expect(words, part).toContain(part)
    }
    expect(words).not.toMatch(/\* \* |cron|JSON/)
    expect(card.querySelector('[data-workflow-assumptions]')?.textContent).toContain(
      'News means the last 24 hours'
    )
  })

  it('switches it on, and says so', async () => {
    vi.useFakeTimers()
    try {
      host.answer['pelago.pipelines.drafts.confirm'] = () => ({ pipeline: savedDefinition() })
      show([draft()])
      await vi.advanceTimersByTimeAsync(1_100)
      const button = screen.getByRole('button', { name: 'Confirm and switch on' })
      host.answer[LIST] = () => ({ drafts: [] })
      fireEvent.click(button)
      await vi.advanceTimersByTimeAsync(0)
      expect(screen.queryByRole('article')).toBeNull()
      expect(called('pelago.pipelines.drafts.confirm')).toEqual([
        { pipelineId: 'wf-news', revision: 1, confirmSource: 'automations_page' }
      ])
      expect(host.toast.success).toHaveBeenCalledWith('“Coffee news” is on.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('says "save" for one without a set time, and that it runs when started by hand', async () => {
    show([draft({ plan: plan({ schedule: null, questions: ['Topic'] }) })])
    await screen.findByRole('button', { name: 'Confirm and save' })
    expect(screen.getByText('Only when you start it yourself')).toBeTruthy()
    expect(screen.getByText(/it runs when you start it/)).toBeTruthy()
  })

  it('keeps the card and tells why when the answer was not taken', async () => {
    vi.useFakeTimers()
    try {
      host.answer['pelago.pipelines.drafts.confirm'] = () => {
        throw new Error('The plan changed meanwhile.')
      }
      show([draft()])
      await vi.advanceTimersByTimeAsync(1_100)
      fireEvent.click(screen.getByRole('button', { name: 'Confirm and switch on' }))
      await vi.advanceTimersByTimeAsync(0)
      expect(host.toast.error).toHaveBeenCalledWith('The plan changed meanwhile.')
      expect(
        screen.getByRole('button', { name: 'Confirm and switch on' }).hasAttribute('disabled')
      ).toBe(false)
      expect(called(LIST).length).toBeGreaterThan(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('tries it once and shows how the trial went, with its files and tools', async () => {
    host.answer['pelago.pipelines.drafts.trial'] = () => ({ runId: 'run-7' })
    host.answer['pelago.pipelines.runs.get'] = () => ({
      run: {
        runId: 'run-7',
        status: 'completed',
        cursor: { loopIterations: {} },
        errorMessage: null
      },
      steps: [
        {
          stepExecId: 's1',
          nodeKind: 'agent_step',
          nodeTitle: 'Write report',
          status: 'completed',
          output: { summary: 'Three items of news, in C:\\out\\news.docx' },
          toolUses: [{ kind: 'mcp', name: 'shop', operation: 'list_orders', calls: 2, failed: 0 }]
        },
        {
          stepExecId: 's2',
          nodeKind: 'agent_step',
          nodeTitle: 'Check',
          status: 'completed',
          output: { passed: true, summary: 'fine' }
        }
      ]
    })
    show([withoutQuestions])
    fireEvent.click(await screen.findByRole('button', { name: 'Try it once first' }))
    const trial = await screen.findByRole('region', { name: 'Trial' })
    await waitFor(() => expect(trial.textContent).toContain('The trial is finished'))
    expect(trial.textContent).toContain('Three items of news')
    expect(within(trial).getByRole('button', { name: 'news.docx' })).toBeTruthy()
    expect(trial.textContent).toContain('shop 2 times')
    expect(screen.getByRole('button', { name: 'Try it once more' })).toBeTruthy()
    fireEvent.click(within(trial).getByRole('button', { name: 'See every step' }))
    expect(host.openPage).toHaveBeenCalledWith('pipelines')
  })

  it('asks before a trial what has to be filled in before a run', async () => {
    host.answer['pelago.pipelines.drafts.trial'] = () => ({ runId: 'run-7' })
    show([draft()])
    fireEvent.click(await screen.findByRole('button', { name: 'Try it once first' }))
    const dialog = screen.getByRole('dialog', { name: 'Try “Coffee news” once' })
    expect(dialog.textContent).not.toContain('Project to run in')
    expect(called('pelago.pipelines.drafts.trial')).toEqual([])
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Prices' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Run' }))
    await waitFor(() =>
      expect(called('pelago.pipelines.drafts.trial')).toEqual([
        { pipelineId: 'wf-news', revision: 1, input: { 'Topic of the day': 'Prices' } }
      ])
    )
  })

  it('passes the wish for a change to the one who made it, naming the workflow', async () => {
    show([draft({ createdByBotId: 'ben' })])
    fireEvent.click(await screen.findByRole('button', { name: 'Ask for changes' }))
    const box = screen.getByRole('textbox', { name: 'What should be different?' })
    expect(document.activeElement).toBe(box)
    fireEvent.change(box, { target: { value: 'At 8, please' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to Ben' }))
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
    const [bot, text] = host.send.mock.calls[0]!
    expect(bot).toMatchObject({ id: 'ben' })
    expect(text).toContain('“Coffee news”')
    expect(text).toContain('At 8, please')
    expect(screen.getByText(/Your changes were passed on/)).toBeTruthy()
  })

  it('keeps the words when they could not be sent', async () => {
    host.noModel.mockResolvedValueOnce(true)
    show([draft()])
    fireEvent.click(await screen.findByRole('button', { name: 'Ask for changes' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'At 8, please' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to Ada' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send to Ada' }).hasAttribute('disabled')).toBe(
        false
      )
    )
    expect(screen.getByDisplayValue('At 8, please')).toBeTruthy()
  })

  it('asks once before it drops a plan', async () => {
    host.answer['pelago.pipelines.drafts.discard'] = () => ({})
    show([draft()])
    fireEvent.click(await screen.findByRole('button', { name: 'Drop it' }))
    expect(called('pelago.pipelines.drafts.discard')).toEqual([])
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep it' }))
    fireEvent.click(screen.getByRole('button', { name: 'Drop it' }))
    await waitFor(() => expect(called('pelago.pipelines.drafts.discard')).toHaveLength(1))
  })

  it('marks what a change does to the workflow in use, which goes on until then', async () => {
    host.answer['pelago.pipelines.get'] = () => ({
      pipeline: savedDefinition({ schedule: { enabled: true, cron: '0 8 * * 1-5' } })
    })
    show([draft({ replacesVersion: 1 })])
    const card = await screen.findByRole('article', { name: 'Coffee news' })
    await waitFor(() => expect(card.textContent).toContain('Now: Every workday at'))
    expect(card.textContent).toContain('The present version goes on until you confirm.')
    expect(within(card).getAllByText('Changed')).toHaveLength(1)
  })
})

describe('tools of the owner’s own in a plan', () => {
  const withTool = draft({ plan: plan({ steps: [OWN_TOOL_STEP] }) })

  it('lists each with what for and what it does, and marks what changes things', async () => {
    show([withTool])
    const list = await screen.findByRole('region', { name: 'Your own tools' })
    expect(list.textContent).toContain('shop: the orders of the day')
    expect(within(list).getAllByText('Changes or sends something')).toHaveLength(1)
    expect(list.textContent).not.toContain('list_orders')
  })

  it('says above the answers that a yes covers them', async () => {
    show([withTool])
    expect(
      await screen.findByText(/may use the tools listed above without asking you/)
    ).toBeTruthy()
  })

  it('says that every use still asks in the strict mode', async () => {
    host.answer['bots.shared.get'] = () => ({
      defaults: { governancePolicy: 'approval' },
      sharedSkills: []
    })
    show([withTool])
    expect(await screen.findByText(/still asked before every single use/)).toBeTruthy()
    expect(screen.queryByText(/without asking you each time/)).toBeNull()
  })

  it('claims neither while the host has not said', async () => {
    host.answer['bots.shared.get'] = () => {
      throw new Error('offline')
    }
    show([withTool])
    expect(await screen.findByText(/uses the tools of your own that are listed above/)).toBeTruthy()
  })
})

describe('hosts that cannot answer', () => {
  it('shows nothing on an older host', async () => {
    host.answer[LIST] = () => {
      throw new Error('method_not_found')
    }
    const { container } = render(
      <PelagoWorkflowDraftsSection
        hostId="local"
        target={{ kind: 'local' }}
        bots={[]}
        offline={false}
      />
    )
    await waitFor(() => expect(called(LIST)).toHaveLength(1))
    expect(container.textContent).toBe('')
  })

  it('offers another try when the list could not be read', async () => {
    host.answer[LIST] = () => {
      throw new Error('socket closed')
    }
    render(
      <PelagoWorkflowDraftsSection
        hostId="local"
        target={{ kind: 'local' }}
        bots={[ADA]}
        offline={false}
      />
    )
    const retry = await screen.findByRole('button', { name: 'Retry' })
    host.answer[LIST] = () => ({ drafts: [draft()] })
    fireEvent.click(retry)
    expect(await screen.findByRole('article', { name: 'Coffee news' })).toBeTruthy()
  })

  it('asks nothing of a host that is offline', () => {
    show([draft()], true)
    expect(called(LIST)).toEqual([])
  })
})
