// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as EventsClient from '../ztc-events/ztc-events-client'

const events = vi.hoisted(() => ({
  rules: [] as unknown[],
  webhook: null as unknown,
  upsert: vi.fn()
}))
vi.mock('../ztc-events/ztc-events-client', async (importOriginal) => ({
  ...(await importOriginal<typeof EventsClient>()),
  useZtcEventsData: () => ({ rules: events.rules, webhook: events.webhook }),
  upsertZtcEventRule: events.upsert
}))
vi.mock('./PelagoCompanyBlueprintsSection', () => ({ PelagoCompanyBlueprintsSection: () => null }))

import { showEventRuleRequest } from '@/components/automations/overview/automatic-work-requests'
import type { Bot } from '../../../../shared/bot-types'
import { PelagoPlaybookGuideTab } from './PelagoPlaybookGuideTab'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a setup reads only these fields.
const ada = { id: 'ada', name: 'Ada', paused: false } as Bot

function show(): HTMLElement {
  render(
    <PelagoPlaybookGuideTab
      hostId="local"
      target={{ kind: 'local' }}
      bots={[ada]}
      departments={[]}
      orgReady
      onNavigateSection={vi.fn()}
      onCardsChanged={async () => undefined}
      onEventsChanged={async () => undefined}
      onOrgChanged={async () => undefined}
      onOpenWelcome={vi.fn()}
    />
  )
  const title = screen.getByText('5. Ask an employee to look when code checks fail')
  return title.closest<HTMLElement>('[data-slot="card"]')!
}

beforeEach(() => {
  events.rules = []
  events.webhook = null
  events.upsert.mockReset().mockResolvedValue({})
})
afterEach(cleanup)

it('sets up a rule that is not there yet', async () => {
  fireEvent.click(within(show()).getByRole('button', { name: 'Turn on' }))
  await vi.waitFor(() => expect(events.upsert).toHaveBeenCalledTimes(1))
})

it('shows a rule set up before as on, and never writes over it', () => {
  events.rules = [{ id: 'pelago-playbook-pr-checks', enabled: true, circuitBroken: false }]
  const asked: (string | null)[] = []
  const card = show()
  expect(within(card).getByText('On')).toBeTruthy()
  fireEvent.click(within(card).getByRole('button', { name: 'View or change' }))
  showEventRuleRequest.listen(({ id }) => asked.push(id))()
  expect(asked).toEqual(['pelago-playbook-pr-checks'])
  expect(events.upsert).not.toHaveBeenCalled()
})

it('says when the rule is turned off', () => {
  events.rules = [{ id: 'pelago-playbook-pr-checks', enabled: false, circuitBroken: false }]
  expect(within(show()).getByText('Turned off')).toBeTruthy()
})
