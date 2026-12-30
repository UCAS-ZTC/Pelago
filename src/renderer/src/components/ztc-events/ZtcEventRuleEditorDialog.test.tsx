// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as EventsClient from './ztc-events-client'
import type * as CardsClient from '../ztc-dashboard/ztc-cards-client'
import type * as PipelinesClient from '../pelago-pipelines/pelago-pipelines-client'
import type * as AutomationsClient from '../automations/hosts/automation-host-client'

const upsert = vi.hoisted(() => vi.fn())
vi.mock('./ztc-events-client', async (importOriginal) => ({
  ...(await importOriginal<typeof EventsClient>()),
  upsertZtcEventRule: upsert
}))
vi.mock('../ztc-dashboard/ztc-cards-client', async (importOriginal) => ({
  ...(await importOriginal<typeof CardsClient>()),
  listZtcCards: async () => ({ cards: [] })
}))
vi.mock('../pelago-pipelines/pelago-pipelines-client', async (importOriginal) => ({
  ...(await importOriginal<typeof PipelinesClient>()),
  listPelagoPipelines: async () => ({ pipelines: [] })
}))
vi.mock('../automations/hosts/automation-host-client', async (importOriginal) => ({
  ...(await importOriginal<typeof AutomationsClient>()),
  listAutomationsForTarget: async () => []
}))

import type { Bot } from '../../../../shared/bot-types'
import type { ZtcEventCondition, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { ZtcEventRuleEditorDialog } from './ZtcEventRuleEditorDialog'
import { ZtcEventRuleFlowCard } from './ZtcEventRuleFlowCard'

const employee = (id: string, name: string, paused = false): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the form reads only these fields.
  ({ id, name, paused, agent: 'pelago-direct' }) as Bot
const bots = [employee('idle', 'Idle', true), employee('ada', 'Ada')]

function open(editing: ZtcEventRule | null = null): void {
  render(
    <ZtcEventRuleEditorDialog
      open
      editing={editing}
      bots={bots}
      target={{ kind: 'local' }}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />
  )
}

function saved(when: ZtcEventCondition | undefined): ZtcEventRule {
  return {
    id: 'r1',
    name: 'Mine',
    enabled: true,
    eventTypes: ['automation.completed'],
    matchMode: 'all',
    maxDepth: 6,
    cooldownMs: 5_000,
    routes: [
      {
        id: 'a',
        name: 'Look',
        ...(when ? { when } : {}),
        action: { kind: 'wake_bot', botId: 'ada', promptTemplate: 'Look' }
      }
    ],
    failureCount: 0,
    circuitBroken: false,
    createdAt: 1,
    updatedAt: 1
  }
}

const save = (): void => void fireEvent.click(screen.getByRole('button', { name: 'Save Rule' }))

beforeEach(() => upsert.mockReset().mockResolvedValue({}))
afterEach(cleanup)

it('a new rule saved as it is asks someone at work when a scheduled task fails', async () => {
  open()
  save()
  await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1))
  const rule = upsert.mock.calls[0]![0]
  expect(rule).toMatchObject({
    name: 'When: Scheduled task failed · Ask Ada',
    eventTypes: ['automation.failed'],
    routes: [{ action: { kind: 'wake_bot', botId: 'ada' } }]
  })
  // No condition that the chosen event can never meet.
  expect(rule.routes[0].when).toBeUndefined()
})

it('shows no field names, codes or template variables to someone who only reads along', () => {
  open()
  const text = document.body.textContent ?? ''
  expect(text).not.toMatch(/result\.|payload\.|\{\{|ok=|cooldown/i)
  expect(screen.queryByRole('button', { name: 'Card button clicked' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'More…' }))
  expect(screen.getByRole('button', { name: 'Card button clicked' })).toBeTruthy()
})

it('takes the score limit as a number and asks for the text to look for', async () => {
  open(saved(undefined))
  fireEvent.click(screen.getByRole('button', { name: 'Only if the score is below…' }))
  fireEvent.change(screen.getByLabelText('Score below'), { target: { value: '75' } })
  save()
  await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1))
  expect(upsert.mock.calls[0]![0].routes[0].when).toEqual({ path: 'result.score', op: '<', value: 75 })
  fireEvent.click(screen.getByRole('button', { name: 'Only if the result contains…' }))
  save()
  expect(await screen.findByText('Enter the text to look for in the result.')).toBeTruthy()
  expect(upsert).toHaveBeenCalledTimes(1)
})

it('keeps conditions it cannot show in words, and says a folded setting was changed', async () => {
  const when: ZtcEventCondition = {
    all: [
      { path: 'result.score', op: '<', value: 5 },
      { path: 'payload.delegationHandled', op: '!exists' }
    ]
  }
  open(saved(when))
  expect(screen.getByText('2 conditions, kept as they are')).toBeTruthy()
  expect(screen.getByText(/1 changed/)).toBeTruthy()
  save()
  await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1))
  expect(upsert.mock.calls[0]![0]).toMatchObject({ cooldownMs: 5_000, routes: [{ when }] })
})

it('warns when the chosen employee is paused', () => {
  const rule = saved(undefined)
  open({
    ...rule,
    routes: [{ id: 'a', name: '', action: { kind: 'wake_bot', botId: 'idle', promptTemplate: '' } }]
  })
  expect(screen.getByText(/This employee is paused and will not answer/)).toBeTruthy()
})

it('blocks saving when the chosen employee is deleted and lists available employees', async () => {
  const rule = saved(undefined)
  open({
    ...rule,
    routes: [{ id: 'a', name: 'Wake', action: { kind: 'wake_bot', botId: 'deleted-bot', promptTemplate: 'Look' } }]
  })
  save()
  expect(await screen.findByText(/deleted-bot.*Ada/)).toBeTruthy()
  expect(upsert).not.toHaveBeenCalled()
})

it('hides chain-depth jargon on rule cards and explains max triggers in plain words inside More settings', async () => {
  const rule = saved(undefined)
  const card = render(
    <ZtcEventRuleFlowCard
      rule={rule}
      botById={new Map(bots.map((b) => [b.id, b]))}
      confirmDelete={false}
      busy={false}
      onToggle={vi.fn()}
      onEdit={vi.fn()}
      onRequestDelete={vi.fn()}
      onConfirmDelete={vi.fn()}
      onCancelDelete={vi.fn()}
    />
  )
  expect(card.container.textContent).not.toMatch(/chained rules|最多连锁|最多連鎖/i)
  card.unmount()

  open(rule)
  fireEvent.click(screen.getByRole('button', { name: /More settings/i }))
  const maxInput = screen.getByLabelText(/Max triggers in a row/i) as HTMLInputElement
  expect(maxInput.value).toBe('6')
  expect(screen.getByText('Stops rules from triggering each other endlessly.')).toBeTruthy()
  fireEvent.change(maxInput, { target: { value: '4' } })
  save()
  await waitFor(() => expect(upsert).toHaveBeenCalledTimes(1))
  expect(upsert.mock.calls[0]![0]).toMatchObject({ maxDepth: 4 })
})
