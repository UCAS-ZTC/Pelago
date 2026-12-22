import {
  normalizePelagoRoutingReason,
  PELAGO_ROUTING_SOURCES,
  PELAGO_ROUTING_TIERS,
  type PelagoRoutingSource,
  type PelagoRoutingTier
} from '../lifecycle/provider-switch/pelago-provider-handle-pool'
import { sliceAtCodeUnitLimit } from '../../text/surrogate-safe-text-slice'

/** Routing metadata stamped on host-observed assistant messages (optional, open across versions). */
export type PelagoMessageRoutingMeta = {
  effort?: string
  tier?: PelagoRoutingTier
  source?: PelagoRoutingSource
  taskKind?: string
  escalatedFromTier?: PelagoRoutingTier
  reason?: string
  estimatedCostUsd?: number
}

/** Per-message model/provider attribution persisted on `AgentJournalMessageItem`. */
export type PelagoMessageAttributionFields = {
  /** Agent harness id that produced this assistant message (host-stamped at journal ingress). */
  provider?: string
  /** Active model id when this assistant message was persisted, when known. */
  model?: string
  /** Optional routing provenance for multi-model/autonomous turns. */
  pelagoRouting?: PelagoMessageRoutingMeta
}

/** Validates persisted/wire routing metadata while gracefully ignoring unknown future enum tags. */
export function readPelagoMessageRoutingMeta(raw: unknown): PelagoMessageRoutingMeta | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined
  }
  const entry = raw as Record<string, unknown>
  const effort =
    typeof entry.effort === 'string' && entry.effort.trim().length > 0
      ? sliceAtCodeUnitLimit(entry.effort.trim(), 64)
      : undefined
  const tier =
    typeof entry.tier === 'string' &&
    (PELAGO_ROUTING_TIERS as readonly string[]).includes(entry.tier)
      ? (entry.tier as PelagoRoutingTier)
      : undefined
  const source =
    typeof entry.source === 'string' &&
    (PELAGO_ROUTING_SOURCES as readonly string[]).includes(entry.source)
      ? (entry.source as PelagoRoutingSource)
      : undefined
  const taskKind =
    typeof entry.taskKind === 'string' && entry.taskKind.trim().length > 0
      ? sliceAtCodeUnitLimit(entry.taskKind.trim(), 48)
      : undefined
  const escalatedFromTier =
    typeof entry.escalatedFromTier === 'string' &&
    (PELAGO_ROUTING_TIERS as readonly string[]).includes(entry.escalatedFromTier)
      ? (entry.escalatedFromTier as PelagoRoutingTier)
      : undefined
  const reason =
    typeof entry.reason === 'string' ? normalizePelagoRoutingReason(entry.reason) : undefined
  const estimatedCostUsd =
    typeof entry.estimatedCostUsd === 'number' &&
    Number.isFinite(entry.estimatedCostUsd) &&
    entry.estimatedCostUsd >= 0
      ? entry.estimatedCostUsd
      : undefined
  if (
    effort === undefined &&
    tier === undefined &&
    source === undefined &&
    taskKind === undefined &&
    escalatedFromTier === undefined &&
    reason === undefined &&
    estimatedCostUsd === undefined
  ) {
    return undefined
  }
  return {
    ...(effort !== undefined ? { effort } : {}),
    ...(tier !== undefined ? { tier } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(taskKind !== undefined ? { taskKind } : {}),
    ...(escalatedFromTier !== undefined ? { escalatedFromTier } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(estimatedCostUsd !== undefined ? { estimatedCostUsd } : {})
  }
}

/** Extracts a concise display model token from full provider-qualified ids (e.g. `anthropic/claude-sonnet-4`). */
export function formatCompactModelLabel(model: string): string {
  const trimmed = model.trim()
  const slash = trimmed.lastIndexOf('/')
  return slash !== -1 && slash + 1 < trimmed.length ? trimmed.slice(slash + 1) : trimmed
}
