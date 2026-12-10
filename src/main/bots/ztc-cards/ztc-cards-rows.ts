// SQL DDL, input types, and row decoding for ZtcCardsStore.
import {
  PELAGO_VERIFICATION_VERDICTS,
  type PelagoVerificationVerdict
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  ZTC_CARD_SPANS,
  ZTC_CARD_STATUSES,
  type ZtcCardAction,
  type ZtcCardBlock,
  type ZtcCardRecord,
  type ZtcCardSpan,
  type ZtcCardStatus,
  type ZtcChartColorToken,
  type ZtcDrillDown,
  type ZtcEvidenceRef
} from '../../../shared/ztc-cards/ztc-card-types'

export type ZtcCardsListFilter = {
  ownerBotId?: string
  includeShared?: boolean
  tag?: string
}

export type ZtcCardUpsertInput = {
  cardId: string
  ownerBotId: string
  title: string
  subtitle?: string | null
  status?: ZtcCardStatus
  span?: ZtcCardSpan
  tags?: string[]
  pinned?: boolean
  sortOrder?: number
  blocks: ZtcCardBlock[]
  actions?: ZtcCardAction[]
  evidence?: ZtcEvidenceRef | null
  updatedByBotId?: string | null
  expiresAt?: number | null
  expectedVersion?: number
}

export type ZtcCardPatchPointInput = {
  cardId: string
  ownerBotId: string
  blockId?: string
  seriesId: string
  seriesName?: string
  colorToken?: ZtcChartColorToken
  x: string
  y: number
  label?: string
  drillDown?: ZtcDrillDown
  status?: ZtcCardStatus
  subtitle?: string
  maxPoints?: number
  updatedByBotId?: string | null
}

export type ZtcCardMetaUpdates = {
  pinned?: boolean
  sortOrder?: number
  span?: ZtcCardSpan
}

export const ZTC_CARDS_SCHEMA = `
CREATE TABLE IF NOT EXISTS bot_cards (
  owner_bot_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT,
  status TEXT NOT NULL DEFAULT 'neutral',
  span TEXT NOT NULL DEFAULT '1',
  tags_json TEXT NOT NULL DEFAULT '[]',
  pinned INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 100,
  version INTEGER NOT NULL DEFAULT 1,
  payload_json TEXT NOT NULL DEFAULT '[]',
  actions_json TEXT NOT NULL DEFAULT '[]',
  evidence_json TEXT,
  updated_by_bot_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER,
  PRIMARY KEY (owner_bot_id, card_id)
);
CREATE INDEX IF NOT EXISTS idx_bot_cards_order
  ON bot_cards (pinned DESC, sort_order ASC, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_bot_cards_expires
  ON bot_cards (expires_at) WHERE expires_at IS NOT NULL;
`

function parseJsonRaw(raw: unknown): unknown {
  if (typeof raw !== 'string') {
    return null
  }
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function parseJsonArray<T>(raw: unknown): T[] {
  const parsed = parseJsonRaw(raw)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified Array written by ZtcCardsStore.
  return Array.isArray(parsed) ? (parsed as T[]) : []
}

function parseStringArray(raw: unknown): string[] {
  const parsed = parseJsonRaw(raw)
  return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []
}

function parseEvidenceRef(raw: unknown): ZtcEvidenceRef | null {
  const parsed = parseJsonRaw(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const rec = parsed as Record<string, unknown>
  if (typeof rec.artifactId !== 'string' || !rec.artifactId) {
    return null
  }
  const spanIds = Array.isArray(rec.spanIds)
    ? rec.spanIds.filter((v): v is string => typeof v === 'string')
    : undefined
  const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label : undefined
  const verdict: PelagoVerificationVerdict | undefined =
    typeof rec.verdict === 'string'
      ? PELAGO_VERIFICATION_VERDICTS.find((v) => v === rec.verdict)
      : undefined
  return {
    artifactId: rec.artifactId,
    ...(spanIds && spanIds.length > 0 ? { spanIds } : {}),
    ...(label ? { label } : {}),
    ...(verdict ? { verdict } : {})
  }
}

function parseSpan(raw: unknown): ZtcCardSpan {
  if (raw === 'full') {
    return 'full'
  }
  const num = Number(raw)
  return ZTC_CARD_SPANS.find((entry) => entry === num) ?? 1
}

function parseStatus(raw: unknown): ZtcCardStatus {
  return typeof raw === 'string'
    ? (ZTC_CARD_STATUSES.find((entry) => entry === raw) ?? 'neutral')
    : 'neutral'
}

export function cardRowToRecord(row: Record<string, unknown>): ZtcCardRecord {
  return {
    cardId: String(row.card_id),
    ownerBotId: String(row.owner_bot_id),
    title: String(row.title),
    subtitle: typeof row.subtitle === 'string' ? row.subtitle : null,
    status: parseStatus(row.status),
    span: parseSpan(row.span),
    tags: parseStringArray(row.tags_json),
    pinned: Number(row.pinned) === 1,
    sortOrder: Number(row.sort_order ?? 100),
    version: Number(row.version ?? 1),
    blocks: parseJsonArray<ZtcCardBlock>(row.payload_json),
    actions: parseJsonArray<ZtcCardAction>(row.actions_json),
    evidence: parseEvidenceRef(row.evidence_json),
    updatedByBotId: typeof row.updated_by_bot_id === 'string' ? row.updated_by_bot_id : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    expiresAt: typeof row.expires_at === 'number' ? row.expires_at : null
  }
}

export function applyCardPointPatch(
  existingBlocks: readonly ZtcCardBlock[],
  input: ZtcCardPatchPointInput
): ZtcCardBlock[] {
  const blocks = structuredClone([...existingBlocks])
  const chart = blocks.find(
    (block): block is Extract<ZtcCardBlock, { type: 'chart' }> =>
      block.type === 'chart' && (!input.blockId || block.id === input.blockId)
  )
  if (!chart) {
    throw new Error(
      input.blockId
        ? `Chart block "${input.blockId}" not found on card "${input.cardId}"`
        : `No chart block found on card "${input.cardId}"`
    )
  }
  let series = chart.series.find((entry) => entry.id === input.seriesId)
  if (!series) {
    if (chart.series.length >= 8) {
      throw new Error(`Chart block "${chart.id ?? 'chart'}" already has the maximum of 8 series`)
    }
    series = {
      id: input.seriesId,
      name: input.seriesName ?? input.seriesId,
      ...(input.colorToken ? { colorToken: input.colorToken } : {}),
      points: []
    }
    chart.series.push(series)
  } else {
    if (input.seriesName) {
      series.name = input.seriesName
    }
    if (input.colorToken) {
      series.colorToken = input.colorToken
    }
  }
  const nextPoint = {
    x: input.x,
    y: input.y,
    ...(input.label !== undefined ? { label: input.label } : {}),
    ...(input.drillDown !== undefined ? { drillDown: input.drillDown } : {})
  }
  const idx = series.points.findIndex((point) => point.x === input.x)
  if (idx !== -1) {
    series.points[idx] = nextPoint
  } else {
    series.points.push(nextPoint)
  }
  const maxPoints = input.maxPoints ?? 300
  if (series.points.length > maxPoints) {
    series.points = series.points.slice(series.points.length - maxPoints)
  }
  return blocks
}
