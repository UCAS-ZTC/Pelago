// @vitest-environment happy-dom
// A task the end of the app cut off: what its card, its list and the page of its matter say, and that the button there
// resumes exactly its chats through the action the status bar has.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { unifiedRunOutcomeLabel } from '../automations/runs/UnifiedRunOutcomeCell'
import { _resetNativeChatRestartOffer } from '../native-chat-recovery/offers/native-chat-resume-on-restart-store'
import { fixturePart, fixtureTask, singleMatter } from '../pelago-matter/pelago-matter-fixture-data'
import { PelagoMatterHead, PelagoMatterView, type PelagoMatterViewActions } from '../pelago-matter/PelagoMatterView'
import { computeDepartmentEfficiency } from './pelago-department-efficiency'
import { talliesOfTasks } from './pelago-task-tallies-store'
import { PelagoDelegationsCard } from './PelagoDelegationsCard'

const host = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  calls: [] as { method: string; params: unknown }[],
  answer: (async () => ({ sessions: [], failed: [], resumed: [], continued: [] })) as () => Promise<unknown>
}))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), host.toast, { dismiss: vi.fn(), getToasts: () => [] }) }))
vi.mock('@/runtime/native-chat/requests/structured-agent-session-call', () => ({
  callStructuredAgentSession: async (_target: unknown, method: string, params: unknown) => {
    host.calls.push({ method, params })
    return host.answer()
  }
}))

const TARGET = { kind: 'local' } as const
const toResume = (sessionIds: string[], below?: string): PelagoDelegationRecord['liveProgress'] => ({
  note: '', updatedAt: 1, source: 'waiting_resume', waitingOnKind: 'resume', waitingBelowName: below ?? null, resumeSessionIds: sessionIds
})
const resumedChats = () => host.calls.filter(({ method }) => method === 'agentSession.restartContinue').map(({ params }) => params)

beforeEach(() => {
  host.calls.length = 0
  Object.values(host.toast).forEach((spy) => spy.mockReset())
  _resetNativeChatRestartOffer()
})
afterEach(cleanup)

const list = (tasks: PelagoDelegationRecord[]) =>
  render(
    <TooltipProvider>
      <PelagoDelegationsCard target={TARGET} delegations={tasks} botNameById={new Map([['lin', 'Lin']])} onChanged={async () => {}} />
    </TooltipProvider>
  )

it('the card says so in place of "In progress", is not counted there, and resumes its own chat', async () => {
  const { container } = list([
    fixtureTask({ delegationId: 'D-cut', assigneeSessionId: 'chat-cut', liveProgress: toResume(['chat-cut']) }),
    fixtureTask({ delegationId: 'D-goes', assigneeSessionId: 'chat-goes' })
  ])
  const card = container.querySelector<HTMLElement>('[data-pelago-delegation-id="D-cut"]')!
  expect(card.textContent).toContain('Waiting to resume')
  expect(card.textContent).toContain('Cut off when Pelago closed')
  expect(card.textContent).not.toContain('In Progress')
  expect(container.querySelector('[data-pelago-delegations-filter="in-progress"]')?.textContent).toBe('In progress1')
  expect(container.querySelectorAll('[data-pelago-resume]')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
  await waitFor(() => expect(resumedChats()).toEqual([{ sessionIds: ['chat-cut'] }]))
  expect(host.toast.error).not.toHaveBeenCalled()
})

it('a second click while the first is under way sends nothing and says why', async () => {
  const first = Promise.withResolvers<unknown>()
  host.answer = () => first.promise
  list([fixtureTask({ liveProgress: toResume(['chat-a']) })])
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
  expect(host.toast.info).toHaveBeenCalledTimes(1)
  first.resolve({ sessions: [], failed: [], resumed: [], continued: [] })
  await waitFor(() => expect(resumedChats()).toHaveLength(1))
})

it('a settled or a working task offers nothing', () => {
  const { container } = list([
    fixtureTask({ delegationId: 'D-1', status: 'canceled', liveProgress: toResume(['chat-a']) }),
    fixtureTask({ delegationId: 'D-2' })
  ])
  expect(container.querySelector('[data-pelago-resume]')).toBeNull()
  expect(container.textContent).not.toContain('Waiting to resume')
})

it('the page of the matter says it at the top, names who waits below, and resumes all of it', () => {
  const onResume = vi.fn()
  const nothing = (): void => {}
  const actions: PelagoMatterViewActions = {
    onOpenItem: nothing, onTaskAction: async () => false, onOpenPart: nothing, onOpenResult: nothing, onOpenWorkflow: nothing,
    onOpenRun: nothing, onOpenChat: nothing, onInspect: nothing, onInstruct: async () => ({ outcome: 'now', name: 'Lin' }),
    onAnswer: async () => true, onResume, onStop: nothing, onRetry: nothing
  }
  const matter = singleMatter({
    state: 'to_resume',
    resumes: ['chat-low'],
    parts: [
      fixturePart({ progress: toResume(['chat-low'], 'Ye')! }),
      fixturePart({ id: 'D-low', level: 1, who: 'Ye', title: 'Print', progress: toResume(['chat-low'])! })
    ]
  })
  const draw = (shown: typeof matter) => (
    <TooltipProvider>
      <PelagoMatterHead matter={shown} now={1} Title="h2" />
      <PelagoMatterView
        matter={shown} items={[]} now={1} error={null} busyIds={new Set()} isStopping={false} canOpenLocalFile={false} actions={actions}
      />
    </TooltipProvider>
  )
  const { container, rerender } = render(draw(matter))
  expect(container.querySelector('[data-pelago-matter-state]')?.textContent).toBe('Waiting to resume')
  const parts = [...container.querySelectorAll('[data-pelago-matter-part]')].map((part) => part.textContent)
  expect(parts[0]).toContain('Ye waits to resume')
  expect(parts[1]).toContain('Waiting to resume')
  fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
  expect(onResume).toHaveBeenCalledTimes(1)
  // An older host names none.
  rerender(draw({ ...matter, state: 'running', resumes: undefined }))
  expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
})

it('the run list and the numbers of the departments tell it apart from work in progress', () => {
  const say = (_key: string, words: string) => words
  expect(unifiedRunOutcomeLabel('unspecified', say as never, { kind: 'resume', botId: 'lin', botName: 'Lin' })).toBe('Waiting to resume')
  const tallies = talliesOfTasks([fixtureTask(), fixtureTask({ liveProgress: toResume(['chat-a']) })])
  expect(computeDepartmentEfficiency([], [], tallies, 'None')).toMatchObject({ total: 2, active: 1 })
})
