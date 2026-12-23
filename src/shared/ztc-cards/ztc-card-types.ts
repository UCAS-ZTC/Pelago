// Shared domain types and constants for Hark-style live interactive bot dashboard cards.
import type { ZtcEvidenceRef } from '../ztc-bots/pelago-verified-artifact-contract'

export type { ZtcEvidenceRef }

export const ZTC_CARD_SHARED_OWNER_ID = 'shared'

export const ZTC_CARD_STATUSES = ['neutral', 'info', 'ok', 'warn', 'error', 'running'] as const
export type ZtcCardStatus = (typeof ZTC_CARD_STATUSES)[number]

export const ZTC_CARD_SPANS = [1, 2, 'full'] as const
export type ZtcCardSpan = (typeof ZTC_CARD_SPANS)[number]

export const ZTC_CHART_TYPES = ['line', 'area', 'bar', 'stacked-bar', 'pie', 'donut'] as const
export type ZtcChartType = (typeof ZTC_CHART_TYPES)[number]

export const ZTC_CHART_COLOR_TOKENS = ['1', '2', '3', '4', '5', '6'] as const
export type ZtcChartColorToken = (typeof ZTC_CHART_COLOR_TOKENS)[number]

export const ZTC_CARD_ID_PATTERN = /^[a-z0-9][a-z0-9._:-]{0,79}$/i

export type ZtcCardAction = {
  id: string
  label: string
  variant?: 'default' | 'secondary' | 'destructive' | 'outline'
  confirm?: string
  kind: 'emit_event' | 'ask_bot' | 'run_automation' | 'review_worktree' | 'delegation_decision'
  eventType?: string
  botId?: string
  prompt?: string
  automationId?: string
  worktreeId?: string
  repoId?: string
  branch?: string
  baseRef?: string
  delegationId?: string
  decision?: 'accept' | 'reject'
  payload?: Record<string, unknown>
}

export type ZtcDrillDownLink = {
  label: string
  kind: 'bot_item' | 'automation' | 'chat' | 'url'
  target: string
}

export type ZtcLeafMetricItem = {
  label: string
  value: string
  delta?: string
  trend?: 'up' | 'down' | 'flat'
  sparkline?: number[]
}

export type ZtcLeafChartPoint = {
  x: string
  y: number
  label?: string
}

export type ZtcLeafTableColumn = {
  key: string
  label: string
  align?: 'left' | 'right'
  sortable?: boolean
}

export type ZtcLeafTableRow = {
  id: string
  cells: Record<string, string | number | boolean | null>
  badge?: { column: string; tone: ZtcCardStatus }
}

export type ZtcLeafProgressItem = {
  label: string
  value: number
  max?: number
  detail?: string
  status?: ZtcCardStatus
}

export type ZtcDrillDownBlock =
  | { type: 'markdown'; id?: string; content: string }
  | { type: 'metrics'; id?: string; items: ZtcLeafMetricItem[] }
  | {
      type: 'chart'
      id?: string
      title?: string
      chartType: ZtcChartType
      height?: number
      xLabel?: string
      yLabel?: string
      unit?: string
      series: {
        id: string
        name: string
        colorToken?: ZtcChartColorToken
        points: ZtcLeafChartPoint[]
      }[]
    }
  | {
      type: 'table'
      id?: string
      title?: string
      columns: ZtcLeafTableColumn[]
      rows: ZtcLeafTableRow[]
    }
  | { type: 'progress'; id?: string; items: ZtcLeafProgressItem[] }

export type ZtcDrillDown = {
  title: string
  subtitle?: string
  markdown?: string
  blocks?: ZtcDrillDownBlock[]
  links?: ZtcDrillDownLink[]
  actions?: ZtcCardAction[]
  evidence?: ZtcEvidenceRef
}

export type ZtcChartPoint = ZtcLeafChartPoint & { drillDown?: ZtcDrillDown }

export type ZtcChartSeries = {
  id: string
  name: string
  colorToken?: ZtcChartColorToken
  points: ZtcChartPoint[]
}

export type ZtcMetricItem = ZtcLeafMetricItem & { drillDown?: ZtcDrillDown }
export type ZtcTableRow = ZtcLeafTableRow & { drillDown?: ZtcDrillDown }
export type ZtcProgressItem = ZtcLeafProgressItem & { drillDown?: ZtcDrillDown }

export type ZtcCardBlock =
  | { type: 'markdown'; id?: string; content: string }
  | { type: 'metrics'; id?: string; items: ZtcMetricItem[] }
  | {
      type: 'chart'
      id?: string
      title?: string
      chartType: ZtcChartType
      height?: number
      xLabel?: string
      yLabel?: string
      unit?: string
      series: ZtcChartSeries[]
    }
  | {
      type: 'table'
      id?: string
      title?: string
      columns: ZtcLeafTableColumn[]
      rows: ZtcTableRow[]
    }
  | { type: 'progress'; id?: string; items: ZtcProgressItem[] }
  | { type: 'live-tasks'; id?: string; botId?: string; limit?: number }
  | { type: 'live-routines'; id?: string; botId?: string; limit?: number }

export type ZtcCardRecord = {
  cardId: string
  ownerBotId: string
  title: string
  subtitle: string | null
  status: ZtcCardStatus
  span: ZtcCardSpan
  tags: string[]
  pinned: boolean
  sortOrder: number
  version: number
  blocks: ZtcCardBlock[]
  actions: ZtcCardAction[]
  evidence?: ZtcEvidenceRef | null
  updatedByBotId: string | null
  createdAt: number
  updatedAt: number
  expiresAt: number | null
}
