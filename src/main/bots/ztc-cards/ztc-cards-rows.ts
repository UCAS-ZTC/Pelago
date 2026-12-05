// SQL DDL, input types, and row decoding for ZtcCardsStore.
import {
  ZTC_CARD_SPANS,
  ZTC_CARD_STATUSES,
  type ZtcCardAction,
  type ZtcCardBlock,
  type ZtcCardRecord,
  type ZtcCardSpan,
  type ZtcCardStatus,
  type ZtcChartColorToken,
  type ZtcDrillDown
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

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') {
    return fallback
  }
  try {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored by ZtcCardsStore from validated RPC payloads.
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function parseSpan(raw: unknown): ZtcCardSpan {
  if (raw === 'full') {
    return 'full'
  }
  const num = Number(raw)
  return ZTC_CARD_SPANS.includes(num as ZtcCardSpan) ? (num as ZtcCardSpan) : 1
}

function parseStatus(raw: unknown): ZtcCardStatus {
  return typeof raw === 'string' && ZTC_CARD_STATUSES.includes(raw as ZtcCardStatus)
    ? (raw as ZtcCardStatus)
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
    tags: parseJson<string[]>(row.tags_json, []),
    pinned: Number(row.pinned) === 1,
    sortOrder: Number(row.sort_order ?? 100),
    version: Number(row.version ?? 1),
    blocks: parseJson<ZtcCardBlock[]>(row.payload_json, []),
    actions: parseJson<ZtcCardAction[]>(row.actions_json, []),
    updatedByBotId: typeof row.updated_by_bot_id === 'string' ? row.updated_by_bot_id : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    expiresAt: typeof row.expires_at === 'number' ? row.expires_at : null
  }
}
