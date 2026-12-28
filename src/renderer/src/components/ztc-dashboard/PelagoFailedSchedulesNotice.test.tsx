// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ZtcEventEnvelope } from '../../../../shared/ztc-events/ztc-event-types'

const openBotAutomation = vi.hoisted(() => vi.fn())
vi.mock('@/components/bots/bot-automation-open', () => ({ openBotAutomation }))

import { failedSchedules } from './pelago-failed-schedules'
import { useFailedSchedulesNotice } from './use-failed-schedules-notice'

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

function Home({ events }: { events: readonly ZtcEventEnvelope[] }): React.JSX.Element {
  return useFailedSchedulesNotice('local', events).notice
}

beforeEach(() => {
  window.localStorage.clear()
  openBotAutomation.mockReset()
})
afterEach(cleanup)

describe('scheduled tasks that did not finish', () => {
  it('counts a task only while its latest run is the failed one', () => {
    const events = [
      run('a', 'failed', 10),
      run('b', 'completed', 30),
      run('b', 'failed', 20),
      run('c', 'completed', 5),
      run('c', 'failed', 40)
    ]
    expect(failedSchedules(events).map((entry) => entry.automationId)).toEqual(['c', 'a'])
    expect(failedSchedules(events, 10).map((entry) => entry.automationId)).toEqual(['c'])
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
})
