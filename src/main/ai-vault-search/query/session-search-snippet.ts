import { containsCjk } from '../../../shared/text/cjk-tokenizer'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  SESSION_SEARCH_SNIPPET_MARK_CLOSE,
  SESSION_SEARCH_SNIPPET_MARK_OPEN
} from './session-search-engine-types'
import {
  andExpression,
  orExpression,
  phraseExpression,
  scopedExpression,
  type SessionSearchQueryPlan
} from './session-search-query-planner'
import type { SessionSearchRoute, SessionSearchScope } from './session-search-engine-types'

// Private markers avoid treating literal transcript brackets as highlights.
const MARK_OPEN = '\uE000'
const MARK_CLOSE = '\uE001'

const SNIPPET_TOKENS = 12
// A single FTS5 token can exceed the snippet’s character budget.
const SNIPPET_MAX_CHARS = 512
const CJK_FALLBACK_LEAD_CHARS = 24
const CJK_FALLBACK_TAIL_CHARS = 120
// Collapse artificially inserted spaces between adjacent CJK characters from segmentCjkText().
const ADJACENT_CJK_SPACE_RE =
  /([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]) +(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu
const ENDS_WITH_CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u
const STARTS_WITH_CJK_RE = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u

export type SessionSearchSnippet = {
  text: string
  truncated: boolean
}

export const EMPTY_SNIPPET: SessionSearchSnippet = { text: '', truncated: false }

/** Use the effective retrieval expression so phrase and typo-repaired highlights match the hit. */
export function sessionSearchSnippet(
  db: SyncDatabase,
  scope: SessionSearchScope,
  rowid: number,
  plan: SessionSearchQueryPlan,
  route: SessionSearchRoute
): SessionSearchSnippet {
  // Prefer prose over identifier fragments; -1 covers shadow-only matches.
  // The MATCH expression already restricts columns to the requested scope.
  const columns = [0, 1, 2, -1]
  // Compare marked and plain renderings so content cannot pose as a highlight.
  const select = columns
    .flatMap((column, index) => [
      `snippet(messages_fts, ${column}, '${MARK_OPEN}', '${MARK_CLOSE}', '…', ${SNIPPET_TOKENS}) AS c${index}`,
      `snippet(messages_fts, ${column}, '', '', '…', ${SNIPPET_TOKENS}) AS p${index}`
    ])
    .join(', ')
  try {
    // FTS5 needs a subselect to honor the bound rowid alongside MATCH.
    // A purge can leave orphaned messages between reads; require a live session.
    const row = db
      .prepare(
        `SELECT ${select} FROM messages_fts
         JOIN messages m ON m.id = messages_fts.rowid
         JOIN sessions s ON s.id = m.session_row_id
         WHERE messages_fts MATCH ? AND messages_fts.rowid IN (SELECT ?)`
      )
      .get(scopedExpression(scope, routeExpression(plan, route)), rowid)
    if (!isSnippetRow(row)) {
      return EMPTY_SNIPPET
    }
    const index = columns.findIndex(
      (_column, at) => row[`c${at}`] !== undefined && row[`c${at}`] !== row[`p${at}`]
    )
    if (index === -1) {
      return EMPTY_SNIPPET
    }
    if (columns[index] === -1) {
      const proseFallback = renderCjkShadowFallbackSnippet(db, scope, rowid, plan)
      if (proseFallback) {
        return proseFallback
      }
    }
    const pieces = splitMarks(row[`c${index}`]!, row[`p${index}`]!)
    return pieces === null ? EMPTY_SNIPPET : renderSnippet(normalizeCjkSnippetPieces(pieces))
  } catch {
    return EMPTY_SNIPPET
  }
}

function isSnippetRow(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).every((column) => typeof column === 'string')
  )
}

function routeExpression(plan: SessionSearchQueryPlan, route: SessionSearchRoute): string {
  if (route.endsWith('phrase')) {
    return phraseExpression(plan.phrase)
  }
  if (route.endsWith('and')) {
    return andExpression(plan.phrase)
  }
  return orExpression(plan.terms)
}

type SnippetPiece = { kind: 'text'; value: string } | { kind: 'mark'; value: string }

/** Compare against plain text to preserve literal private-use glyphs; reject unexplained differences. */
function splitMarks(marked: string, plain: string): SnippetPiece[] | null {
  const pieces: SnippetPiece[] = []
  const rest = [...plain]
  let at = 0
  let run = ''
  for (const point of marked) {
    if (point === rest[at]) {
      run += point
      at++
      continue
    }
    if (point !== MARK_OPEN && point !== MARK_CLOSE) {
      return null
    }
    pieces.push({ kind: 'text', value: run }, { kind: 'mark', value: point })
    run = ''
  }
  if (at !== rest.length) {
    return null
  }
  pieces.push({ kind: 'text', value: run })
  return pieces
}

/** Count content code points only and discard any highlight crossing the character ceiling. */
function renderSnippet(pieces: SnippetPiece[]): SessionSearchSnippet {
  let text = ''
  let shown = 0
  let openedAt: number | null = null
  for (const piece of pieces) {
    if (piece.kind === 'mark') {
      const open = piece.value === MARK_OPEN
      openedAt = open ? text.length : null
      text += open ? SESSION_SEARCH_SNIPPET_MARK_OPEN : SESSION_SEARCH_SNIPPET_MARK_CLOSE
      continue
    }
    const points = [...piece.value]
    if (shown + points.length <= SNIPPET_MAX_CHARS) {
      shown += points.length
      text += piece.value
      continue
    }
    text += points.slice(0, SNIPPET_MAX_CHARS - shown).join('')
    return { text: openedAt === null ? text : text.slice(0, openedAt), truncated: true }
  }
  return { text, truncated: false }
}

/** Collapse artificial segmentation spaces between adjacent CJK characters without altering Latin/code spaces. */
export function collapseCjkSnippetSpacing(text: string): string {
  return containsCjk(text) ? text.replace(ADJACENT_CJK_SPACE_RE, '$1') : text
}

function normalizeCjkSnippetPieces(pieces: readonly SnippetPiece[]): SnippetPiece[] {
  const collapsed = pieces.map((piece) =>
    piece.kind === 'text' ? { kind: 'text' as const, value: collapseCjkSnippetSpacing(piece.value) } : piece
  )
  const merged: SnippetPiece[] = []
  for (let i = 0; i < collapsed.length; i += 1) {
    const piece = collapsed[i]!
    // Merge adjacent highlighted CJK spans separated only by segmentation spaces: `[[模型]] [[路由]]` -> `[[模型路由]]`.
    if (
      piece.kind === 'mark' &&
      piece.value === MARK_CLOSE &&
      i + 2 < collapsed.length &&
      collapsed[i + 1]!.kind === 'text' &&
      /^ +$/.test(collapsed[i + 1]!.value) &&
      collapsed[i + 2]!.kind === 'mark' &&
      collapsed[i + 2]!.value === MARK_OPEN
    ) {
      const prevText = lastNonEmptyText(merged)
      const nextText = nextNonEmptyText(collapsed, i + 3)
      if (prevText && nextText && ENDS_WITH_CJK_RE.test(prevText) && STARTS_WITH_CJK_RE.test(nextText)) {
        i += 2
        continue
      }
    }
    merged.push(piece)
  }
  return merged
}

function lastNonEmptyText(pieces: readonly SnippetPiece[]): string | null {
  for (let i = pieces.length - 1; i >= 0; i -= 1) {
    const piece = pieces[i]!
    if (piece.kind === 'text' && piece.value.length > 0) {
      return piece.value
    }
    if (piece.kind === 'mark') {
      return null
    }
  }
  return null
}

function nextNonEmptyText(pieces: readonly SnippetPiece[], start: number): string | null {
  for (let i = start; i < pieces.length; i += 1) {
    const piece = pieces[i]!
    if (piece.kind === 'text' && piece.value.length > 0) {
      return piece.value
    }
    if (piece.kind === 'mark') {
      return null
    }
  }
  return null
}

/** For shadow-only CJK bigram hits (column -1), highlight inside natural prose instead of raw bigrams. */
function renderCjkShadowFallbackSnippet(
  db: SyncDatabase,
  scope: SessionSearchScope,
  rowid: number,
  plan: SessionSearchQueryPlan
): SessionSearchSnippet | null {
  const cjkCandidates = [
    collapseCjkSnippetSpacing(plan.phrase.join(' ')),
    ...plan.phrase,
    ...plan.terms
  ]
    .filter((term) => term.length > 0 && containsCjk(term))
    .sort((a, b) => b.length - a.length)
  if (cjkCandidates.length === 0) {
    return null
  }
  const row = db
    .prepare('SELECT user_text, assistant_text, tool_text FROM messages_fts WHERE rowid = ?')
    .get(rowid)
  if (!isSnippetRow(row)) {
    return null
  }
  const columns =
    scope === 'conversation'
      ? [row.user_text, row.assistant_text]
      : [row.user_text, row.assistant_text, row.tool_text]
  for (const rawColumn of columns) {
    if (typeof rawColumn !== 'string' || !rawColumn) {
      continue
    }
    const prose = collapseCjkSnippetSpacing(rawColumn)
    for (const needle of cjkCandidates) {
      const at = prose.indexOf(needle)
      if (at === -1) {
        continue
      }
      const points = Array.from(prose)
      const matchStart = Array.from(prose.slice(0, at)).length
      const matchLen = Array.from(needle).length
      const start = Math.max(0, matchStart - CJK_FALLBACK_LEAD_CHARS)
      const end = Math.min(points.length, matchStart + matchLen + CJK_FALLBACK_TAIL_CHARS)
      const prefix = `${start > 0 ? '\u2026' : ''}${points.slice(start, matchStart).join('')}`
      const hit = points.slice(matchStart, matchStart + matchLen).join('')
      const suffix = `${points.slice(matchStart + matchLen, end).join('')}${end < points.length ? '\u2026' : ''}`
      return renderSnippet([
        { kind: 'text', value: prefix },
        { kind: 'mark', value: MARK_OPEN },
        { kind: 'text', value: hit },
        { kind: 'mark', value: MARK_CLOSE },
        { kind: 'text', value: suffix }
      ])
    }
  }
  return null
}
