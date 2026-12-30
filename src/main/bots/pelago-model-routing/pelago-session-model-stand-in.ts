// An employee on Codex or Claude whose model is switched off or has no key goes on with the next one that works, and
// the chat says so: the same choice and the same words as on Pelago Direct.
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import type { Bot } from '../../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../../shared/model-fabric/model-fabric-identifiers'
import {
  getHostModelFabricService,
  resolveBotSessionModelFabricEnv,
  resolveEffectiveRecordModelFabric,
  type SessionModelFabricLaunchEnv
} from '../../model-fabric/model-fabric-runtime-service'
import { onModelFabricProvidersChanged } from '../../model-fabric/model-fabric-change-events'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { writeStructuredAgentSessionOrcaNote } from '../../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { resolvePelagoDirectSelection } from '../../pelago-direct/pelago-direct-model-catalog'
import { announceModelFallback } from '../../pelago-direct/pelago-direct-model-fallback-notice'

const NOTE_ID = 'model-stand-in'

function tellChat(sessionId: string, text: string): void {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return
  }
  void writeStructuredAgentSessionOrcaNote(host, sessionId, `${NOTE_ID}:${Date.now()}`, {
    kind: 'status',
    tone: 'notice',
    presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
    text
  }).catch((error: unknown) =>
    console.warn('[model-stand-in] could not write the notice about the model', error)
  )
}

/** The environment of a chat's program, on the chosen model or on the one that stands in for it. */
export async function resolveSessionEnvWithStandIn(
  bot: Bot | null,
  record: AgentSessionRecord,
  botById: (botId: string) => Bot | undefined,
  spawnToken: string | undefined,
  tell: (sessionId: string, text: string) => void = tellChat
): Promise<SessionModelFabricLaunchEnv | null> {
  const chosen = resolveEffectiveRecordModelFabric(bot, record)?.selection
  const resolved = chosen ? await resolvePelagoDirectSelection({ recordModelFabric: chosen }) : null
  const standIn: ModelFabricSelectionRef | undefined = resolved?.passedOver
    ? resolved.selection
    : undefined
  try {
    const env = await resolveBotSessionModelFabricEnv(bot, record, botById, spawnToken, standIn)
    if (env && resolved) {
      announceModelFallback(
        {
          sessionId: record.sessionId,
          selection: resolved.selection,
          passedOverSelection: resolved.passedOver
        },
        (text) => tell(record.sessionId, text)
      )
    }
    return env
  } catch (error) {
    if (chosen && (standIn || !resolved)) {
      tell(
        record.sessionId,
        `The chosen model ${chosen.providerId}/${chosen.modelId} is switched off or has no key, and no other model can take over.`
      )
    }
    throw error
  }
}

type BotOfRecord = (record: AgentSessionRecord) => Bot | null

type RunningChats = {
  agentRunning: (sessionId: string) => boolean
  releaseIdleSession: (sessionId: string, anyway?: boolean) => Promise<void>
  deps: { store: { getRecord: (sessionId: string) => AgentSessionRecord | null | undefined } }
}

/** Chats at work on a model that is not theirs any more; they change when the turn is over. */
const changeAfterTurn = new Set<string>()
let botOfRecord: BotOfRecord = () => null
let stopWatching: (() => void) | undefined

/** Pelago Direct picks the model at every turn; a program of its own keeps the one it was started with. So when models
 *  or keys change, an idle chat lets its program go, and the next message starts it on the right model. */
export async function moveChatsToTheirModel(
  of: BotOfRecord,
  only?: string,
  host: RunningChats | null = getStructuredAgentSessionHost()
): Promise<void> {
  if (!host) {
    return
  }
  for (const { sessionId, providerId, modelId } of getHostModelFabricService().runningSelections()) {
    if ((only !== undefined && sessionId !== only) || !host.agentRunning(sessionId)) {
      continue
    }
    changeAfterTurn.delete(sessionId)
    const record = host.deps.store.getRecord(sessionId)
    const chosen = record ? resolveEffectiveRecordModelFabric(of(record), record)?.selection : undefined
    const wanted = chosen
      ? (await resolvePelagoDirectSelection({ recordModelFabric: chosen }))?.selection
      : undefined
    // With no model that works the program stays: its next answer says what is wrong.
    if (!wanted || (wanted.providerId === providerId && wanted.modelId === modelId)) {
      continue
    }
    await host.releaseIdleSession(sessionId, true).catch((error: unknown) => {
      console.warn('[model-stand-in] an idle chat kept its model:', error)
    })
    if (host.agentRunning(sessionId)) {
      changeAfterTurn.add(sessionId)
    }
  }
}

/** A turn ended: a chat that was at work when its model changed can change now. */
export function changeModelAfterTurn(sessionId: string): void {
  if (changeAfterTurn.has(sessionId)) {
    // The end of a turn is told before its last pieces are settled.
    setTimeout(() => void moveChatsToTheirModel(botOfRecord, sessionId), 1_000).unref()
  }
}

/** Follows every change of models, keys and groups, whoever makes it. */
export function followModelChanges(of: BotOfRecord): void {
  botOfRecord = of
  stopWatching?.()
  let timer: NodeJS.Timeout | undefined
  const unsubscribe = onModelFabricProvidersChanged(() => {
    clearTimeout(timer)
    timer = setTimeout(() => void moveChatsToTheirModel(of), 300)
    timer.unref()
  })
  stopWatching = () => {
    clearTimeout(timer)
    unsubscribe()
  }
}
