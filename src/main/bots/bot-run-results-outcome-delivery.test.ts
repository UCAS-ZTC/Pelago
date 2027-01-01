import { describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationResultNote } from '../../shared/bots/bot-automation-result-note'
import type { Bot } from '../../shared/bot-types'
import {
  deliverBotRunResult,
  type BotRunDeliveryDependencies,
  type BotRunResult
} from './bot-run-results'

const BOT = {
  id: 'bot-1',
  name: 'Mia',
  folderWorkspaceId: 'fw-1',
  agent: 'pelago-direct',
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true }
} as unknown as Bot

const AUTOMATION = {
  id: 'auto-1',
  name: 'Weekly Deck',
  dtstart: 1_000,
  bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' }
} as unknown as Pick<Automation, 'id' | 'name' | 'dtstart' | 'bot' | 'trial'>

function makeDeps() {
  const notes: AutomationResultNote[] = []
  const chatMessages: string[] = []
  const deps: BotRunDeliveryDependencies = {
    noteToChat: vi.fn(async (_bot, note) => {
      notes.push(note)
    }),
    sendToChat: vi.fn(async (_bot, text) => {
      chatMessages.push(text)
    }),
    postAsBot: vi.fn(() => null),
    cloudSignedOut: () => false,
    noteToRun: vi.fn(async () => {}),
    replyInThread: vi.fn(() => null),
    turnForOf: vi.fn(async () => 'owner' as const),
    notify: vi.fn()
  }
  return { deps, notes, chatMessages }
}

function baseResult(overrides: Partial<BotRunResult>): BotRunResult {
  return {
    automation: AUTOMATION,
    run: { id: 'run-1', trigger: 'scheduled' },
    bot: BOT,
    target: { runsIn: 'new', resultsTo: 'chat', letBotReact: false },
    sessionId: 'chat-run-1',
    ended: { outcome: 'success', message: '' },
    ...overrides
  }
}

describe('bot run result delivery preserves failure/stopped copy and delivers non-text deliverable runs', () => {
  it('shows the real failure reason instead of an earlier run_result summary when the turn fails or ends empty', async () => {
    const { deps, notes } = makeDeps()

    const completion = await deliverBotRunResult(
      deps,
      baseResult({
        ended: { outcome: 'success', message: '' },
        outcomeMeta: {
          outcome: 'achieved',
          outcomeSummary: 'Checked inbox earlier'
        }
      })
    )

    expect(completion.status).toBe('dispatch_failed')
    expect(notes).toHaveLength(1)
    expect(notes[0]?.outcome).toBe('couldNotFinish')
    expect(notes[0]?.result).not.toBe('Checked inbox earlier')
    expect(notes[0]?.runOutcome).toBeUndefined()
  })

  it('shows the stopped reason instead of an earlier run_result summary when the run is cancelled', async () => {
    const { deps, notes } = makeDeps()

    const completion = await deliverBotRunResult(
      deps,
      baseResult({
        ended: { outcome: 'cancellation', message: '' },
        outcomeMeta: {
          outcome: 'achieved',
          outcomeSummary: 'Checked inbox earlier'
        }
      })
    )

    expect(completion.status).toBe('dispatch_failed')
    expect(notes).toHaveLength(1)
    expect(notes[0]?.outcome).toBe('couldNotFinish')
    expect(notes[0]?.stopped).toBe(true)
    expect(notes[0]?.result).not.toBe('Checked inbox earlier')
    expect(notes[0]?.runOutcome).toBeUndefined()
  })

  it('delivers the Home Chat result card when a run finishes with non-text deliverables and a run_result summary', async () => {
    const { deps, notes } = makeDeps()

    const completion = await deliverBotRunResult(
      deps,
      baseResult({
        ended: { outcome: 'success', message: '', hasNonTextResult: true },
        outcomeMeta: {
          outcome: 'achieved',
          outcomeSummary: 'Generated Q4 deck',
          deliverables: [{ name: 'q4.pptx', path: '/tmp/q4.pptx' }]
        }
      })
    )

    expect(completion.status).toBe('completed')
    expect(deps.noteToChat).toHaveBeenCalledTimes(1)
    expect(notes[0]?.outcome).toBe('finished')
    expect(notes[0]?.result).toBe('Generated Q4 deck')
    expect(notes[0]?.deliverables).toEqual([{ name: 'q4.pptx', path: '/tmp/q4.pptx' }])
  })

  it('stays silent when the employee explicitly returns NO_REPLY even with non-text flag', async () => {
    const { deps } = makeDeps()

    const completion = await deliverBotRunResult(
      deps,
      baseResult({
        ended: { outcome: 'success', message: 'NO_REPLY', hasNonTextResult: true },
        outcomeMeta: {
          outcome: 'nothing_to_do',
          outcomeSummary: 'Nothing new to report'
        }
      })
    )

    expect(completion.status).toBe('completed')
    expect(deps.noteToChat).not.toHaveBeenCalled()
    expect(deps.sendToChat).not.toHaveBeenCalled()
  })
})
