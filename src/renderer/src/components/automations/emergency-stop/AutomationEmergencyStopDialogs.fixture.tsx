// Picture of the question before automatic runs go on, with what was kept while they were stopped.
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { defineFixture } from '@/component-fixtures/component-fixture'
import type {
  AutomationEmergencyStopStatusResponse,
  EmergencyStopHeldItemSummary,
  HeldEventFacts
} from '../../../../../shared/automations/automation-emergency-stop'
import { AutomationEmergencyResumeConfirmDialog } from './AutomationEmergencyStopDialogs'

const at = (hour: number, minute: number): number => new Date(2026, 11, 31, hour, minute).getTime()
const event = (hour: number, minute: number, about: HeldEventFacts): EmergencyStopHeldItemSummary => ({
  id: `${hour}:${minute}`, kind: 'ztc_event', title: '失败说明', occurredAt: at(hour, minute), about
})
const STATUS: AutomationEmergencyStopStatusResponse = {
  stopped: true, unreadable: false, stoppedAt: at(12, 34), stoppedByKind: 'owner', stoppedByBotId: null, stoppedByName: null,
  reason: null, resumedAt: null, replayingHeld: false, updatedAt: at(12, 34), heldCount: 5, heldEventsCount: 4, heldOnceCount: 1,
  heldItems: [
    event(13, 2, { type: 'bot.turn.failed', who: '叶青', error: 'Antigravity hit its usage limit.' }),
    event(13, 40, { type: 'automation.failed', who: '叶青', what: '每日顾客评价汇总', error: 'The agent hit its usage limit.' }),
    event(14, 5, { type: 'delegation.failed', who: '何川', what: '向三家供应商询价纸杯' }),
    { id: 'mail', kind: 'event', title: '供应商来信时整理', occurredAt: at(15, 11), about: { who: '纸杯供应商', what: '一月报价单' } },
    { id: 'once', kind: 'once', title: '提醒交房租', occurredAt: at(16, 0) }
  ]
}

export const keptEvents = defineFixture({
  width: 560,
  render: () => (
    <AutomationEmergencyResumeConfirmDialog open busy={false} status={STATUS} onOpenChange={() => {}} onConfirm={() => {}} />
  ),
  interact: async () => {
    await i18n.changeLanguage(await loadRendererUiLanguage('zh'))
  }
})
