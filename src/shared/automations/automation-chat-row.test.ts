import { describe, expect, it } from 'vitest'
import enOverlay from '../i18n/pelago-en.json'
import zhHantOverlay from '../i18n/pelago-zh-Hant.json'
import zhOverlay from '../i18n/pelago-zh.json'
import { EVENT_ONLY_SCHEDULE } from '../automation-event-triggers'
import type { BotAutomationFacts } from '../bots/bot-automation-rows'
import { botWaitTimeFormat } from '../bots/bot-row-line'
import { waitRowLabel, waitRowStatus, waitRowThen, type WaitRowState } from './automation-chat-row'
import { AUTOMATION_RUN_COPY, sayAutomationRunEnglish } from './automation-run-row-copy'
import { automationRunLabel } from './automation-run-row-words'

const reminderAutomation: BotAutomationFacts = {
  id: 'rem-1',
  name: '给客户回电话提醒',
  enabled: true,
  nextRunAt: 0,
  updatedAt: 0,
  ...EVENT_ONLY_SCHEDULE,
  workspaceId: null,
  once: { by: 2000 }
}

const eventWaitAutomation: BotAutomationFacts = {
  ...reminderAutomation,
  id: 'wait-1',
  name: 'Wait for PR comment',
  on: [{ id: 'ev-1', source: 'github', event: 'comment', subject: 'org/repo#1' }]
}

describe('waitRowLabel & automationRunLabel for reminders vs event waits', () => {
  it.each<WaitRowState>([
    { kind: 'ended', ending: { kind: 'deadline', at: 2000 } },
    { kind: 'ended', ending: { kind: 'deadline', at: 2000 }, on: [] },
    { kind: 'past', at: 2000 },
    { kind: 'over' }
  ])('says Reminded for a time-only reminder in %o', (state) => {
    expect(waitRowLabel(state, sayAutomationRunEnglish, reminderAutomation)).toBe('Reminded')
  })

  it.each<WaitRowState>([
    { kind: 'ended', ending: { kind: 'event', at: 1500, actor: 'Nora' } },
    { kind: 'ended', ending: { kind: 'deadline', at: 2000 }, on: eventWaitAutomation.on },
    { kind: 'past', at: 2000 },
    { kind: 'over' }
  ])('says Ended for an event wait in %o', (state) => {
    expect(waitRowLabel(state, sayAutomationRunEnglish, eventWaitAutomation)).toBe('Ended')
  })

  it('keeps Waiting and Cancelled unchanged for both reminders and event waits', () => {
    const waiting: WaitRowState = { kind: 'waiting', once: { by: 2000 } }
    const cancelled: WaitRowState = { kind: 'cancelled', at: 1000 }
    expect(waitRowLabel(waiting, sayAutomationRunEnglish, reminderAutomation)).toBe('Waiting')
    expect(waitRowLabel(cancelled, sayAutomationRunEnglish, reminderAutomation)).toBe('Cancelled')
    expect(waitRowLabel(waiting, sayAutomationRunEnglish, eventWaitAutomation)).toBe('Waiting')
    expect(waitRowLabel(cancelled, sayAutomationRunEnglish, eventWaitAutomation)).toBe('Cancelled')
  })

  it('uses Reminded vs Ended for run rows fired by a reminder vs an event wait', () => {
    expect(
      automationRunLabel(
        {
          runId: 'r-rem',
          automation: reminderAutomation,
          trigger: 'scheduled',
          wait: { kind: 'deadline', at: 2000 },
          instructionsLength: 0
        },
        sayAutomationRunEnglish
      )
    ).toBe('Reminded')

    expect(
      automationRunLabel(
        {
          runId: 'r-wait',
          automation: eventWaitAutomation,
          trigger: 'event',
          wait: { kind: 'event', at: 1500 },
          instructionsLength: 0
        },
        sayAutomationRunEnglish
      )
    ).toBe('Ended')
  })

  it('keeps shared English copy aligned with desktop 3-locale overlays', () => {
    expect(AUTOMATION_RUN_COPY.reminded).toBe('Reminded')
    expect(AUTOMATION_RUN_COPY.waitOver).toBe('Ended')
    expect(enOverlay.components['native-chat'].automationRun.reminded).toBe('Reminded')
    expect(enOverlay.components['native-chat'].automationRun.waitOver).toBe('Ended')
    expect(zhOverlay.components['native-chat'].automationRun.reminded).toBe('已提醒')
    expect(zhOverlay.components['native-chat'].automationRun.waitOver).toBe('已结束')
    expect(zhHantOverlay.components['native-chat'].automationRun.reminded).toBe('已提醒')
    expect(zhHantOverlay.components['native-chat'].automationRun.waitOver).toBe('已結束')
  })

  it('uses reminder copy instead of Until for waiting time-only reminders, and omits seconds', () => {
    const waiting: WaitRowState = { kind: 'waiting', once: { by: 2000 } }
    const wording = {
      say: sayAutomationRunEnglish,
      formatTime: () => 'Tue 12:01 AM',
      schedule: ''
    }
    expect(waitRowStatus(reminderAutomation, waiting, wording)).toBe('Reminds you Tue 12:01 AM')
    expect(waitRowStatus(eventWaitAutomation, waiting, wording)).toBe('Until Tue 12:01 AM')
    expect(waitRowThen(reminderAutomation, { by: 2000 }, wording)).toBe(
      'Reminds you once at Tue 12:01 AM'
    )
    expect(waitRowThen(eventWaitAutomation, { by: 2000 }, wording)).toBe(
      'Runs once; at Tue 12:01 AM if nothing came'
    )

    // Relative reminders often land on non-zero seconds; wait-time formatting must omit seconds.
    const now = new Date(2026, 11, 28, 23, 51, 30).getTime()
    const at = new Date(2026, 11, 29, 0, 1, 30).getTime()
    const fmt = botWaitTimeFormat(at, now)
    expect(fmt.second).toBeUndefined()
    expect(fmt.minute).toBe('2-digit')

    expect((AUTOMATION_RUN_COPY as Record<string, string>).remindsAt).toBe('Reminds you {{time}}')
    expect(AUTOMATION_RUN_COPY.thenAt).toBe('Reminds you once at {{time}}')
    const enRun = enOverlay.components['native-chat'].automationRun as Record<string, string>
    const zhRun = zhOverlay.components['native-chat'].automationRun as Record<string, string>
    const zhHantRun = zhHantOverlay.components['native-chat'].automationRun as Record<string, string>
    expect(enRun.remindsAt).toBe('Reminds you {{time}}')
    expect(zhRun.remindsAt).toBe('将在 {{time}} 提醒')
    expect(zhHantRun.remindsAt).toBe('將在 {{time}} 提醒')
    expect(enRun.thenAt).toBe('Reminds you once at {{time}}')
    expect(zhRun.thenAt).toBe('在 {{time}} 提醒你一次')
    expect(zhHantRun.thenAt).toBe('於 {{time}} 提醒你一次')
  })
})
