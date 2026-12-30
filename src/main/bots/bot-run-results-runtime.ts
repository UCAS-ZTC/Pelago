// Runtime bindings for delivering bot automation run results, refusals, and start failures.
import type { Automation } from '../../shared/automations/automation-definition'
import { orcaCloudNeedsSignIn } from '../../shared/bots/host-orca-sign-in'
import type { BotRunResults } from '../automations/bot-automation-launch'
import { writeStructuredAgentSessionOrcaNote } from '../native-chat/agent-session-wire/structured-agent-session-orca-note'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { chatThatTookIt } from './bot-automation-sessions'
import { requireStructuredHost, runtimeBotChats } from './bot-chat-session'
import {
  alertBotCouldNotStart,
  botRunNotLaunchedAlerts,
  botRunRefusalAlerts,
  runtimeBotOwnerNotice
} from './bot-could-not-finish'
import { runtimeBotRunNotStarted, showBotRunNotStarted } from './bot-run-not-started'
import * as resultNote from './bot-run-result-note'
import { deliverBotRunResult } from './bot-run-results'
import { watchBotTurnEnds } from './bot-run-turn-watch'
import { botTurnFor } from './bot-turn-for'
import { orcaSignInServer } from './orca-sign-in-server'

export function runtimeBotRunRefusals(
  runtime: OrcaRuntimeService
): (automation: Pick<Automation, 'name' | 'bot'>, error: string) => void {
  return botRunRefusalAlerts(runtimeBotOwnerNotice(runtime), () => runtime.bots.list())
}

export function runtimeBotRunsNotLaunched(
  runtime: OrcaRuntimeService
): (automation: Pick<Automation, 'name' | 'bot'>) => void {
  return botRunNotLaunchedAlerts(runtimeBotOwnerNotice(runtime), () => runtime.bots.list())
}

export function runtimeBotRunResults(runtime: OrcaRuntimeService): BotRunResults {
  const chats = runtimeBotChats(runtime)
  return {
    watch: async () => watchBotTurnEnds(await requireStructuredHost(runtime)),
    couldNotStart: (bot, automation, notStarted) => {
      alertBotCouldNotStart(runtimeBotOwnerNotice(runtime), bot, automation)
      if (notStarted) {
        void showBotRunNotStarted(
          runtimeBotRunNotStarted(runtime, chats),
          bot,
          notStarted.destination,
          notStarted.card
        )
      }
    },
    deliver: (result) =>
      deliverBotRunResult(
        {
          sendToChat: async (bot, text, from) =>
            chatThatTookIt(await chats.sendToChat(bot.id, text, from)),
          noteToChat: resultNote.runtimeNoteToChat(runtime, chats),
          postAsBot: (bot, body) => runtime.getConnectorCloud()?.postAsBot(bot.id, body) ?? null,
          cloudSignedOut: () => orcaCloudNeedsSignIn(runtime.getConnectorCloud()?.status()),
          signInServer: () => orcaSignInServer(runtime),
          noteToRun: async (sessionId, noteId, text) =>
            writeStructuredAgentSessionOrcaNote(
              await requireStructuredHost(runtime),
              sessionId,
              noteId,
              { kind: 'status', text }
            ),
          replyInThread: (conversation, replyId, text, turnFor) =>
            runtime
              .getConnectorCloud()
              ?.reply({ replyId, conversation, turnId: Date.now(), text, turnFor }) ?? null,
          // The host delivers the run's own result: no request to verify.
          turnForOf: (sessionId) => botTurnFor(runtime, sessionId, 'host'),
          ...runtimeBotOwnerNotice(runtime)
        },
        result
      )
  }
}
