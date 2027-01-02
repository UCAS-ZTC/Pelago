// Derive settled-turn answers from the last assistant prose or system failure, plus prose before a steer, Stop-hook send-back, question or another reply, and a words reply right before an advisor card; the journal has no answer marker.
// Earlier work/recovered errors fold behind that answer, while failed turns end visibly on their error.
// Failed hooks never fail the turn: those that end it stay visible below the answer, earlier ones fold as work.

import { nativeChatMendedAttemptCounts } from '../../tools/native-chat-mended-attempts'
import { nativeChatReportBeforeMarker } from '../turns/native-chat-quiet-turns'
import type { NativeChatTurnFoldRow } from './native-chat-turn-fold-row'

export { nativeChatTurnFoldRow, type NativeChatTurnFoldRow } from './native-chat-turn-fold-row'

export type NativeChatTurnFold = {
  /** Rows a folded turn must not draw, by index. */
  foldedRows: ReadonlySet<number>
  /** Answer rows whose inline tool calls fold away while their prose remains visible. */
  foldedToolRows: ReadonlySet<number>
  /** Offer disclosure only for turns that actually hide rows or inline tool calls. */
  foldableTurnKeys: ReadonlySet<string>
  /** Failed tool calls that left something undone when the turn ended, currently hidden inside each collapsed turn. */
  foldedFailedToolCounts: ReadonlyMap<string, number>
}

export const NATIVE_CHAT_EMPTY_TURN_FOLD: NativeChatTurnFold = {
  foldedRows: new Set(),
  foldedToolRows: new Set(),
  foldableTurnKeys: new Set(),
  foldedFailedToolCounts: new Map()
}

function reportBeforeMarker(
  rows: readonly NativeChatTurnFoldRow[],
  beforeMarker: ReadonlyMap<number, number>,
  index: number
): number | undefined {
  const marker = rows[index]
  if (!marker?.quietMarker || !marker.botReply) {
    return undefined
  }
  const newestFirst = [marker.botReply]
  for (let prior = beforeMarker.get(index); prior !== undefined; prior = beforeMarker.get(prior)) {
    const row = rows[prior]
    if (!row?.botReply) {
      break
    }
    newestFirst.push(row.botReply)
    if (!row.quietMarker) {
      return row.replyEnd === 'work' && nativeChatReportBeforeMarker(newestFirst) === 'teardown'
        ? prior
        : undefined
    }
  }
  return undefined
}

/** Last assistant prose/system failure per turn, before each steer or send-back, leading into each question, and before another reply; no answer means fold all work. */
export function nativeChatTurnAnswerRows(
  rows: readonly NativeChatTurnFoldRow[]
): ReadonlySet<number> {
  const answers = new Set<number>()
  const latest = new Map<string, number>()
  const previousDrawn = new Map<string, number>()
  const lastThought = new Map<string, number>()
  const beforeMarker = new Map<number, number>()
  const retainReply = (index: number) => {
    answers.add(index)
    const report = reportBeforeMarker(rows, beforeMarker, index)
    if (report !== undefined) {
      answers.add(report)
    }
  }
  // Later piece -> earlier piece of one reply split by thinking; the pieces show or fold together.
  const splitFrom = new Map<number, number>()
  // Failure row -> preceding partial assistant prose; retained only if that failure ends the turn.
  const retainedBeforeFailure = new Map<number, number>()
  for (const [index, row] of rows.entries()) {
    if (row.goalCheckAnswer) {
      answers.add(index)
    }
    if (row.turnKey === undefined) {
      continue
    }
    const answer = latest.get(row.turnKey)
    const previous = previousDrawn.get(row.turnKey)
    if (
      answer !== undefined &&
      (row.endsAnswer ||
        (row.endsWordsReply && previous === answer && rows[answer]?.replyEnd === 'words'))
    ) {
      retainReply(answer)
      latest.delete(row.turnKey)
    }
    if (row.draws && row.role === 'reasoning') {
      lastThought.set(row.turnKey, index)
    } else if (row.draws) {
      if (previous !== undefined && row.quietMarker && latest.has(row.turnKey)) {
        beforeMarker.set(index, previous)
      }
      // Back-to-back replies within a turn all stay visible; a reply that work follows folds.
      if (previous !== undefined && rows[previous]?.replyEnd === 'words' && row.replyEnd) {
        if ((lastThought.get(row.turnKey) ?? -1) > previous) {
          splitFrom.set(index, previous)
        } else {
          answers.add(previous)
        }
      }
      previousDrawn.set(row.turnKey, index)
    }
    // R2-12: Keep the last non-empty partial assistant prose visible above a failed-turn error row
    // whenever no subsequent tool work occurred between that prose row and the failure row.
    if (
      answer !== undefined &&
      row.role === 'system' &&
      row.reportsFailure &&
      rows[answer]?.role === 'assistant' &&
      rows[answer]?.rendersProse &&
      rows[answer]?.replyEnd === 'words'
    ) {
      let hasWorkBetween = false
      for (let mid = answer + 1; mid < index; mid += 1) {
        const midRow = rows[mid]
        if (
          midRow &&
          midRow.turnKey === row.turnKey &&
          midRow.draws &&
          midRow.role !== 'reasoning' &&
          !midRow.explainsTurn
        ) {
          hasWorkBetween = true
          break
        }
      }
      if (!hasWorkBetween) {
        retainedBeforeFailure.set(index, answer)
      }
    }
    const isCandidate =
      row.rendersProse &&
      (row.role === 'assistant' || (row.role === 'system' && row.reportsFailure))
    if (isCandidate) {
      latest.set(row.turnKey, index)
    }
    // Words lead into a question from its own row or the row drawn just before it.
    const asker = row.asks ? latest.get(row.turnKey) : undefined
    if (asker !== undefined && (asker === index || asker === previous)) {
      answers.add(asker)
    }
  }
  for (const index of latest.values()) {
    retainReply(index)
  }
  for (const [failureIndex, priorProseIndex] of retainedBeforeFailure) {
    if (answers.has(failureIndex)) {
      retainReply(priorProseIndex)
    }
  }
  for (const answer of answers) {
    const piece = splitFrom.get(answer)
    if (piece !== undefined) {
      answers.add(piece)
    }
  }
  return answers
}

/** Failed calls per row that left something undone when the turn ended. */
function unmendedFailures(
  rows: readonly NativeChatTurnFoldRow[],
  answers: ReadonlySet<number>,
  settledTurnKeys: ReadonlySet<string>
): (index: number) => number {
  const withTools = new Map<string, number[]>()
  /** The last answer of each turn, or -1 where a failure ended it. */
  const answeredAt = new Map<string, number>()
  for (const index of answers) {
    const { turnKey, role } = rows[index]!
    if (turnKey !== undefined) {
      const last = answeredAt.get(turnKey) ?? 0
      answeredAt.set(turnKey, role === 'assistant' && last >= 0 ? Math.max(last, index) : -1)
    }
  }
  for (const [index, { turnKey, toolAttempts }] of rows.entries()) {
    if (turnKey !== undefined && toolAttempts && settledTurnKeys.has(turnKey)) {
      const indices = withTools.get(turnKey)
      if (indices) {
        indices.push(index)
      } else {
        withTools.set(turnKey, [index])
      }
    }
  }
  const mended = new Map<number, number>()
  for (const [turnKey, indices] of withTools) {
    if (indices.some((index) => rows[index]!.failedToolCount > 0)) {
      const answer = answeredAt.get(turnKey)
      const counts = nativeChatMendedAttemptCounts(
        indices.map((index) => ({
          attempts: rows[index]!.toolAttempts!,
          isAnswered: answer !== undefined && answer >= index
        })),
        answer === -1
      )
      indices.forEach((index, at) => mended.set(index, counts[at]!))
    }
  }
  return (index) => Math.max(0, rows[index]!.failedToolCount - (mended.get(index) ?? 0))
}

/** Fold settled, unexpanded turns when they gain a duration/status row. Running turns stay open; newly settled turns start collapsed without separate disclosure cleanup. */
export function nativeChatTurnFold({
  rows,
  settledTurnKeys,
  expandedTurnKeys
}: {
  rows: readonly NativeChatTurnFoldRow[]
  settledTurnKeys: ReadonlySet<string>
  expandedTurnKeys: ReadonlySet<string>
}): NativeChatTurnFold {
  const answers = nativeChatTurnAnswerRows(rows)
  const lastWorkByTurn = new Map<string, number>()
  for (const [index, row] of rows.entries()) {
    if (row.turnKey !== undefined && row.draws && !row.failedHook) {
      lastWorkByTurn.set(row.turnKey, index)
    }
  }
  const foldedRows = new Set<number>()
  const foldedToolRows = new Set<number>()
  const foldableTurnKeys = new Set<string>()
  const foldedFailedToolCounts = new Map<string, number>()
  const failuresOf = unmendedFailures(rows, answers, settledTurnKeys)
  const addFailedTools = (turnKey: string, count: number): void => {
    if (count > 0) {
      foldedFailedToolCounts.set(turnKey, (foldedFailedToolCounts.get(turnKey) ?? 0) + count)
    }
  }
  for (const [index, row] of rows.entries()) {
    const { turnKey } = row
    // User anchors, durable task/roster reports and turn explanations remain outside the fold.
    if (
      turnKey === undefined ||
      row.role === 'user' ||
      !row.draws ||
      row.outlivesTurn ||
      row.explainsTurn ||
      !settledTurnKeys.has(turnKey)
    ) {
      continue
    }
    if (answers.has(index)) {
      if (row.hasFoldableTools) {
        foldableTurnKeys.add(turnKey)
        if (!expandedTurnKeys.has(turnKey)) {
          foldedToolRows.add(index)
          addFailedTools(turnKey, failuresOf(index))
        }
      }
      continue
    }
    // No-prose turns fold wholly behind the status anchor instead of leaving every command expanded.
    if (row.failedHook && index > (lastWorkByTurn.get(turnKey) ?? -1)) {
      continue
    }
    foldableTurnKeys.add(turnKey)
    if (!expandedTurnKeys.has(turnKey)) {
      foldedRows.add(index)
      addFailedTools(turnKey, failuresOf(index))
    }
  }
  return { foldedRows, foldedToolRows, foldableTurnKeys, foldedFailedToolCounts }
}
