// Waiting one-time reminders and event waits for the Automations overview, kept separate from scheduled tasks.
import { toast } from 'sonner'
import { botAutomationWhen } from '@/components/bots/bot-automation-when'
import { openBotSession } from '@/components/bots/bot-session-open'
import type { Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { openBotHomeTab } from '@/lib/bot-catalog'
import type { Bot } from '../../../../../shared/bot-types'
import { onceDueAt, waitDueAt } from '../../../../../shared/automation-once'
import type { BotAutomationFacts } from '../../../../../shared/bots/bot-automation-rows'
import { lookedDay } from '../../../../../shared/bots/bot-look-around'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { AutomationListRow } from '../listing/automation-list-row-identity'

export type OneTimeReminderWords = { t: Translate; intlLocale: string }

export type OneTimeReminderItem = {
  row: AutomationListRow
  id: string
  name: string
  who: string
  when: string
  dueAt: number | null
  isEventWait: boolean
  bot: Bot | null
  sessionId: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000
const CLOCK = { hour: 'numeric', minute: '2-digit' } as const

/** Matches the employee who owns this reminder, preferring the row's host when known. */
export function findReminderBot(row: AutomationListRow, bots: readonly Bot[]): Bot | null {
  const botId = row.automation.bot?.botId
  if (!botId) {
    return null
  }
  const authority = row.catalogRef?.authority
  if (authority) {
    const hostId =
      authority.kind === 'runtime'
        ? toRuntimeExecutionHostId(authority.environmentId)
        : LOCAL_EXECUTION_HOST_ID
    const onHost = bots.find((bot) => bot.id === botId && bot.hostId === hostId)
    if (onHost) {
      return onHost
    }
  }
  return bots.find((bot) => bot.id === botId) ?? null
}

/** Only still-waiting one-time reminders appear; triggered, ended, expired, paused, or cancelled ones stay hidden. */
export function isPendingOneTimeReminder(
  row: AutomationListRow,
  now: number,
  bots: readonly Bot[]
): boolean {
  const { automation } = row
  if (!automation.once || !automation.enabled || row.waitFired === true) {
    return false
  }
  // Older hosts omit firedWaits; a non-skipped retained run means the one-time wait already triggered.
  const lastStatus = row.usageSummary?.lastRunStatus
  if (row.waitFired === undefined && lastStatus && !lastStatus.startsWith('skipped_')) {
    return false
  }
  const dueAt = onceDueAt(automation)
  if (dueAt !== null && dueAt <= now) {
    return false
  }
  const bot = findReminderBot(row, bots)
  if (bot?.cancelledWaits?.some((entry) => entry.automationId === automation.id)) {
    return false
  }
  return true
}

/** Localized reminder time without seconds: "Today at 11:30 PM" / "今天 23:30", "Tomorrow at 9:00 AM" / "明天 9:00". */
export function formatReminderDeadline(
  at: number,
  now: number,
  { t, intlLocale }: OneTimeReminderWords
): string {
  const time = uiDateTimeFormat(CLOCK, intlLocale).format(at)
  if (lookedDay(at, now) === 'today') {
    return t('bots.upcoming.today', 'Today at {{time}}', { time })
  }
  if (lookedDay(now, at) === 'yesterday') {
    return t('bots.upcoming.tomorrow', 'Tomorrow at {{time}}', { time })
  }
  const options: Intl.DateTimeFormatOptions =
    Math.abs(at - now) < 6 * DAY_MS
      ? { weekday: 'short', ...CLOCK }
      : { month: 'short', day: 'numeric', ...CLOCK }
  return uiDateTimeFormat(options, intlLocale).format(at)
}

/** Time-only reminders show when they fire; event waits name what they wait for and the latest deadline. */
export function formatOneTimeReminderWhen(
  automation: BotAutomationFacts,
  now: number,
  words: OneTimeReminderWords
): string {
  const { t } = words
  const isEventWait = (automation.on ?? []).length > 0
  const by = automation.once?.by
  if (!isEventWait) {
    return by !== undefined
      ? formatReminderDeadline(by, now, words)
      : t('components.native-chat.automationRun.noDeadline', 'No deadline')
  }
  const what = botAutomationWhen(automation) || t('components.native-chat.automationRun.what.other', 'Event')
  return by !== undefined
    ? t('pelago.automatic.reminderWaitBy', 'Waiting: {{what}} · latest {{time}}', {
        what,
        time: formatReminderDeadline(by, now, words)
      })
    : t('pelago.automatic.reminderWaitOnly', 'Waiting: {{what}}', { what })
}

/** Pending one-time reminders sorted soonest deadline first, then oldest created first. */
export function buildOneTimeReminderItems(
  rows: readonly AutomationListRow[],
  bots: readonly Bot[],
  now: number,
  words: OneTimeReminderWords
): OneTimeReminderItem[] {
  return rows
    .filter((row) => isPendingOneTimeReminder(row, now, bots))
    .toSorted(
      (left, right) =>
        waitDueAt(left.automation) - waitDueAt(right.automation) ||
        left.automation.createdAt - right.automation.createdAt
    )
    .map((row) => {
      const { automation } = row
      const bot = findReminderBot(row, bots)
      return {
        row,
        id: row.key,
        name: automation.name,
        who: bot
          ? bot.name
          : automation.bot
            ? words.t('pelago.automatic.employeeGone', 'An employee who is no longer here')
            : '',
        when: formatOneTimeReminderWhen(automation, now, words),
        dueAt: automation.once?.by ?? null,
        isEventWait: (automation.on ?? []).length > 0,
        bot,
        sessionId: automation.bot?.chat?.sessionId ?? null
      }
    })
}

export function matchesOneTimeReminderSearch(
  item: Pick<OneTimeReminderItem, 'name' | 'who' | 'when'>,
  query: string
): boolean {
  const wanted = query.trim().toLocaleLowerCase()
  return !wanted || `${item.name}\n${item.who}\n${item.when}`.toLocaleLowerCase().includes(wanted)
}

/** Opens the chat where the reminder was set, falling back to the employee's Home chat. */
export function openOneTimeReminderChat(
  item: Pick<OneTimeReminderItem, 'bot' | 'sessionId'>,
  t: Translate
): void {
  if (!item.bot) {
    toast.error(
      t(
        'pelago.automatic.reminderChatUnavailable',
        'The chat for this reminder is no longer available.'
      )
    )
    return
  }
  if (item.sessionId) {
    openBotSession(item.bot, item.sessionId)
  } else {
    void openBotHomeTab(item.bot)
  }
}
