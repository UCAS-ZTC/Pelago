// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BotCatalog from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'

const catalog = vi.hoisted(() => ({ bots: [] as unknown[], updateBot: vi.fn() }))
vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalog>()),
  useBots: () => catalog.bots,
  updateBot: catalog.updateBot
}))
const openBotSettings = vi.hoisted(() => vi.fn())
vi.mock('@/components/bots/bot-settings-open', () => ({ openBotSettings }))

import { AutomaticWorkSections } from './AutomaticWorkSections'
import type { AutomaticWorkRow } from './automatic-work-rows'
import type { AutomaticWork } from './use-automatic-work'

const row = (change: Partial<AutomaticWorkRow>): AutomaticWorkRow => ({
  id: 'x',
  kind: 'workflow',
  name: 'Morning news',
  when: 'Weekdays at 9:00',
  who: 'Ada',
  on: true,
  nextAt: null,
  last: null,
  problem: null,
  ...change
})

function work(change: Partial<AutomaticWork> = {}): AutomaticWork {
  return {
    workflows: [row({ id: 'p1' })],
    rules: [row({ id: 'r1', kind: 'rule', name: 'Look into failures', on: false, problem: 'Stopped' })],
    briefings: [row({ id: 'daily', kind: 'briefing', name: 'Daily briefing', who: 'Home' })],
    settings: {
      briefing: null,
      channels: [],
      memoryReview: {
        autoEnabled: true,
        daytimeCatchup: true,
        lastRunAt: 0,
        lastAutoRunAt: 0,
        lastAutoDateKey: null,
        lastTriggerKind: null,
        lastOutcome: null,
        lastRunnerLabel: null,
        lastCreatedCount: 0
      },
      refresh: async () => undefined
    },
    savingId: null,
    setOn: vi.fn(),
    open: vi.fn(),
    briefingOpen: false,
    setBriefingOpen: vi.fn(),
    refresh: vi.fn(),
    ...change
  }
}

const show = (value: AutomaticWork, query = ''): void =>
  void render(
    <AutomaticWorkSections work={value} query={query} now={0} showHost={false} withHeader={false} />
  )
const line = (id: string): HTMLElement =>
  document.querySelector<HTMLElement>(`[data-automatic-work-row="${id}"]`)!

const employee = (id: string, name: string, change: Partial<Bot> = {}): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the rows read only these fields.
  ({ id, name, agent: 'pelago-direct', hostId: 'local', paused: false, ...change }) as Bot

beforeEach(() => {
  catalog.bots = [employee('ada', 'Ada'), employee('ben', 'Ben'), employee('cleo', 'Cleo', { paused: true })]
  catalog.updateBot.mockReset().mockResolvedValue(undefined)
  openBotSettings.mockReset()
})
afterEach(cleanup)

describe('work that runs by itself', () => {
  it('lists every kind, with why a rule does not run', () => {
    show(work())
    for (const name of ['Workflows', 'When something happens', 'Briefings', 'Done by Pelago on its own']) {
      expect(screen.getByRole('group', { name })).toBeTruthy()
    }
    expect(within(line('r1')).getByText('Stopped')).toBeTruthy()
  })

  it('opens a row on click, and the switch only switches', () => {
    const value = work()
    show(value)
    fireEvent.click(within(line('p1')).getByRole('switch'))
    expect(value.setOn).toHaveBeenCalledWith(value.workflows[0], false)
    expect(value.open).not.toHaveBeenCalled()
    fireEvent.click(line('p1'))
    expect(value.open).toHaveBeenCalledWith(value.workflows[0])
  })

  it('finds rows by name or person, and leaves the upkeep out of a search', () => {
    show(work(), 'failures')
    expect(line('r1')).toBeTruthy()
    expect(line('p1')).toBeNull()
    expect(line('look-around')).toBeNull()
  })
})

describe('what Pelago does on its own', () => {
  it('counts working employees and turns all of them off at once', () => {
    show(work())
    expect(within(line('look-around')).getByText('All 2 employees')).toBeTruthy()
    fireEvent.click(within(line('look-around')).getByRole('switch'))
    expect(catalog.updateBot.mock.calls).toEqual([
      [catalog.bots[0], { lookAround: { on: false } }],
      [catalog.bots[1], { lookAround: { on: false } }]
    ])
  })

  it('unfolds to one switch for each employee, and turns the rest on again', () => {
    catalog.bots = [employee('ada', 'Ada', { tidyUp: { on: false } }), employee('ben', 'Ben')]
    show(work())
    expect(within(line('tidy-up')).getByText('1 of 2 employees')).toBeTruthy()
    fireEvent.click(line('tidy-up'))
    fireEvent.click(within(line('tidy-up:ada')).getByRole('switch'))
    expect(catalog.updateBot).toHaveBeenCalledWith(catalog.bots[0], { tidyUp: { on: true } })
    fireEvent.click(line('tidy-up:ben'))
    expect(openBotSettings).toHaveBeenCalledWith('ben', 'tidy-up')
  })

  it('is not there before the first employee', () => {
    catalog.bots = []
    show(work())
    expect(screen.queryByRole('group', { name: 'Done by Pelago on its own' })).toBeNull()
  })
})
