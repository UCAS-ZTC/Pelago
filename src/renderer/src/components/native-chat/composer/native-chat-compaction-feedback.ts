// Detects settled manual compaction outcomes from live journal rows across ALL harnesses and formats result toasts.
import type { Translate } from '@/i18n/use-translate'
import { AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION } from '../../../../../shared/agent-session/conversation-context/agent-session-compaction'
import type { StructuredAgentContextUsage } from '../../../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { formatContextTokenCount } from '../../../../../shared/native-chat/native-chat-context-usage-summary'
import {
  isGenericCompactionSkippedNotice,
  parseCompactionNoticeMetrics
} from '../messages/notices/pelago-direct-compaction-notice-i18n'
import { localizePelagoDirectTurnNotice } from '../messages/notices/pelago-direct-notice-i18n'

export type CompactionSettlement = {
  kind: 'compacted' | 'skipped' | 'failed' | 'cancelled'
  text: string
  sequence: number
  itemId: string
}

export type CompactionResultToast = {
  variant: 'success' | 'info' | 'error'
  message: string
}

/** Highest sequence currently present in the live journal tail (used as baseline before dispatching `/compact`). */
export function maxLiveJournalSequence(
  items: readonly AgentJournalRenderItem[] | undefined
): number {
  if (!items || items.length === 0) {
    return 0
  }
  let maxSeq = 0
  for (const item of items) {
    if (item.sequence > maxSeq) {
      maxSeq = item.sequence
    }
  }
  return maxSeq
}

/**
 * Inspects live root journal items strictly after `baselineSeq` to find a settled manual compaction result.
 * Works uniformly across Pelago Direct, Claude, Codex, Antigravity (ACP), OpenCode, and Pi.
 */
export function detectCompactionSettlement(
  items: readonly AgentJournalRenderItem[] | undefined,
  baselineSeq: number
): CompactionSettlement | null {
  if (!items || items.length === 0) {
    return null
  }
  const compactCommandUserIds = new Set<string>()
  const compactTurnIds = new Set<string>()
  for (const item of items) {
    if (item.agentId || item.sequence <= baselineSeq) {
      continue
    }
    if (item.body.kind === 'message' && item.body.command?.name === 'compact') {
      compactCommandUserIds.add(item.itemId)
    }
  }
  for (const item of items) {
    if (item.agentId || item.sequence <= baselineSeq) {
      continue
    }
    if (
      item.body.kind === 'turn' &&
      (item.body.turnId.startsWith('compact:') ||
        (item.body.userItemId !== undefined && compactCommandUserIds.has(item.body.userItemId)))
    ) {
      compactTurnIds.add(item.itemId)
    }
  }

  let statusMatch: CompactionSettlement | null = null
  let turnFallback: CompactionSettlement | null = null

  for (const item of items) {
    if (item.agentId || item.sequence <= baselineSeq) {
      continue
    }
    if (item.body.kind === 'status') {
      if (item.body.presentation === 'compaction') {
        if (!statusMatch || item.sequence >= statusMatch.sequence) {
          statusMatch = {
            kind: 'compacted',
            text: item.body.text,
            sequence: item.sequence,
            itemId: item.itemId
          }
        }
        continue
      }
      if (item.body.presentation === AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION) {
        if (!statusMatch || item.sequence >= statusMatch.sequence) {
          statusMatch = {
            kind: 'skipped',
            text: item.body.text,
            sequence: item.sequence,
            itemId: item.itemId
          }
        }
        continue
      }
      if (item.body.tone === 'error') {
        const belongsToCompactTurn =
          compactTurnIds.size === 0 ||
          item.turnScope?.kind === 'thread' ||
          (item.turnScope?.kind === 'turn' && compactTurnIds.has(item.turnScope.turnItemId))
        if (belongsToCompactTurn && (!statusMatch || item.sequence >= statusMatch.sequence)) {
          statusMatch = {
            kind: 'failed',
            text: item.body.text,
            sequence: item.sequence,
            itemId: item.itemId
          }
        }
        continue
      }
      if (
        item.body.tone === 'warning' &&
        item.turnScope?.kind === 'turn' &&
        compactTurnIds.has(item.turnScope.turnItemId) &&
        (!statusMatch || item.sequence >= statusMatch.sequence)
      ) {
        statusMatch = {
          kind: 'skipped',
          text: item.body.text,
          sequence: item.sequence,
          itemId: item.itemId
        }
        continue
      }
    }
    if (item.body.kind === 'turn' && compactTurnIds.has(item.itemId)) {
      if (item.body.state === 'completed' && item.body.outcome === 'success') {
        if (!turnFallback || item.sequence >= turnFallback.sequence) {
          turnFallback = {
            kind: 'compacted',
            text: '',
            sequence: item.sequence,
            itemId: item.itemId
          }
        }
      } else if (item.body.state === 'completed' && item.body.outcome === 'failure') {
        if (!turnFallback || item.sequence >= turnFallback.sequence) {
          turnFallback = {
            kind: 'failed',
            text: '',
            sequence: item.sequence,
            itemId: item.itemId
          }
        }
      } else if (item.body.state === 'interrupted') {
        if (!turnFallback || item.sequence >= turnFallback.sequence) {
          turnFallback = {
            kind: 'cancelled',
            text: '',
            sequence: item.sequence,
            itemId: item.itemId
          }
        }
      }
    }
  }

  return statusMatch ?? turnFallback
}

/** Formats a clear localized result toast for a settled compaction outcome across all harnesses. */
export function formatCompactionResultToast(
  settlement: CompactionSettlement,
  contextUsage: StructuredAgentContextUsage | null | undefined,
  t: Translate
): CompactionResultToast {
  if (settlement.kind === 'compacted') {
    const metrics = parseCompactionNoticeMetrics(settlement.text)
    if (metrics) {
      if (metrics.kind === 'messages') {
        return {
          variant: 'success',
          message: t(
            'pelago.composer.compactDoneMessages',
            'Context compacted: {{count}} earlier message(s) (~{{before}} → {{after}} tokens, -{{percent}}%).',
            {
              count: metrics.count,
              before: metrics.before,
              after: metrics.after,
              percent: metrics.percent
            }
          )
        }
      }
      if (metrics.kind === 'tools') {
        return {
          variant: 'success',
          message: t(
            'pelago.composer.compactDoneTools',
            'Context compacted: cleared {{count}} earlier tool output(s) (~{{before}} → {{after}} tokens, -{{percent}}%).',
            {
              count: metrics.count,
              before: metrics.before,
              after: metrics.after,
              percent: metrics.percent
            }
          )
        }
      }
      return {
        variant: 'success',
        message: t(
          'pelago.composer.compactDoneMetrics',
          'Context compacted (~{{before}} → {{after}} tokens, -{{percent}}%).',
          { before: metrics.before, after: metrics.after, percent: metrics.percent }
        )
      }
    }
    if (contextUsage && contextUsage.usedTokens !== null && contextUsage.windowTokens !== null) {
      return {
        variant: 'success',
        message: t(
          'pelago.composer.compactDoneWithUsage',
          'Context compacted (now ~{{used}} / {{window}}, {{percent}}%).',
          {
            used: formatContextTokenCount(contextUsage.usedTokens),
            window: formatContextTokenCount(contextUsage.windowTokens),
            percent: Math.max(0, Math.round(contextUsage.percentage))
          }
        )
      }
    }
    if (contextUsage) {
      return {
        variant: 'success',
        message: t(
          'pelago.composer.compactDoneWithPercent',
          'Context compacted (context now at {{percent}}%).',
          { percent: Math.max(0, Math.round(contextUsage.percentage)) }
        )
      }
    }
    return {
      variant: 'success',
      message: t('pelago.composer.compactDoneSimple', 'Context compacted.')
    }
  }

  if (settlement.kind === 'skipped') {
    const trimmed = settlement.text.trim()
    if (!trimmed || isGenericCompactionSkippedNotice(trimmed)) {
      return {
        variant: 'info',
        message: t(
          'pelago.composer.compactSkipped',
          'Nothing to compact — conversation is already concise.'
        )
      }
    }
    return {
      variant: 'info',
      message: localizePelagoDirectTurnNotice(trimmed, t)
    }
  }

  if (settlement.kind === 'cancelled') {
    return {
      variant: 'info',
      message: t('pelago.composer.compactCancelled', 'Context compaction cancelled.')
    }
  }

  const trimmedErr = settlement.text.trim()
  if (trimmedErr) {
    return {
      variant: 'error',
      message: t(
        'pelago.composer.compactFailedWithReason',
        'Context compaction failed: {{reason}}',
        { reason: localizePelagoDirectTurnNotice(trimmedErr, t) }
      )
    }
  }
  return {
    variant: 'error',
    message: t('pelago.composer.compactFailed', 'Could not compact context.')
  }
}
