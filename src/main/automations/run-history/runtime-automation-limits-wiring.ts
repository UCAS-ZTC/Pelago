// Runtime wiring for automation limits: chat/terminal liveness inspection, per-run cost/duration
// watchdog cancellation, owner notifications, and clearing needs_owner guards on owner chat reply.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { runtimeBotOwnerNotice } from '../../bots/bot-could-not-finish'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { Store } from '../../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { AutomationService } from '../automation-service'
import type { AutomationRunLivenessPorts } from './automation-run-limits-guard'
import type { AutomationRunWatchdogDeps } from './automation-run-watchdog'

export function createRuntimeAutomationLimitsWiring(input: {
  runtime: OrcaRuntimeService
  store: Store
  getService: () => AutomationService | null
  resolveRunTerminal: (run: AutomationRun) => string | null
}): {
  limitsGuard: AutomationRunLivenessPorts
  watchdog: AutomationRunWatchdogDeps
} {
  const { runtime, getService, resolveRunTerminal } = input
  const notice = runtimeBotOwnerNotice(runtime)

  const limitsGuard: AutomationRunLivenessPorts = {
    inspectChatSession: (sessionId) => {
      const host = getStructuredAgentSessionHost()
      if (!host) {
        return null
      }
      const record = host.deps.store.getConversation(sessionId)
      if (!record) {
        return { exists: false, running: false }
      }
      return { exists: true, running: host.agentRunning(sessionId) }
    },
    isTerminalRunLive: (run) => Boolean(resolveRunTerminal(run)),
    findBot: (botId) => runtime.bots.list().find((entry) => entry.id === botId) ?? null,
    pelagoOrg: runtime.pelagoOrg,
    notifyOwner: ({ automation, title, body, sessionId }) => {
      const bot = automation.bot
        ? runtime.bots.list().find((entry) => entry.id === automation.bot?.botId)
        : undefined
      notice.notify({
        id: `automation-guard:${automation.id}:${Date.now()}`,
        title,
        body,
        ...(bot ? { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) } : {}),
        ...(sessionId ? { paneKey: chatPaneKey(sessionId) } : {})
      })
      runtime.notifyAutomationsChanged({ reason: 'run' })
    }
  }

  const watchdog: AutomationRunWatchdogDeps = {
    cancelSession: async (sessionId) => {
      const host = getStructuredAgentSessionHost()
      if (!host) {
        return
      }
      const record = host.deps.store.getRecord(sessionId)
      if (!record) {
        return
      }
      const envelope = {
        sessionId,
        clientOperationId: `automation-watchdog-cancel:${sessionId}:${Date.now()}`,
        expectedRuntimeFence: record.lease.runtimeFence,
        payloadFingerprint: computeAgentSessionPayloadFingerprint({
          method: 'agentSession.cancel',
          sessionId,
          fields: {}
        })
      }
      await host
        .cancel({ callerKey: 'pelago-automation-watchdog', clientKind: 'runtime' }, { envelope })
        .catch(() => {})
    },
    markDispatchResult: async (result) => {
      const service = getService()
      if (service) {
        await service.markDispatchResult(result)
      }
    },
    pelagoOrg: runtime.pelagoOrg,
    notifyOwner: ({ bot, automation, failure, sessionId }) => {
      const title = bot ? `${bot.name} · ${automation.name}` : automation.name
      notice.notify({
        id: `automation-limit:${automation.id}:${failure.errorCode}`,
        title,
        body: failure.error,
        ...(bot ? { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId) } : {}),
        ...(sessionId ? { paneKey: chatPaneKey(sessionId) } : {})
      })
    }
  }

  return { limitsGuard, watchdog }
}

/**
 * Clears today's active `needs_owner` guard(s) when the owner replies directly in the chat
 * where the scheduled task ran (or in that employee's Home Chat when the task ran there).
 */
export async function resolveAutomationNeedsOwnerOnOwnerReply(
  runtime: Pick<OrcaRuntimeService, 'pelagoOrg' | 'bots'>,
  sessionId: string
): Promise<number> {
  if (!sessionId || !runtime.pelagoOrg?.automationGuards) {
    return 0
  }
  let resolved = await runtime.pelagoOrg.automationGuards
    .resolve({ sessionId, resolvedBy: 'owner_reply' })
    .catch(() => 0)
  // If the owner replied in an employee's Home Chat, also clear any needs_owner guards tied to that Home Chat.
  const bot = runtime.bots?.list?.().find((entry) => entry.chatSessionId === sessionId)
  if (bot) {
    const active = await runtime.pelagoOrg.automationGuards.listActiveNeedsOwner().catch(() => [])
    for (const item of active) {
      if (item.botId === bot.id && (!item.sessionId || item.sessionId === sessionId)) {
        resolved += await runtime.pelagoOrg.automationGuards
          .resolve({
            automationId: item.automationId,
            dayKey: item.dayKey,
            resolvedBy: 'owner_reply'
          })
          .catch(() => 0)
      }
    }
  }
  return resolved
}

export function activeNeedsOwnerAutomationIds(
  automations: readonly Automation[],
  guards: readonly { automationId: string }[]
): Set<string> {
  const valid = new Set(automations.map((a) => a.id))
  return new Set(guards.filter((g) => valid.has(g.automationId)).map((g) => g.automationId))
}
