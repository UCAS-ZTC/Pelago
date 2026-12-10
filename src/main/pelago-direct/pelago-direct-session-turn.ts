// Executes and settles one Pelago Direct turn row (`running` -> `completed` | `interrupted`).
import { randomUUID } from 'node:crypto'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { agentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { Bot } from '../../shared/bot-types'
import type { PelagoModelBudget } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { evaluateBotBudgetStatus } from '../bots/pelago-model-routing/pelago-model-budget'
import { getHostModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { AgentSessionDispatchOutcome } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { replayJournalToIrMessages } from './pelago-direct-journal-replay'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import type { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import type { PelagoDirectInteractionMode } from './pelago-direct-tool-definitions'
import { normalizeDirectPermissionMode } from './pelago-direct-tool-policy'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

const BASE_SYSTEM_PROMPT =
  'You are Pelago Direct, a built-in coding assistant running in-process over Model Fabric. ' +
  'All file and shell tools are strictly confined to the current workspace directory. ' +
  'Prefer read_file, list_files, grep, edit_file, write_file, and extract_grounded (for source-verified facts with character offsets) over shell commands when possible. ' +
  'Never invent file contents or command outputs; inspect files before editing and give concise, accurate answers.'

export function buildDirectProviderHandleLink(
  sessionId: string,
  fence: number,
  record: AgentSessionRecord | null | undefined
): { newConversation: boolean; link: AgentSessionProviderHandleLink } {
  const priorHead = record?.providerHandleChain.at(-1)
  const resumed = Boolean(
    priorHead &&
    priorHead.handle.agent === 'pelago-direct' &&
    priorHead.handle.transport === 'pelago-direct'
  )
  return {
    newConversation: !resumed,
    link: {
      // Handle link IDs must match `^[A-Za-z0-9_-]{1,128}$` (no colons).
      linkId: `pd_${randomUUID()}`,
      handle: {
        agent: 'pelago-direct',
        transport: 'pelago-direct',
        nativeId: resumed && priorHead ? priorHead.handle.nativeId : sessionId
      },
      origin: resumed ? 'resumed' : 'created',
      mintedAtFence: fence,
      observedAt: Date.now()
    }
  }
}

export function rejectDirectDispatch(
  kind: 'providerExited' | 'attachmentUnreadable' | 'writeFailed'
): AgentSessionDispatchOutcome {
  return {
    state: 'rejected',
    ...agentSessionFailureWords(agentSessionFailureFact(kind), {
      agentName: 'Pelago Direct',
      surface: 'rejection'
    })
  }
}

export function extractDirectUserText(body: AgentJournalMessageItem): string {
  return body.blocks
    .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

export type RunPelagoDirectSessionTurnParams = {
  sessionId: string
  fence: number
  spawnToken: string
  launchDirectory: string
  sink: StructuredAgentSessionEventSink
  reads: () => Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>
  prompts: PelagoDirectPromptRegistry
  alwaysAllowed: Set<string>
  readOnlyMode: ReadOnlySessionMode | null
  standingInstructions: string | null
  permissionChoice: AgentChatPermissionChoice
  turnId: string
  turnIdentity: ReturnType<typeof buildDirectJournalIdentity>
  turnScope: { kind: 'turn'; turnItemId: string }
  userItemId: string
  startedAt: number
  requestedAt: number
  text: string
  selection: { providerId: string; modelId: string }
  explicit: boolean
  interactionMode: PelagoDirectInteractionMode
  skipIds: ReadonlySet<string>
  bot: Bot | null
  worktreeId?: string | null
  resolveBotBudget?: (bot: Bot) => Promise<PelagoModelBudget | undefined>
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  isEnded: () => boolean
  controller: AbortController
  onDone: () => void
}

function buildBudgetCheck(
  bot: Bot,
  budget: PelagoModelBudget | undefined,
  emitSoftWarn: (text: string) => void
): (() => string | null) | undefined {
  if (!budget) {
    return undefined
  }
  const hasAny =
    budget.dailyHardUsd !== undefined ||
    budget.weeklyHardUsd !== undefined ||
    budget.dailyHardQuotaUnits !== undefined ||
    budget.dailySoftUsd !== undefined ||
    budget.weeklySoftUsd !== undefined ||
    budget.dailySoftQuotaUnits !== undefined
  if (!hasAny) {
    return undefined
  }
  let warned = false
  return () => {
    try {
      const totals = getHostModelLedgerStore().readBotSpendTotals(bot.id)
      const status = evaluateBotBudgetStatus(bot.id, budget, totals, bot.name)
      const reasonText = status.reasons.join('; ')
      if (status.hardLocked) {
        return reasonText || 'Budget hard cap reached; pausing further model calls.'
      }
      if (status.level === 'soft_warn' && !warned) {
        warned = true
        emitSoftWarn(reasonText || 'Approaching configured spend budget limit.')
      }
      return null
    } catch {
      const hasHard =
        budget.dailyHardUsd !== undefined ||
        budget.weeklyHardUsd !== undefined ||
        budget.dailyHardQuotaUnits !== undefined
      return hasHard ? 'Budget ledger unavailable; failing closed on configured hard cap.' : null
    }
  }
}

/** Replays journal history, enforces merged org/dept/bot budgets, runs the tool loop, and settles `turn`. */
export async function executePelagoDirectSessionTurn(
  args: RunPelagoDirectSessionTurnParams
): Promise<void> {
  let outcome: 'completed' | 'interrupted' | 'failed' = 'failed'
  let errorMessage: string | undefined
  let vaultSecrets: readonly string[] = []
  try {
    const [history, loadedSecrets, effectiveBudget] = await Promise.all([
      replayJournalToIrMessages(args.reads(), {
        signal: args.controller.signal,
        skipItemIds: args.skipIds
      }),
      collectActiveModelFabricVaultSecrets(),
      args.bot
        ? (args.resolveBotBudget?.(args.bot) ?? Promise.resolve(args.bot.modelPolicy?.budget))
        : Promise.resolve(undefined)
    ])
    vaultSecrets = loadedSecrets
    const systemPrompts = args.standingInstructions?.trim()
      ? [BASE_SYSTEM_PROMPT, args.standingInstructions.trim()]
      : [BASE_SYSTEM_PROMPT]
    const checkBudgetHardLocked = args.bot
      ? buildBudgetCheck(args.bot, effectiveBudget, (warnText) => {
          if (args.isEnded()) {
            return
          }
          args.sink.appendItem(
            buildDirectJournalIdentity('pelago-direct', args.sessionId, `pd-warn:${randomUUID()}`),
            { kind: 'status', tone: 'notice', text: warnText },
            { turnScope: args.turnScope }
          )
          args.sink.publish()
        })
      : undefined
    const res = await runPelagoDirectTurnLoop({
      sessionId: args.sessionId,
      agent: 'pelago-direct',
      ...(args.bot ? { botId: args.bot.id } : {}),
      worktreeId: args.worktreeId ?? null,
      fence: args.fence,
      spawnToken: args.spawnToken,
      launchDirectory: args.launchDirectory,
      turnScope: args.turnScope,
      selection: args.selection,
      explicitSelection: args.explicit,
      systemPrompts,
      history,
      userParts: [{ kind: 'text', text: args.text }],
      permissionMode: normalizeDirectPermissionMode(args.permissionChoice),
      interactionMode: args.interactionMode,
      readOnlyMode: args.readOnlyMode,
      alwaysAllowed: args.alwaysAllowed,
      prompts: args.prompts,
      sink: args.sink,
      modelFabricService: getHostModelFabricService(),
      signal: args.controller.signal,
      vaultSecrets,
      ...(checkBudgetHardLocked ? { checkBudgetHardLocked } : {}),
      ...(args.saveVerifiedArtifact ? { saveVerifiedArtifact: args.saveVerifiedArtifact } : {})
    })
    outcome = res.outcome
    errorMessage = res.errorMessage
  } catch (error) {
    outcome = args.controller.signal.aborted ? 'interrupted' : 'failed'
    const raw = error instanceof Error ? error.message : 'Pelago Direct turn failed.'
    errorMessage = scrubDirectToolText(raw, vaultSecrets)
  } finally {
    args.prompts.cancelAll()
    if (!args.isEnded()) {
      if (outcome === 'failed' && errorMessage) {
        args.sink.appendItem(
          buildDirectJournalIdentity('pelago-direct', args.sessionId, `pd-err:${randomUUID()}`),
          { kind: 'status', tone: 'error', text: errorMessage },
          { turnScope: args.turnScope }
        )
      }
      const completedAt = Date.now()
      args.sink.appendItem(
        args.turnIdentity,
        {
          kind: 'turn',
          turnId: args.turnId,
          state: outcome === 'interrupted' ? 'interrupted' : 'completed',
          outcome:
            outcome === 'completed'
              ? 'success'
              : outcome === 'interrupted'
                ? 'cancellation'
                : 'failure',
          userItemId: args.userItemId,
          startedAt: args.startedAt,
          requestedAt: args.requestedAt,
          completedAt,
          durationMs: Math.max(0, completedAt - args.startedAt)
        },
        { turnScope: args.turnScope }
      )
      args.sink.publish()
    }
    args.onDone()
  }
}
