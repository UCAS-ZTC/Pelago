// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoPipelineRun } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'

const openBotAutomation = vi.hoisted(() => vi.fn())
vi.mock('@/components/bots/bot-automation-open', () => ({ openBotAutomation }))

import { showEventRuleRequest } from '@/components/automations/overview/automatic-work-requests'
import { useAppStore } from '@/store/index'
import { unfinishedWork, type AutomaticWorkRecords } from './pelago-unfinished-work'
import { useUnfinishedWorkNotice } from './use-unfinished-work-notice'

function run(
  automationId: string,
  outcome: 'failed' | 'completed',
  occurredAt: number,
  error: string | null = null
): ZtcEventEnvelope {
  return {
    eventId: `${automationId}-${occurredAt}`,
    type: `automation.${outcome}`,
    source: `automation:${automationId}`,
    occurredAt,
    correlationId: 'c',
    rootKey: 'r',
    depth: 0,
    payload: { automationId, automationName: `Task ${automationId}`, runId: `run-${occurredAt}` },
    result: { error }
  }
}

function workflowRun(
  pipelineId: string,
  settledAt: number,
  change: Partial<PelagoPipelineRun> = {}
): PelagoPipelineRun {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields the notice reads.
  return {
    runId: `${pipelineId}-${settledAt}`,
    pipelineId,
    pipelineName: `Flow ${pipelineId}`,
    status: 'failed',
    triggerKind: 'schedule',
    errorMessage: 'Pipeline run canceled.',
    settledAt,
    ...change
  } as PelagoPipelineRun
}

function stoppedRule(id: string, trippedAt: number): ZtcEventRule {
  return {
    id,
    name: `Rule ${id}`,
    enabled: true,
    eventTypes: ['automation.failed'],
    matchMode: 'all',
    maxDepth: 4,
    cooldownMs: 0,
    routes: [],
    failureCount: 3,
    circuitBroken: true,
    trippedAt,
    createdAt: 1,
    updatedAt: trippedAt
  }
}

const NOTHING: AutomaticWorkRecords = { events: [], rules: [], runs: [] }

function Home(records: Partial<AutomaticWorkRecords>): React.JSX.Element {
  return useUnfinishedWorkNotice('local', records).notice
}

beforeEach(() => {
  window.localStorage.clear()
  openBotAutomation.mockReset()
})
const initialStoreState = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState(initialStoreState, true)
})

describe('automatic work that did not finish', () => {
  it('counts a task only while its latest run is the failed one', () => {
    const events = [
      run('a', 'failed', 10),
      run('b', 'completed', 30),
      run('b', 'failed', 20),
      run('c', 'completed', 5),
      run('c', 'failed', 40)
    ]
    expect(unfinishedWork({ ...NOTHING, events }).map((entry) => entry.id)).toEqual(['c', 'a'])
    expect(unfinishedWork({ ...NOTHING, events }, 10).map((entry) => entry.id)).toEqual(['c'])
  })

  it('says which task, why in plain words, and opens that run', () => {
    render(
      <Home
        events={[
          run('a', 'failed', 10, 'Upstream request failed with HTTP 502 (502 Bad Gateway).')
        ]}
      />
    )
    expect(screen.getByText('Scheduled task “Task a” did not finish')).toBeTruthy()
    expect(screen.getByText(/The AI service is not working right now.*\(HTTP 502\)/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'See what happened' }))
    expect(openBotAutomation).toHaveBeenCalledWith('local', 'a', 'run-10')
  })

  it('stays away once acknowledged, and comes back for a newer failure', () => {
    const { container, unmount } = render(<Home events={[run('a', 'failed', 10)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    expect(container.textContent).toBe('')
    unmount()
    const next = render(<Home events={[run('a', 'failed', 10)]} />)
    expect(next.container.textContent).toBe('')
    next.rerender(<Home events={[run('a', 'failed', 10), run('a', 'failed', 50)]} />)
    expect(screen.getByText('Scheduled task “Task a” did not finish')).toBeTruthy()
  })

  it('includes a workflow that ran by itself, but not one a person started or turned down', () => {
    const runs = [
      workflowRun('timed', 50),
      workflowRun('by-hand', 40, { triggerKind: 'owner' }),
      workflowRun('turned-down', 30, { errorMessage: 'Gate rejected by owner.' }),
      workflowRun('fine-now', 20, { status: 'completed', errorMessage: null }),
      workflowRun('fine-now', 10)
    ]
    expect(unfinishedWork({ ...NOTHING, runs }).map((entry) => entry.id)).toEqual(['timed'])
    render(<Home runs={runs} />)
    expect(screen.getByText('Workflow “Flow timed” did not finish')).toBeTruthy()
  })

  it('says that a rule stopped by itself, and leads to that rule', () => {
    const openZtcDashboardPage = vi.fn()
    useAppStore.setState({ openZtcDashboardPage })
    const asked: (string | null)[] = []
    render(<Home rules={[stoppedRule('r1', 60)]} />)
    expect(screen.getByText('Rule “Rule r1” has stopped by itself')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'See what happened' }))
    showEventRuleRequest.listen(({ id }) => asked.push(id))()
    expect(asked).toEqual(['r1'])
    expect(openZtcDashboardPage).toHaveBeenCalledWith('events')
  })

  it('names all of them when there are several, and opens the page that lists them', () => {
    const openAutomationsPage = vi.fn()
    useAppStore.setState({ openAutomationsPage })
    render(
      <Home
        events={[run('a', 'failed', 10)]}
        runs={[workflowRun('timed', 50)]}
        rules={[stoppedRule('r1', 60)]}
      />
    )
    expect(screen.getByText('3 pieces of automatic work did not finish')).toBeTruthy()
    expect(screen.getByText('Rule r1 · Flow timed · Task a')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'See what happened' }))
    expect(openAutomationsPage).toHaveBeenCalledTimes(1)
  })
})
