// Resolves a settled model subrun journal snapshot into completed/failed status with empty-answer protection.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  buildEmptyAnswerErrorText,
  hasVisibleAnswerText,
  inspectJournalTurnEmptyAnswer
} from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import { structuredAgentSessionTurnErrorLine } from '../../../shared/agent-session/requests/structured-agent-session-turn-failure'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { collectHandoffModifiedFiles } from '../../native-chat/agent-session-wire/operations/pelago-provider-handoff-enrichment'

export function resolveSubrunTurnSnapshotOutcome(input: {
  items: readonly AgentJournalRenderItem[]
  newestTurn: { turnId: string; outcome?: string }
  sanitize: (raw: string) => string
  maxSummaryChars: number
}): { status: 'completed' | 'failed'; summary: string; modifiedFiles: string[] } {
  const { items, newestTurn, sanitize, maxSummaryChars } = input
  const assistantRows = items.filter(
    (item) => item.body.kind === 'message' && item.body.role === 'assistant'
  )
  const failedTurn = newestTurn.outcome === 'failure' || newestTurn.outcome === 'cancellation'
  const lastText = assistantRows
    .slice(-2)
    .flatMap((row) =>
      row.body.kind === 'message'
        ? row.body.blocks.filter((b) => b.type === 'text').map((b) => b.text)
        : []
    )
    .join('\n')
  const safe = sanitize(lastText)
  const turnRow = items.find(
    (item) => item.body.kind === 'turn' && item.body.turnId === newestTurn.turnId
  )
  const failureLine =
    failedTurn && turnRow ? structuredAgentSessionTurnErrorLine(items, turnRow.itemId) : undefined
  const effectiveText = hasVisibleAnswerText(safe) ? safe : (failureLine ?? safe)
  const summary =
    effectiveText.length <= maxSummaryChars
      ? effectiveText
      : `${sliceAtCodeUnitLimit(effectiveText, maxSummaryChars).trim()}…`
  const modifiedFiles = collectHandoffModifiedFiles(items)
  if (!failedTurn && !hasVisibleAnswerText(safe) && modifiedFiles.length === 0) {
    const inspected = turnRow ? inspectJournalTurnEmptyAnswer(items, turnRow.itemId) : null
    if (!inspected?.endedWithNonTextResult) {
      return {
        status: 'failed',
        summary: buildEmptyAnswerErrorText(inspected?.hasReasoning === true),
        modifiedFiles
      }
    }
  }
  return {
    status: failedTurn ? 'failed' : 'completed',
    summary,
    modifiedFiles
  }
}
