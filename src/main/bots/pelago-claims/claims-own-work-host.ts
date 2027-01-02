// The chats, records and folders that `claims-own-work.ts` works with, as the running app has them.
import { createHash } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  currentRecordedTurnOfSession,
  hasTurnReadExternalContent,
  markNextTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import { botHomeFolder } from '../bot-home'
import { listBotRecentFiles } from '../bot-recent-files'
import { botTurnFor } from '../bot-turn-for'
import { chatGoesOn, readChatTurn } from '../pelago-org/pelago-delegation-chat-turn'
import { sessionWaitsForOwnWork } from '../pelago-org/pelago-session-open-work'
import { isDeliveredTurnAccepted } from '../pelago-org/pelago-delegation-wake-guard'
import { fileChangesInChat, noteFilesLookedInto } from '../pelago-org/pelago-files-made-together'
import { resolveHostDigestLocale } from '../pelago-org/pelago-operating-digest-labels'
import { checkOwnWork, type OwnWorkPorts } from './claims-own-work'

const TASKS_READ = 60
const FILES_READ = 40

const hex16 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

export function ownWorkPorts(runtime: OrcaRuntimeService): OwnWorkPorts {
  const tasksOf = (bot: Bot) => runtime.pelagoOrg.listDelegations({ botId: bot.id, limit: TASKS_READ })
  return {
    readChat: async (sessionId, turns) => {
      const reads = await getStructuredAgentSessionHost()?.journalReads(sessionId)
      return reads ? (await reads.operationWindow({ latestTurns: turns, withoutToolOutput: true })).snapshot : null
    },
    homeOf: botHomeFolder,
    changesIn: (bot, sessionId) => fileChangesInChat(runtime.pelagoOrg, bot.id, sessionId),
    recentFiles: async (bot) =>
      (await listBotRecentFiles(runtime, bot, { limit: FILES_READ, includeFullPath: true })).files.flatMap(
        ({ fullPath, updatedAt }) => (fullPath ? [{ path: fullPath, updatedAt }] : [])
      ),
    isLookedAfter: async (bot, sessionId) =>
      isBotGroupMemberSession(sessionId) ||
      (runtime.lookAround?.botOfLook?.(sessionId) ?? null) !== null ||
      (runtime.lookAround?.botOfTidyUp?.(sessionId) ?? null) !== null ||
      Boolean(runtime.pelagoPipelines?.getBoundBotIdForSession?.(sessionId)) ||
      (await tasksOf(bot)).some(
        ({ assigneeBotId, assigneeSessionId, status }) =>
          assigneeBotId === bot.id && assigneeSessionId === sessionId && status !== 'accepted' && status !== 'canceled'
      ) ||
      (await botTurnFor(runtime, sessionId, 'host')) !== 'owner',
    hasHandedOut: async (bot, sessionId, since) =>
      (await tasksOf(bot)).some(
        ({ issuerBotId, issuerSessionId, createdAt }) => issuerBotId === bot.id && issuerSessionId === sessionId && createdAt >= since
      ),
    goesOn: async (sessionId, turnId) =>
      sessionWaitsForOwnWork(runtime, sessionId) || (await chatGoesOn({ readChatTurn }, sessionId, turnId)),
    locale: () => resolveHostDigestLocale(runtime),
    send: async (bot, sessionId, turnId, prompt) => {
      // Words out of files and of the owner; what the turn had read from outside keeps its limits.
      const isOutside = hasTurnReadExternalContent(sessionId, turnId)
      const priorTurnId = isOutside ? currentRecordedTurnOfSession(sessionId) : null
      const sent = await runtimeBotChats(runtime).sendToSession(bot.id, sessionId, prompt, {
        memorySource: isOutside ? markOutsideWords(DELEGATION_UPDATE_SOURCE) : DELEGATION_UPDATE_SOURCE,
        messageId: `${String(Date.now()).padStart(13, '0')}-${hex16(sessionId)}${hex16(`own-work:${turnId}`)}`
      })
      if (!isDeliveredTurnAccepted(sent.outcome)) {
        console.warn(`[pelago-claims] the chat ${sessionId} did not take the word about its files`)
        return
      }
      noteFilesLookedInto(sessionId)
      if (isOutside) {
        markNextTurnReadExternalContent(sent.sessionId, { priorTurnId })
      }
    }
  }
}

/** At the end of a turn in any chat of an employee. A check that cannot be made says nothing against the work. */
export async function lookAtOwnWork(
  runtimeOf: () => OrcaRuntimeService,
  ended: { botId: string; sessionId: string; turnId: string; lastWords: string }
): Promise<void> {
  try {
    const runtime = runtimeOf()
    const bot = runtime.bots.list().find(({ id }) => id === ended.botId)
    if (bot) {
      await checkOwnWork(ownWorkPorts(runtime), { ...ended, bot })
    }
  } catch (error) {
    console.warn('[pelago-claims] could not look at what an employee made for its owner', error)
  }
}
