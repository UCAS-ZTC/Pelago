// Words a message a bot could not take, and offers the way to a model when that is what is missing.
import { toast } from 'sonner'
import { agentSessionWriteNoticeText } from '@/components/native-chat/messages/notices/agent-session-write-notice-text'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { openPelagoModelConnectDialog } from '@/components/settings/navigation/open-model-connect-dialog'
import { checkWelcomeModelFabricReady } from '@/components/ztc-dashboard/pelago-welcome-starter-options'
import { translate } from '@/i18n/i18n'
import { botHostTarget } from '@/lib/bot-hosts'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import {
  readAgentSessionFailureFact,
  type AgentSessionFailureFact
} from '../../../../shared/agent-session/failures/agent-session-failure'
import { structuredAgentSessionRejectionParts } from '../../../../shared/agent-session/failures/structured-agent-session-rejection-words'
import type { Bot } from '../../../../shared/bot-types'
import { botAgentLabel, botErrorMessage } from './bot-presentation'

type SendingBot = Pick<Bot, 'agent'> & Partial<Pick<Bot, 'hostId'>>

function rejectionOf(error: unknown): AgentSessionFailureFact | undefined {
  const data = error instanceof RuntimeRpcCallError ? error.response.error.data : undefined
  return typeof data === 'object' && data !== null && 'rejection' in data
    ? readAgentSessionFailureFact(data.rejection)
    : undefined
}

export function connectModelFirstText(): string {
  return translate(
    'pelago.connectModel.toast',
    'No AI model is connected yet, so employees cannot answer. Connect one, then send your message again.'
  )
}

function toastConnectModelFirst(target?: ZtcSharedRuntimeTarget): void {
  toast.warning(connectModelFirstText(), {
    id: 'connect-model-first',
    duration: 15_000,
    action: {
      label: translate('pelago.connectModel.action', 'Connect a model'),
      onClick: () => openPelagoModelConnectDialog(target)
    }
  })
}

function lacksModel(rejection: AgentSessionFailureFact | undefined, bot: SendingBot): boolean {
  return rejection?.kind === 'modelNotSelected' && bot.agent === 'pelago-direct'
}

/** True when this bot has no model to answer with; the reader has then been told what to do.
 *  Claude, Codex and the others bring their own sign-in, so only Pelago Direct is asked. */
export async function stopSendWithoutModel(
  bot: SendingBot,
  target: ZtcSharedRuntimeTarget
): Promise<boolean> {
  // A host that cannot say (null) leaves the decision to the send itself.
  if (bot.agent !== 'pelago-direct' || (await checkWelcomeModelFabricReady(target)) !== false) {
    return false
  }
  toastConnectModelFirst(target)
  return true
}

/** Why the message was not taken, for a place that shows the reason itself instead of in a toast. */
export function botSendFailureText(error: unknown, bot: SendingBot): string {
  const rejection = rejectionOf(error)
  if (lacksModel(rejection, bot)) {
    return connectModelFirstText()
  }
  if (rejection) {
    const parts = structuredAgentSessionRejectionParts(null, 'send', rejection, {
      agentName: botAgentLabel(bot.agent)
    })
    return agentSessionWriteNoticeText(parts)
  }
  const fromHost = error instanceof RuntimeRpcCallError || !(error instanceof Error)
  return fromHost ? botErrorMessage(error) : error.message
}

export function toastBotSendFailure(error: unknown, bot: SendingBot): void {
  if (lacksModel(rejectionOf(error), bot)) {
    toastConnectModelFirst(bot.hostId ? botHostTarget(bot.hostId) : undefined)
    return
  }
  toast.error(botSendFailureText(error, bot))
}
