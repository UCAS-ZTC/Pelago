import { describe, expect, it } from 'vitest'
import enOverlay from '../i18n/pelago-en.json'
import zhHantOverlay from '../i18n/pelago-zh-Hant.json'
import zhOverlay from '../i18n/pelago-zh.json'
import { EVENT_ONLY_SCHEDULE } from '../automation-event-triggers'
import type { BotAutomationFacts } from '../bots/bot-automation-rows'
import { waitRowLabel, type WaitRowState } from './automation-chat-row'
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
})
