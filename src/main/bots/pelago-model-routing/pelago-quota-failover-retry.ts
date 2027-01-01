// What the chat says when an account has no quota left, and the work that goes on with the next model.
import { randomUUID } from 'node:crypto'
import { tuiAgentDisplayName } from '../../../shared/agent-launch/catalog/tui-agent-display-names'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import {
  PELAGO_SYSTEM_NOTE_KEY,
  PELAGO_SYSTEM_NOTE_WORDS,
  readPelagoSystemNote
} from '../../../shared/ztc-bots/pelago-system-note'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import type { BotRunSend } from '../bot-run-turn-watch'
import {
  isStillWanted,
  mayGoAgain,
  sendQuotaCarryOn,
  type QuotaCarryOn
} from './pelago-quota-carry-on'

export {
  extractTurnUsageStats,
  isRateLimitFailureText,
  isRoutableTier
} from './pelago-turn-usage-stats'

/** resent: the owner's message goes again by itself; goesOn: Pelago's own work does; half: part of the owner's
 *  message was carried out, so the owner says whether the rest is done; switched: nothing is sent. */
type ChangeNotice = 'resent' | 'goesOn' | 'half' | 'switched' | 'again'

const NOTICES: Record<ChangeNotice, readonly [key: string, english: string]> = {
  resent: [
    'ztc.finops.failoverRetryingNotice',
    '{{from}} has no quota left right now. This chat uses {{to}} instead, and your message is being sent again.'
  ],
  goesOn: [
    'ztc.finops.failoverGoesOnNotice',
    '{{from}} has no quota left right now. {{to}} carries on with the work; what is done is not done again.'
  ],
  half: [
    'ztc.finops.failoverHalfNotice',
    '{{from}} has no quota left right now. This chat uses {{to}} instead. Part of your last message is done; write "go on" for the rest.'
  ],
  switched: [
    'ztc.finops.failoverSwitchedNotice',
    '{{from}} has no quota left right now. This chat uses {{to}} instead.'
  ],
  again: [
    'ztc.finops.failoverNotice',
    '{{from}} has no quota left right now. This chat uses {{to}} instead. Send your message again to go on.'
  ]
}

/** The name people know the account or the model service by. */
export const quotaAccountName = (agent: BotAgent, providerId?: string): string =>
  providerId ?? tuiAgentDisplayName(agent) ?? agent

async function appendNotice(
  host: StructuredAgentSessionHost | null,
  sessionId: string,
  text: string
): Promise<void> {
  const fence = host?.deps.store.getRecord(sessionId)?.lease.runtimeFence
  const conversation = host ? await host.conversation(sessionId).catch(() => null) : null
  if (!conversation || fence === undefined) {
    return
  }
  await conversation.journal
    .appendItem(
      { provider: 'orca', clientMessageId: `pelago-failover:${randomUUID()}` },
      { kind: 'status', tone: 'notice', text, presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION },
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
    .catch(() => undefined)
}

const translator = () => getRuntimeDesktopSurface().translateNotification ?? englishTranslate

/** Says in the chat, in the owner's language, why no other model went on. */
export async function appendQuotaEndNotice(
  host: StructuredAgentSessionHost | null,
  sessionId: string,
  stored: string
): Promise<void> {
  const note = readPelagoSystemNote(stored)
  await appendNotice(
    host,
    sessionId,
    note
      ? translator()(
          `${PELAGO_SYSTEM_NOTE_KEY}.${note.id}`,
          PELAGO_SYSTEM_NOTE_WORDS[note.id][0],
          note.params
        )
      : stored
  )
}

/** After the change to the next model: sends the work again where that is right, and says what happened. */
export async function carryOnWithNextModel(input: {
  runtime: OrcaRuntimeService
  host: StructuredAgentSessionHost | null
  bot: Bot
  sessionId: string
  from: string
  nextAgent: BotAgent
  nextProviderId?: string
  nextModel?: string
  carry: QuotaCarryOn | null
}): Promise<BotRunSend | null> {
  const { runtime, host, bot, sessionId, from, carry } = input
  const to = input.nextModel ?? quotaAccountName(input.nextAgent, input.nextProviderId)
  const say = (notice: ChangeNotice): Promise<void> => {
    const [key, english] = NOTICES[notice]
    return appendNotice(host, sessionId, translator()(key, english, { from, to }))
  }
  if (!carry || botGroupRoomOfSession(runtime, sessionId)) {
    await say('again')
    return null
  }
  if (!mayGoAgain(carry)) {
    await say('half')
    return null
  }
  if (!(await isStillWanted(runtime, bot, sessionId, carry).catch(() => false))) {
    await say('switched')
    return null
  }
  await say(carry.isPelagosWork ? 'goesOn' : 'resent')
  const sent = await sendQuotaCarryOn(runtime, bot, sessionId, carry, {
    from,
    nextAgent: input.nextAgent
  }).catch((error: unknown) => {
    console.warn('[bots] work of an account without quota was not taken by the next model', error)
    return null
  })
  if (!sent) {
    await say(carry.isPelagosWork ? 'switched' : 'again')
  }
  return sent
}
