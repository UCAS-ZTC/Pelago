// Reminders and scheduled runs that start >10 minutes late tell the employee the original schedule and delay.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_ONLY_SCHEDULE } from '../../shared/automation-event-triggers'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { AutomationService } from './automation-service'
import { createBotAutomationDispatcher, type BotAutomationSessions } from './bot-automation-launch'
import { bot, storeWith, TURN_ENDED } from './automation-launch.test-fixture'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

function captureBotDispatcher() {
  const sent: { text: string; instructionsLength?: number }[] = []
  const sendOf = (sessionId: string) => ({ sessionId, clientMessageId: 'm1', fingerprint: 'fp1' })
  const sessions: BotAutomationSessions = {
    startConversation: async (_bot, input) => {
      sent.push({ text: input.text, instructionsLength: input.run?.automationRun?.instructionsLength })
      return sendOf('new-chat')
    },
    sendToBotChat: async (_bot, _chatId, text, run) => {
      sent.push({ text, instructionsLength: run?.automationRun?.instructionsLength })
      return sendOf('bot-chat')
    },
    sendToSession: async (_bot, sessionId, text, run) => {
      sent.push({ text, instructionsLength: run?.automationRun?.instructionsLength })
      return sendOf(sessionId)
    },
    release: async () => {},
    sendToChat: async (_bot, text, run) => {
      sent.push({ text, instructionsLength: run?.automationRun?.instructionsLength })
      return sendOf('home-chat')
    }
  }
  const dispatcher = createBotAutomationDispatcher(sessions, {
    watch: async () => ({ next: async () => TURN_ENDED, dispose: () => {} }),
    deliver: async () => ({ status: 'completed' }),
    couldNotStart: () => {}
  })
  return { sent, dispatcher }
}

describe('late reminder and scheduled run notice', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-late-automation-'))
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance']
    })
  })

  afterEach(async () => {
    await closeTestStores()
    vi.useRealTimers()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('tells the employee original time and delay when a one-shot reminder runs over 10 minutes late', async () => {
    // 2026-12-29 09:00 Asia/Shanghai == 2026-12-29T01:00:00Z
    const scheduledAt = Date.parse('2026-12-29T01:00:00Z')
    // Created 1 hour earlier, computer off at 09:00, turns on at 11:30 Asia/Shanghai (2h 30m late).
    vi.setSystemTime(scheduledAt - 60 * 60 * 1000)
    const { store, automation } = await storeWith({
      name: 'Morning standup reminder',
      prompt: 'Remind the user about standup',
      timezone: 'Asia/Shanghai',
      timezoneExplicit: true,
      ...EVENT_ONLY_SCHEDULE,
      once: { by: scheduledAt },
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    vi.setSystemTime(scheduledAt + 149 * 60 * 1000)

    const { sent, dispatcher } = captureBotDispatcher()
    const service = new AutomationService(store, { botDispatcher: dispatcher })
    service.start()
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    service.stop()

    const { text, instructionsLength } = sent[0]!
    expect(text.startsWith(automation.prompt)).toBe(true)
    expect(instructionsLength).toBe(automation.prompt.length)
    expect(text).toContain('09:00')
    expect(text).toMatch(/2 hours? 30 minutes?/i)
    expect(text).not.toContain('it is 2026-12-29T01:00:00.000Z')
    expect(text).toMatch(/mention|let .* know|tell/i)
  })

  it('leaves an on-time one-shot reminder unaffected (under 10 minutes)', async () => {
    const scheduledAt = Date.parse('2026-12-29T01:00:00Z')
    vi.setSystemTime(scheduledAt - 60 * 60 * 1000)
    const { store, automation } = await storeWith({
      name: 'On-time reminder',
      prompt: 'Remind the user now',
      timezone: 'Asia/Shanghai',
      timezoneExplicit: true,
      ...EVENT_ONLY_SCHEDULE,
      once: { by: scheduledAt },
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    // 5 minutes after scheduledAt (< 10 min threshold)
    vi.setSystemTime(scheduledAt + 4 * 60 * 1000)

    const { sent, dispatcher } = captureBotDispatcher()
    const service = new AutomationService(store, { botDispatcher: dispatcher })
    service.start()
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    service.stop()

    const { text } = sent[0]!
    expect(text.startsWith(automation.prompt)).toBe(true)
    expect(text).not.toMatch(/\blate\b/i)
  })

  it('tells the employee original time and delay when a recurring scheduled task runs over 10 minutes late', async () => {
    // Daily at 09:00 Asia/Shanghai (01:00Z), 180 min grace.
    vi.setSystemTime(Date.parse('2026-12-29T00:00:00Z'))
    const { store, automation } = await storeWith({
      name: 'Daily briefing',
      prompt: 'Send the daily briefing',
      timezone: 'Asia/Shanghai',
      timezoneExplicit: true,
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: Date.parse('2026-12-28T00:00:00Z'),
      missedRunGraceMinutes: 180,
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    // Wakes up 45 minutes late at 09:45 Asia/Shanghai.
    vi.setSystemTime(Date.parse('2026-12-29T01:44:00Z'))

    const { sent, dispatcher } = captureBotDispatcher()
    const service = new AutomationService(store, { botDispatcher: dispatcher })
    service.start()
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    service.stop()

    const { text, instructionsLength } = sent[0]!
    expect(text.startsWith(automation.prompt)).toBe(true)
    expect(instructionsLength).toBe(automation.prompt.length)
    expect(text).toContain('09:00')
    expect(text).toMatch(/45 minutes?/i)
    expect(text).toMatch(/mention|let .* know|tell/i)
  })

  it('leaves an on-time recurring scheduled task and manual runs unaffected', async () => {
    vi.setSystemTime(Date.parse('2026-12-29T00:00:00Z'))
    const { store, automation } = await storeWith({
      name: 'Daily briefing',
      prompt: 'Send the daily briefing',
      timezone: 'Asia/Shanghai',
      timezoneExplicit: true,
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: Date.parse('2026-12-28T00:00:00Z'),
      missedRunGraceMinutes: 180,
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    // 4 minutes after 09:00 (on time, within spread + tick, well under 10 min).
    vi.setSystemTime(Date.parse('2026-12-29T01:03:00Z'))

    const { sent, dispatcher } = captureBotDispatcher()
    const service = new AutomationService(store, { botDispatcher: dispatcher })
    service.start()
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    await service.runNow(automation.id)
    await vi.advanceTimersByTimeAsync(1_000)
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    service.stop()

    expect(sent[0]!.text).toBe(automation.prompt)
    expect(sent[1]!.text).toBe(automation.prompt)
  })

  it('tells the employee when a deadline wait runs over 10 minutes late and honors the exact 10-minute boundary', async () => {
    const { automationDeadlinePrompt, automationRunPrompt, LATE_AUTOMATION_RUN_MS } = await import(
      './automation-event-prompt'
    )
    const scheduled = Date.parse('2026-12-29T01:00:00Z') // 09:00 Asia/Shanghai

    // 9m 59s late: strictly on time, untouched.
    expect(
      automationRunPrompt('Daily check', undefined, null, {
        scheduledFor: scheduled,
        now: scheduled + LATE_AUTOMATION_RUN_MS - 1_000,
        timezone: 'Asia/Shanghai'
      })
    ).toBe('Daily check')

    // Exactly 10m 00s late: includes original scheduled time and 10 minutes late.
    const atBoundary = automationRunPrompt('Daily check', undefined, null, {
      scheduledFor: scheduled,
      now: scheduled + LATE_AUTOMATION_RUN_MS,
      timezone: 'Asia/Shanghai'
    })
    expect(atBoundary.startsWith('Daily check')).toBe(true)
    expect(atBoundary).toContain('09:00')
    expect(atBoundary).toContain('10 minutes late')

    // Wait with event trigger that hit its deadline 25 minutes late.
    const lateWait = automationDeadlinePrompt('Follow up if no reply', scheduled, true, {
      now: scheduled + 25 * 60 * 1000,
      timezone: 'Asia/Shanghai'
    })
    expect(lateWait.startsWith('Follow up if no reply')).toBe(true)
    expect(lateWait).toContain('09:00')
    expect(lateWait).toContain('25 minutes late')
    expect(lateWait).toContain("wait's only run")
  })

  it('tells the employee when a pending run held across restart launches over 10 minutes late', async () => {
    vi.setSystemTime(Date.parse('2026-12-29T01:00:00Z')) // 09:00 Asia/Shanghai
    const { store, automation } = await storeWith({
      name: 'Morning sync',
      prompt: 'Post morning sync',
      timezone: 'Asia/Shanghai',
      timezoneExplicit: true,
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: Date.parse('2026-12-28T00:00:00Z'),
      missedRunGraceMinutes: 180,
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    // Simulate a pending scheduled run created at 09:00 before restart, then relaunched 30 min later.
    store.createAutomationRun(automation, Date.parse('2026-12-29T01:00:00Z'), 'scheduled')
    vi.setSystemTime(Date.parse('2026-12-29T01:29:00Z'))

    const { sent, dispatcher } = captureBotDispatcher()
    const service = new AutomationService(store, { botDispatcher: dispatcher })
    service.start()
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    service.stop()

    expect(sent[0]!.text.startsWith(automation.prompt)).toBe(true)
    expect(sent[0]!.text).toContain('09:00')
    expect(sent[0]!.text).toContain('30 minutes late')
  })
})
