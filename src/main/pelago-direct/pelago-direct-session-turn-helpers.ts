// Helper utilities for Pelago Direct session turn identity, rejection words, and budget locking.
import { randomUUID } from 'node:crypto'
import { agentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { Bot } from '../../shared/bot-types'
import type { PelagoModelBudget } from '../../shared/ztc-bots/pelago-model-registry-schema'
import { evaluateBotBudgetStatus } from '../bots/pelago-model-routing/pelago-model-budget'
import { getHostModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import type { AgentSessionDispatchOutcome } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { resolvePelagoDirectSelection } from './pelago-direct-model-catalog'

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

export function buildDirectBudgetCheck(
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

/** CLI-free short text generation (e.g., automatic chat naming) over Model Fabric `completeIrText`. */
export async function generateDirectShortText(input: {
  prompt: string
  shouldExecute?: () => boolean
}): Promise<string | null> {
  if (input.shouldExecute && !input.shouldExecute()) {
    return null
  }
  const resolved = await resolvePelagoDirectSelection({})
  if (!resolved) {
    return null
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort('generate-text-timeout'), 15_000)
  timer.unref()
  try {
    const res = await getHostModelFabricService().completeIrText(
      {
        sessionId: `pd-name:${randomUUID()}`,
        agent: 'pelago-direct',
        selection: resolved.selection,
        routingSource: 'pelago-direct-naming',
        signal: controller.signal
      },
      {
        model: resolved.selection.modelId,
        system: [],
        messages: [{ role: 'user', parts: [{ kind: 'text', text: input.prompt }] }],
        tools: [],
        maxTokens: 120,
        stream: false
      }
    )
    return res.text.trim() || null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
