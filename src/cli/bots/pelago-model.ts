// CLI handlers for `orca bot model catalog | run | switch`.
import { modelSyncWarningText, type BotModelSyncWarning } from '../../shared/bots/bot-model-sync'
import { readUtf8FlagFile } from '../arguments/read-flag-file'
import { isSafeModelFabricProviderId } from '../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoModelCatalogEntry } from '../../shared/ztc-bots/pelago-model-registry-schema'
import {
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_ROUTABLE_TIERS
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import {
  buildFrontierTierHealthAdvisory,
  summarizePelagoTierHealth,
  type PelagoTierHealthAdvisory,
  type PelagoTierHealthSummary
} from '../../shared/ztc-bots/pelago-model-tier-health'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, OWNER_ANSWER_TIMEOUT_MS } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'
import { PELAGO_MODEL_SUBRUN_CLI_HANDLERS } from './pelago-model-subrun-cli'

type CatalogResponse = {
  entries: PelagoModelCatalogEntry[]
  tierHealthSummary?: PelagoTierHealthSummary
  tierHealthAdvisory?: PelagoTierHealthAdvisory | null
  botName?: string
  tierCeiling?: string
  actsForOwner?: boolean
}

type RunResponse = {
  runId?: string
  sessionId: string
  agent: string
  providerId?: string
  model?: string
  effort?: string
  tier: string
  specialty?: string
  depth: number
  status: 'started' | 'completed' | 'failed' | 'timeout'
  summary?: string
  modifiedFiles?: string[]
  durationMs: number
  escalatedFrom?: string
  fallbackUsed: boolean
  cappedByExternal: boolean
  permissionSteppedDown: boolean
  warning?: string
}

type SwitchResponse = {
  ok: true
  scope: string
  applied?: string
  modelSyncWarning?: BotModelSyncWarning
  pendingApproval?: boolean
  sessionId?: string
  proposal?: { proposalId: string }
  decision: {
    agent: string
    providerId?: string
    model?: string
    tier: string
    reason: string
  }
}

function readProviderFlag(flags: Map<string, string | boolean>): string | undefined {
  if (!flags.has('provider')) {
    return undefined
  }
  const value = getOptionalStringFlag(flags, 'provider')?.trim() ?? ''
  if (!value || !isSafeModelFabricProviderId(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid --provider "${value}". Expected a Model Routing Center provider ID or "pelago-group".`
    )
  }
  return value
}

function validateEnumFlag(
  raw: string | undefined,
  allowed: readonly string[],
  flag: string
): string | undefined {
  const value = raw?.trim()
  if (!value) {
    return undefined
  }
  if (!allowed.includes(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid ${flag} "${value}". Allowed: ${allowed.join(', ')}`
    )
  }
  return value
}

async function readPromptInput(flags: Map<string, string | boolean>): Promise<string> {
  const inline = getOptionalStringFlag(flags, 'prompt')
  const filePath = getOptionalStringFlag(flags, 'prompt-file')
  if (inline && filePath) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Pass either --prompt or --prompt-file, not both.'
    )
  }
  if (filePath) {
    const content = (await readUtf8FlagFile(filePath, '--prompt-file')).trim()
    if (!content) {
      throw new RuntimeClientError('invalid_argument', `Prompt file is empty: ${filePath}`)
    }
    return content
  }
  const text = inline?.trim()
  if (!text) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Required: --prompt <text> or --prompt-file <path>'
    )
  }
  return text
}

function formatTierPoolPart(
  label: string,
  pool: { healthyCount: number; totalCount: number; fallbackTarget: string | null }
): string {
  const fb = pool.healthyCount === 0 && pool.fallbackTarget ? `->${pool.fallbackTarget}` : ''
  return `${label}=${pool.healthyCount}/${pool.totalCount}${fb}`
}

export function formatCatalogRows(res: CatalogResponse): string {
  const header = res.botName
    ? `Available models for ${res.botName} (ceiling=${res.tierCeiling ?? 'frontier'}, ownerTurn=${String(res.actsForOwner ?? false)}):`
    : 'Pelago model catalog:'
  const summary = res.tierHealthSummary ?? summarizePelagoTierHealth(res.entries)
  const poolLine = `  Tier pool health: ${formatTierPoolPart('economy', summary.economy)}, ${formatTierPoolPart('balanced', summary.balanced)}, ${formatTierPoolPart('frontier', summary.frontier)}`
  const ceiling =
    res.tierCeiling === 'economy' || res.tierCeiling === 'balanced' || res.tierCeiling === 'frontier'
      ? res.tierCeiling
      : undefined
  const advisory =
    res.tierHealthAdvisory !== undefined
      ? res.tierHealthAdvisory
      : buildFrontierTierHealthAdvisory(summary, ceiling)
  const advisoryLine = advisory ? `  Advisory: ${advisory.message}` : null
  if (res.entries.length === 0) {
    return [header, poolLine, ...(advisoryLine ? [advisoryLine] : []), '  (no models available under current policy)'].join('\n')
  }
  const lines = res.entries.map((entry) => {
    const tags = entry.specialties.length > 0 ? ` [${entry.specialties.join(',')}]` : ''
    const note = entry.note ? ` — ${entry.note}` : ''
    const billing =
      entry.billingKind === 'subscription'
        ? `sub:${entry.quotaWeight ?? 1}x`
        : entry.billingKind === 'local'
          ? 'local:free'
          : 'api'
    return `  ${entry.tier.padEnd(8)} ${entry.key} (${entry.health}, ${billing}${entry.botToolsOff ? ', no-mcp' : ''})${tags}${note}`
  })
  return [header, poolLine, ...(advisoryLine ? [advisoryLine] : []), ...lines].join('\n')
}

export const PELAGO_MODEL_HANDLERS: Record<string, CommandHandler> = {
  ...PELAGO_MODEL_SUBRUN_CLI_HANDLERS,
  'bot model catalog': async ({ flags, client, json }) => {
    const botId = getOptionalStringFlag(flags, 'bot')?.trim()
    const includeExcluded = getBooleanFlag(flags, 'all')
    const res = await callBots<CatalogResponse>(client, 'pelago.models.catalog', {
      ...(botId ? { botId } : {}),
      ...(includeExcluded ? { includeExcluded: true } : {}),
      ...pelagoCliBotCaller()
    })
    printResult(res, json, formatCatalogRows)
  },

  'bot model run': async ({ flags, client, json }) => {
    const prompt = await readPromptInput(flags)
    const botId = getOptionalStringFlag(flags, 'bot')?.trim()
    const tier = validateEnumFlag(
      getOptionalStringFlag(flags, 'tier'),
      PELAGO_ROUTABLE_TIERS,
      '--tier'
    )
    const specialty = validateEnumFlag(
      getOptionalStringFlag(flags, 'specialty'),
      PELAGO_MODEL_SPECIALTIES,
      '--specialty'
    )
    const agent = getOptionalStringFlag(flags, 'agent')?.trim()
    const providerId = readProviderFlag(flags)
    const model = getOptionalStringFlag(flags, 'model')?.trim()
    const effort = getOptionalStringFlag(flags, 'effort')?.trim()
    const cwd = getOptionalStringFlag(flags, 'cwd')?.trim()
    const reason = getOptionalStringFlag(flags, 'reason')?.trim()
    const context = validateEnumFlag(
      getOptionalStringFlag(flags, 'context'),
      ['none', 'summary'],
      '--context'
    )
    const isAsync = getBooleanFlag(flags, 'async')
    const noTools = getBooleanFlag(flags, 'no-tools')
    const escalate = getBooleanFlag(flags, 'escalate')
    const res = await callBots<RunResponse>(
      client,
      'pelago.models.botRun',
      {
        prompt,
        ...(botId ? { botId } : {}),
        ...(tier ? { tier } : {}),
        ...(specialty ? { specialty } : {}),
        ...(agent ? { agent } : {}),
        ...(providerId ? { providerId } : {}),
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(cwd ? { cwd } : {}),
        ...(context ? { context } : {}),
        ...(isAsync ? { async: true } : {}),
        ...(noTools ? { requiresTools: false } : {}),
        ...(escalate ? { escalateOnFailure: true } : {}),
        ...(reason ? { reason } : {}),
        ...pelagoCliBotCaller()
      },
      { timeoutMs: OWNER_ANSWER_TIMEOUT_MS }
    )
    printResult(res, json, (out) => {
      const scope = out.providerId ? `${out.agent}@${out.providerId}` : out.agent
      const target = `${scope}${out.model ? `::${out.model}` : ''} [${out.tier}]`
      if (out.status === 'started') {
        const id = out.runId ?? out.sessionId
        return `Started async model subtask ${id} on ${target}. It will notify you automatically when done — no need to poll. (Inspect: \`pelago bot model runs --id ${id}\`; cancel: \`pelago bot model stop --id ${id}\`.)`
      }
      const escalated = out.escalatedFrom ? ` escalated:${out.escalatedFrom}->${out.tier}` : ''
      const prefix = `[${target} ${out.status}${escalated} session=${out.sessionId}]`
      const warn = out.warning ? `\nWarning: ${out.warning}` : ''
      const body = out.summary ? `\n${out.summary}` : ''
      return `${prefix}${warn}${body}`
    })
  },

  'bot model switch': async ({ flags, client, json }) => {
    const reason = getOptionalStringFlag(flags, 'reason')?.trim()
    if (!reason) {
      throw new RuntimeClientError('invalid_argument', 'Required: --reason <why>')
    }
    const botId = getOptionalStringFlag(flags, 'bot')?.trim()
    const tier = validateEnumFlag(
      getOptionalStringFlag(flags, 'tier'),
      PELAGO_ROUTABLE_TIERS,
      '--tier'
    )
    const specialty = validateEnumFlag(
      getOptionalStringFlag(flags, 'specialty'),
      PELAGO_MODEL_SPECIALTIES,
      '--specialty'
    )
    const scope = validateEnumFlag(
      getOptionalStringFlag(flags, 'scope'),
      ['next-turn', 'session', 'default'],
      '--scope'
    )
    const agent = getOptionalStringFlag(flags, 'agent')?.trim()
    const providerId = readProviderFlag(flags)
    const model = getOptionalStringFlag(flags, 'model')?.trim()
    const effort = getOptionalStringFlag(flags, 'effort')?.trim()
    const noTools = getBooleanFlag(flags, 'no-tools')
    const res = await callBots<SwitchResponse>(client, 'pelago.models.botSwitch', {
      reason,
      ...(botId ? { botId } : {}),
      ...(tier ? { tier } : {}),
      ...(specialty ? { specialty } : {}),
      ...(scope ? { scope } : {}),
      ...(agent ? { agent } : {}),
      ...(providerId ? { providerId } : {}),
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      ...(noTools ? { requiresTools: false } : {}),
      ...pelagoCliBotCaller()
    })
    printResult(res, json, (out) => {
      const scope = out.decision.providerId
        ? `${out.decision.agent}@${out.decision.providerId}`
        : out.decision.agent
      const target = `${scope}${out.decision.model ? `::${out.decision.model}` : ''} [${out.decision.tier}]`
      if (out.pendingApproval && out.proposal) {
        return `Queued default model change proposal ${out.proposal.proposalId} -> ${target} (awaiting owner approval).`
      }
      if (out.modelSyncWarning) {
        return modelSyncWarningText(out.modelSyncWarning)
      }
      return `Switched model (${out.scope}) -> ${target} [applied=${out.applied ?? 'immediate'}].`
    })
  }
}
