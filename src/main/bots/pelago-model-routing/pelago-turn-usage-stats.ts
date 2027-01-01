// Pure turn usage extraction & HTTP 429/rate-limit text classifiers for Pelago FinOps & Quota Failover.
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem,
  AgentJournalTurnLifecycle
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { PelagoTokenSource } from '../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { isSubagentProducerLinkage } from '../../native-chat/agent-session-wire/journal-ingress/pelago-assistant-message-attribution'

// Require HTTP/status/code context around 429/503/529 so line numbers, ports, or counts do not false-trigger.
const RATE_LIMIT_RE =
  /usage.?limit|rate.?limit|quota.?exceed|too many requests|insufficient.?(?:balance|quota|credit)|credit.?balance|overloaded(?:_error)?|resource.?exhausted|server is busy|temporarily unavailable|throttl|\b(?:http|status|code|error)\s*[:=]?\s*(?:429|503|529)\b|\u9650\u6d41|\u9891\u7387\u9650\u5236|\u8bf7\u6c42\u8fc7\u4e8e\u9891\u7e41|\u8bf7\u6c42\u592a\u9891\u7e41|\u8d85\u51fa\u914d\u989d|\u914d\u989d\u7528\u5c3d|\u914d\u989d\u4e0d\u8db3|\u4f59\u989d\u4e0d\u8db3|\u989d\u5ea6\u4e0d\u8db3|\u989d\u5ea6\u5df2\u7528\u5b8c|\u670d\u52a1\u7e41\u5fd9|\u7cfb\u7edf\u7e41\u5fd9|\u670d\u52a1\u5668\u7e41\u5fd9|\u8d1f\u8f7d\u8fc7\u9ad8|\u5e76\u53d1\u9650\u5236|\u5e76\u53d1\u8d85\u9650/i

export function isRateLimitFailureText(text: string | null | undefined): boolean {
  if (typeof text !== 'string' || text.length === 0) {
    return false
  }
  if (/Pelago budget hard cap reached/i.test(text)) {
    return false
  }
  return RATE_LIMIT_RE.test(text)
}

/** Without these words the service was only busy for a moment. */
const EMPTY_ACCOUNT_RE =
  /limit|quota|balance|credit|too many requests|\b(?:402|429)\b|\u9650\u989d|\u989d\u5ea6|\u914d\u989d|\u4f59\u989d|\u9891/i
const NO_MORE_RE = /\bHTTP (?:402|429)\b/

/** What a model service itself answered when its account has nothing left; only the start of the line is its own. */
export function isEmptyAccountText(text: string | null | undefined): boolean {
  const start = text?.slice(0, 200)
  return (
    start !== undefined &&
    (NO_MORE_RE.test(start) || (isRateLimitFailureText(start) && EMPTY_ACCOUNT_RE.test(start)))
  )
}

export function isRoutableTier(value: unknown): value is PelagoRoutableTier {
  return value === 'economy' || value === 'balanced' || value === 'frontier'
}

function messageBlockChars(body: AgentJournalMessageItem): number {
  let total = 0
  for (const block of body.blocks) {
    if ('text' in block && typeof block.text === 'string') {
      total += block.text.length
    }
  }
  return total
}

function boundedToolItemChars(item: AgentJournalRenderItem): { inChars: number; outChars: number } {
  const rec = item.body as Record<string, unknown>
  if (rec.kind !== 'tool' && rec.kind !== 'command' && rec.kind !== 'tool-call') {
    return { inChars: 0, outChars: 0 }
  }
  let outChars = 0
  let inChars = 0
  if (typeof rec.command === 'string') {
    outChars += Math.min(rec.command.length, 4_000)
  }
  if (typeof rec.input === 'string') {
    outChars += Math.min(rec.input.length, 8_000)
  } else if (rec.input && typeof rec.input === 'object') {
    const byteLen = (rec.input as { byteLength?: unknown }).byteLength
    if (typeof byteLen === 'number' && Number.isFinite(byteLen) && byteLen > 0) {
      outChars += Math.min(Math.floor(byteLen), 16_000)
    }
  }
  if (typeof rec.output === 'string') {
    inChars += Math.min(rec.output.length, 24_000)
  } else if (rec.output && typeof rec.output === 'object') {
    const byteLen = (rec.output as { byteLength?: unknown }).byteLength
    const head = (rec.output as { head?: unknown }).head
    if (typeof byteLen === 'number' && Number.isFinite(byteLen) && byteLen > 0) {
      inChars += Math.min(Math.floor(byteLen), 32_000)
    } else if (typeof head === 'string') {
      inChars += Math.min(head.length, 24_000)
    }
  }
  return { inChars, outChars }
}

export function extractTurnContextUsageTokens(
  turn: AgentJournalTurnLifecycle | null | undefined,
  fallbackInputTokens: number,
  fallbackOutputTokens: number
): {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
  tokenSource: PelagoTokenSource
  tokensEstimated: boolean
  reportedModel?: string
} {
  const used = turn?.contextUsage?.used
  if (used?.kind === 'estimate') {
    const u = used.usage
    const total = u.inputTokens + u.outputTokens + u.cacheReadInputTokens + u.cacheCreationInputTokens
    if (total > 0) {
      return {
        inputTokens: Math.max(0, Math.round(u.inputTokens)),
        outputTokens: Math.max(0, Math.round(u.outputTokens)),
        cacheReadTokens: Math.max(0, Math.round(u.cacheReadInputTokens)),
        cacheCreationTokens: Math.max(0, Math.round(u.cacheCreationInputTokens)),
        tokenSource: 'cli_context',
        tokensEstimated: false
      }
    }
  }
  if (used?.kind === 'report' && Number.isFinite(used.usedTokens) && used.usedTokens > 0) {
    const outTok = Math.max(0, Math.min(Math.round(used.usedTokens * 0.5), fallbackOutputTokens))
    return {
      inputTokens: Math.max(0, Math.round(used.usedTokens - outTok)),
      outputTokens: outTok,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      tokenSource: 'cli_context',
      tokensEstimated: true,
      reportedModel: used.model
    }
  }
  return {
    inputTokens: fallbackInputTokens,
    outputTokens: fallbackOutputTokens,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    tokenSource: fallbackInputTokens > 0 || fallbackOutputTokens > 0 ? 'char_estimate' : 'none',
    tokensEstimated: true
  }
}

export function extractTurnUsageStats(
  items: readonly AgentJournalRenderItem[],
  openerMessages: readonly AgentJournalRenderItem[]
): {
  inputChars: number
  outputChars: number
  provider?: string
  model?: string
  tier?: PelagoRoutableTier
  routingSource?: string
  taskKind?: string
  routingReason?: string
  escalatedFromTier?: PelagoRoutableTier
} {
  let inputChars = 0
  let outputChars = 0
  let provider: string | undefined
  let model: string | undefined
  let tier: PelagoRoutableTier | undefined
  let routingSource: string | undefined
  let taskKind: string | undefined
  let routingReason: string | undefined
  let escalatedFromTier: PelagoRoutableTier | undefined
  const seenIds = new Set<string>()
  for (const item of [...openerMessages, ...items]) {
    if (seenIds.has(item.itemId)) {
      continue
    }
    seenIds.add(item.itemId)
    if (isSubagentProducerLinkage(item)) {
      continue
    }
    if (item.body.kind !== 'message') {
      const toolChars = boundedToolItemChars(item)
      inputChars += toolChars.inChars
      outputChars += toolChars.outChars
      continue
    }
    if (item.body.role === 'user') {
      inputChars += messageBlockChars(item.body)
    } else if (item.body.role === 'reasoning') {
      outputChars += messageBlockChars(item.body)
    } else if (item.body.role === 'assistant') {
      outputChars += messageBlockChars(item.body)
      if (item.body.provider) {
        provider = item.body.provider
      }
      if (item.body.model) {
        model = item.body.model
      }
      if (isRoutableTier(item.body.pelagoRouting?.tier)) {
        tier = item.body.pelagoRouting.tier
      }
      if (item.body.pelagoRouting?.source) {
        routingSource = item.body.pelagoRouting.source
      }
      if (item.body.pelagoRouting?.taskKind) {
        taskKind = item.body.pelagoRouting.taskKind
      }
      if (item.body.pelagoRouting?.reason) {
        routingReason = item.body.pelagoRouting.reason
      }
      if (isRoutableTier(item.body.pelagoRouting?.escalatedFromTier)) {
        escalatedFromTier = item.body.pelagoRouting.escalatedFromTier
      }
    }
  }
  return {
    inputChars,
    outputChars,
    provider,
    model,
    tier,
    routingSource,
    taskKind,
    routingReason,
    escalatedFromTier
  }
}
