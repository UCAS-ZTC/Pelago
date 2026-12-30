// An employee on Codex or Claude whose model is switched off or has no key goes on with the next one that works, and
// the chat says so: the same choice and the same words as on Pelago Direct.
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import type { Bot } from '../../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../../shared/model-fabric/model-fabric-identifiers'
import {
  resolveBotSessionModelFabricEnv,
  resolveEffectiveRecordModelFabric,
  type SessionModelFabricLaunchEnv
} from '../../model-fabric/model-fabric-runtime-service'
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
