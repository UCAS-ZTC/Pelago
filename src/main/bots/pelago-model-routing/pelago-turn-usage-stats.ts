// Pure turn usage extraction & HTTP 429/rate-limit text classifiers for Pelago FinOps & Quota Failover.
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { isSubagentProducerLinkage } from '../../native-chat/agent-session-wire/journal-ingress/pelago-assistant-message-attribution'

// Require HTTP/status/code context around 429/503/529 so line numbers, ports, or counts do not false-trigger.
const RATE_LIMIT_RE =
  /usage.?limit|rate.?limit|quota.?exceed|too many requests|insufficient.?(?:balance|quota|credit)|credit.?balance|overloaded(?:_error)?|resource.?exhausted|server is busy|temporarily unavailable|throttl|\b(?:http|status|code|error)\s*[:=]?\s*(?:429|503|529)\b|限流|频率限制|请求过于频繁|请求太频繁|超出配额|配额用尽|配额不足|余额不足|额度不足|额度已用完|服务繁忙|系统繁忙|服务器繁忙|负载过高|并发限制|并发超限/i

export function isRateLimitFailureText(text: string | null | undefined): boolean {
  if (typeof text !== 'string' || text.length === 0) {
    return false
  }
  if (/Pelago budget hard cap reached/i.test(text)) {
    return false
  }
  return RATE_LIMIT_RE.test(text)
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
} {
  let inputChars = 0
  let outputChars = 0
  let provider: string | undefined
  let model: string | undefined
  let tier: PelagoRoutableTier | undefined
  let routingSource: string | undefined
  const seenIds = new Set<string>()
  for (const item of [...openerMessages, ...items]) {
    if (seenIds.has(item.itemId)) {
      continue
    }
    seenIds.add(item.itemId)
    if (item.body.kind !== 'message' || isSubagentProducerLinkage(item)) {
      continue
    }
    if (item.body.role === 'user') {
      inputChars += messageBlockChars(item.body)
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
    }
  }
  return { inputChars, outputChars, provider, model, tier, routingSource }
}
