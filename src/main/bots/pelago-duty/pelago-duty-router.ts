// Brings what happened to the employee who is responsible for it, at once and without a rule.
//
// Matters for the same employee that happen together go out as one message. If they cannot deal with it (their own
// turn breaks off), it goes to whoever is above them; at the top it waits and goes out again as soon as an employee
// on the same model service gets an answer, because then the cause is gone. A restart does not lose it. Nothing here asks a model who is responsible.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { mayContactOwner } from '../../../shared/ztc-bots/pelago-org-authority'
import {
  DUTY_RULE_ID,
  DUTY_WAITS,
  dutyMessage,
  dutyRuleName,
  type DutyRole
} from '../../../shared/ztc-events/pelago-duty-message'
import { failureCause } from '../../../shared/ztc-events/pelago-failure-triage'
import type { EventWordsLocale } from '../../../shared/ztc-events/ztc-event-result-words'
import type { ZtcEventDispatchRecord, ZtcEventEnvelope } from '../../../shared/ztc-events/ztc-event-types'
import {
  dutyCallFor,
  managerOnDuty,
  mayBeSomebodysDuty,
  sameModelService,
  takenByRule,
  type DutyEvent,
  type DutyOrg
} from './pelago-duty-decision'

/** What happens together is told together: a start after a night off finds several missed tasks. */
export const DUTY_GATHER_MS = 5_000
const MAX_TRIES = 3
const TEN_MINUTES = 10 * 60_000
/** How long the same trouble with the same thing is not told again. */
const QUIET_MS: Readonly<Record<string, number>> = {
  'automation.failed': 6 * 60 * 60_000,
  'automation.missed': TEN_MINUTES,
  'automation.completed': TEN_MINUTES,
  'bot.turn.failed': TEN_MINUTES
}
const UNCLAIMED_QUIET_MS = 24 * 60 * 60_000

type Matter = {
  botId: string
  role: DutyRole
  events: ZtcEventEnvelope[]
  tries: number
  /** Its words may hold a web page's or a stranger's; stays with the matter wherever it goes. */
  fromOutside: boolean
}

export type DutyRouterDeps = {
  org: () => DutyOrg
  isStopped: () => Promise<boolean>
  /** Whether the work in that chat had just read something from outside the company. */
  readOutside: (sessionId: string) => boolean
  /** `openedBy` names the turn this message will open. */
  send: (input: {
    bot: Bot
    text: string
    messageId: string
    fromOutside: boolean
  }) => Promise<{ sessionId: string; delivered: boolean; openedBy: string }>
  record: (dispatch: ZtcEventDispatchRecord) => Promise<void>
  /** Events of the last day whose last word in the history is that they wait. */
  unfinished: () => Promise<ZtcEventEnvelope[]>
  locale: () => EventWordsLocale
  cli: string
  gatherMs?: number
}

export class PelagoDutyRouter {
  private readonly gathering = new Map<string, { matter: Matter; timer: ReturnType<typeof setTimeout> }>()
  private readonly told = new BoundedMap<string, number>({ maxEntries: 1_000 })
  private readonly underWay = new BoundedMap<string, Matter>({ maxEntries: 200 })
  private readonly waiting = new Map<string, Matter>()
  private lastRecordedAt = 0
  private disposed = false

  constructor(private readonly deps: DutyRouterDeps) {}

  dispose(): void {
    this.disposed = true
    for (const { timer } of this.gathering.values()) {
      clearTimeout(timer)
    }
    this.gathering.clear()
    this.waiting.clear()
    this.underWay.clear()
  }

  /** After a start: what still waited when Pelago closed goes out again. */
  async resume(): Promise<void> {
    const events = await this.deps.unfinished()
    for (const event of events) {
      const call = this.disposed ? null : dutyCallFor(event, this.deps.org())
      if (call) {
        // Whose words it held was known only to the earlier run.
        this.gather({ botId: call.bot.id, role: call.role, events: [event], tries: 0, fromOutside: true })
      }
    }
  }

  /** Whether the company's records name somebody for this event, other than for one from outside. */
  finds(event: Omit<DutyEvent, 'payload'> & { payload?: DutyEvent['payload'] }): boolean {
    return (
      !this.disposed &&
      mayBeSomebodysDuty(event) &&
      event.source !== 'local.webhook' &&
      dutyCallFor({ ...event, payload: event.payload ?? {} }, this.deps.org()) !== null
    )
  }

  /** Called once for every event, after the owner's own rules had their turn. */
  afterRules(
    event: ZtcEventEnvelope,
    dispatches: readonly Pick<ZtcEventDispatchRecord, 'actionKind'>[]
  ): void {
    if (this.disposed) {
      return
    }
    try {
      if (this.settlesEarlierCall(event) || !mayBeSomebodysDuty(event)) {
        return
      }
      const call = dutyCallFor(event, this.deps.org())
      if (call && !takenByRule(event, dispatches) && !this.toldLately(call.bot.id, event)) {
        const chat = event.payload.chatSessionId ?? event.payload.sessionId
        this.gather({
          botId: call.bot.id,
          role: call.role,
          events: [event],
          tries: 0,
          fromOutside:
            call.role === 'unclaimed' || (typeof chat === 'string' && this.deps.readOutside(chat))
        })
      }
    } catch (error) {
      console.warn('[pelago-duty] could not find who is responsible', error)
    }
  }

  /** The end of a turn an earlier message of ours opened; also lets waiting matters go out again. */
  private settlesEarlierCall(event: ZtcEventEnvelope): boolean {
    if (event.type === 'bot.turn.completed') {
      this.underWay.delete(String(event.payload.openedBy))
      if (this.waiting.size > 0) {
        const { bots } = this.deps.org()
        const one = (id: string | undefined): Bot | undefined => bots.find((bot) => bot.id === id)
        for (const [key, matter] of this.waiting) {
          if (sameModelService(one(event.actorBotId), one(matter.botId))) {
            this.waiting.delete(key)
            this.gather(matter)
          }
        }
      }
      return true
    }
    const matter =
      event.type === 'bot.turn.failed' ? this.underWay.get(String(event.payload.openedBy)) : undefined
    if (!matter) {
      return false
    }
    this.underWay.delete(String(event.payload.openedBy))
    this.passUp(matter)
    return true
  }

  private passUp(matter: Matter): void {
    const org = this.deps.org()
    const manager = managerOnDuty(matter.botId, org)
    if (!manager) {
      this.holdBack(matter)
      return
    }
    const failed = org.bots.find(({ id }) => id === matter.botId)?.name ?? ''
    this.gather({
      botId: manager.id,
      role: matter.role === 'unclaimed' ? 'unclaimed' : 'people',
      events: matter.events.map((event) => ({
        ...event,
        payload: { ...event.payload, couldNotDeal: failed }
      })),
      tries: matter.tries,
      fromOutside: matter.fromOutside
    })
  }

  private holdBack(matter: Matter): void {
    if (matter.tries + 1 < MAX_TRIES) {
      const key = `${matter.botId}|${matter.role}`
      const before = this.waiting.get(key)
      this.waiting.set(key, {
        ...matter,
        events: [...(before?.events ?? []), ...matter.events],
        tries: matter.tries + 1,
        fromOutside: matter.fromOutside || before?.fromOutside === true
      })
      void this.record(matter, 'skipped', { summary: DUTY_WAITS })
    }
  }

  private toldLately(botId: string, event: ZtcEventEnvelope): boolean {
    const fromOutside = event.source === 'local.webhook'
    const about = fromOutside ? '' : (event.payload.automationId ?? event.actorBotId ?? event.subject ?? '')
    const key = [botId, event.type, about, fromOutside ? '' : failureCause(event)].join('\u001f')
    const last = this.told.get(key)
    const now = event.occurredAt
    if (last !== undefined && now - last < (fromOutside ? UNCLAIMED_QUIET_MS : (QUIET_MS[event.type] ?? 0))) {
      return true
    }
    this.told.set(key, now)
    return false
  }

  private gather(matter: Matter): void {
    const key = `${matter.botId}|${matter.role}`
    const open = this.gathering.get(key)
    if (open) {
      open.matter.events.push(...matter.events)
      open.matter.tries = Math.max(open.matter.tries, matter.tries)
      open.matter.fromOutside ||= matter.fromOutside
      return
    }
    const timer = setTimeout(() => {
      this.gathering.delete(key)
      void this.tell(matter)
    }, this.deps.gatherMs ?? DUTY_GATHER_MS)
    timer.unref?.()
    this.gathering.set(key, { matter, timer })
  }

  private async tell(matter: Matter): Promise<void> {
    const org = this.deps.org()
    const bot = org.bots.find(({ id }) => id === matter.botId)
    if (this.disposed || !bot) {
      return
    }
    if (bot.paused) {
      this.passUp(matter)
      return
    }
    if (await this.deps.isStopped().catch(() => true)) {
      await this.record(matter, 'skipped', { summary: 'emergency_stop' })
      return
    }
    try {
      const sent = await this.deps.send({
        bot,
        text: dutyMessage({
          role: matter.role,
          events: matter.events,
          locale: this.deps.locale(),
          cli: this.deps.cli,
          now: Date.now(),
          internal: !mayContactOwner(bot, org.bots, org.departments)
        }),
        // The chat host takes only ids of this form.
        messageId: `${String(Date.now()).padStart(13, '0')}-${randomUUID().replaceAll('-', '')}`,
        fromOutside: matter.fromOutside
      })
      if (!sent.delivered) {
        throw new Error(`The chat of ${bot.name} did not take the message.`)
      }
      this.underWay.set(sent.openedBy, matter)
      await this.record(matter, 'ok', {
        summary: `Sent to ${bot.name} chat (${sent.sessionId})`,
        // "Stop all" finds by it what the call began.
        metadata: { botId: bot.id, sessionId: sent.sessionId, messageId: sent.openedBy.replace(/^orca:/, '') }
      })
    } catch (error) {
      await this.record(matter, 'failed', {
        summary: `Could not reach ${bot.name}`,
        error: error instanceof Error ? error.message : String(error)
      })
      this.holdBack(matter)
    }
  }

  private async record(
    matter: Matter,
    status: 'ok' | 'failed' | 'skipped',
    words: Pick<ZtcEventDispatchRecord, 'summary' | 'error' | 'metadata'>
  ): Promise<void> {
    // The history is read newest first; two rows of one moment would have no order.
    const now = Math.max(Date.now(), this.lastRecordedAt + 1)
    this.lastRecordedAt = now
    for (const event of matter.events) {
      await this.deps
        .record({
          dispatchId: `dsp-${randomUUID()}`,
          eventId: event.eventId,
          correlationId: event.correlationId,
          ruleId: DUTY_RULE_ID,
          ruleName: dutyRuleName(this.deps.locale()),
          routeId: matter.role,
          routeName: matter.role,
          actionKind: 'wake_bot',
          status,
          ...words,
          startedAt: now,
          finishedAt: now
        })
        .catch((error: unknown) => console.warn('[pelago-duty] could not record who was told', error))
    }
  }
}
