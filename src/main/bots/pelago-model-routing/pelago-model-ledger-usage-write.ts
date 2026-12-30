// SQL insert helper for `pelago_model_usage_events` rows in `PelagoModelLedgerStore`.
import { normalizePelagoRoutingReason } from '../../../shared/agent-session/lifecycle/provider-switch/pelago-provider-handle-pool'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoModelUsageEventInput } from '../../../shared/ztc-bots/pelago-model-finops-types'
import type SyncDatabase from '../../sqlite/sync-database'
import { safeNonNegInt, safeNonNegNumber } from './pelago-model-finops-aggregation'

export function insertModelUsageEventRow(
  db: SyncDatabase,
  event: PelagoModelUsageEventInput,
  now: number
): boolean {
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO pelago_model_usage_events
       (id, bot_id, dept_id, session_id, agent, model, tier, billing_kind, quota_weight,
        input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, cost_usd, cost_basis,
        routing_source, task_kind, routing_reason, escalated_from_tier, usage_scope, token_source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      event.id.slice(0, 200),
      event.botId.slice(0, 128),
      event.deptId ? event.deptId.slice(0, 128) : null,
      event.sessionId.slice(0, 160),
      String(event.agent).slice(0, 64),
      event.model ? event.model.slice(0, 256) : null,
      event.tier,
      event.billingKind,
      safeNonNegNumber(event.quotaWeight),
      safeNonNegInt(event.inputTokens),
      safeNonNegInt(event.outputTokens),
      safeNonNegInt(event.cacheReadTokens),
      safeNonNegInt(event.cacheCreationTokens),
      safeNonNegNumber(event.costUsd),
      event.costBasis,
      event.routingSource.slice(0, 48),
      event.taskKind ? sliceAtCodeUnitLimit(String(event.taskKind).trim(), 48) : null,
      event.routingReason
        ? sliceAtCodeUnitLimit(
            normalizePelagoRoutingReason(redactSecretLike(String(event.routingReason))) ?? '',
            240
          ) || null
        : null,
      event.escalatedFromTier ?? null,
      event.usageScope ??
        (event.routingSource === 'avatar-generation'
          ? 'system'
          : event.botId === '__direct__' || event.botId === '__engineering__'
            ? 'engineering'
            : 'company'),
      event.tokenSource ?? 'unknown',
      now
    )
  return info.changes > 0
}
