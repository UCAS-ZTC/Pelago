// O(1) indexed point-read for the newest running or recent tool-call / diff item in a session journal.
// Uses existing partial indexes (`journal_items_unsettled` and `journal_items_status_tool`) and parses
// only the shortened JSON header so reading activity on a 10,000+ item chat never loads output blobs.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { SqliteRow } from '../../sqlite/sqlite-statement'
import { boundedStoredJson, boundedStoredJsonSql } from './journal-stored-json-bounds'
import type { JournalSqlScope } from './journal-sql-scope'

export type JournalLatestToolActivity =
  | {
      kind: 'tool-call'
      name: string
      input: unknown
      state: string
      observedAt: number
    }
  | {
      kind: 'diff'
      path: string
      observedAt: number
    }

const PAYLOAD_COL = boundedStoredJsonSql('payload_json', 'payload_json', {
  shortenColumn: 'payload_json'
})

const UNSETTLED_TOOL_SQL = `SELECT ${PAYLOAD_COL}
  FROM journal_items INDEXED BY journal_items_unsettled
  WHERE session_id=? AND epoch=? AND hidden=0
    AND (lifecycle_state IN ('running','pending') OR live_work=1)
    AND lifecycle_state='running' AND kind='tool-call'
  ORDER BY ordinal DESC LIMIT 1`

const LATEST_TOOL_OR_DIFF_SQL = `SELECT ${PAYLOAD_COL}
  FROM journal_items INDEXED BY journal_items_status_tool
  WHERE session_id=? AND epoch=? AND hidden=0 AND root=1 AND kind IN ('tool-call','diff')
  ORDER BY sequence DESC, sequence_index DESC, ordinal DESC LIMIT 1`

function decodeToolOrDiff(
  scope: JournalSqlScope,
  row: SqliteRow | undefined
): JournalLatestToolActivity | null {
  if (!row) {
    return null
  }
  const raw = boundedStoredJson(scope.examined(row), 'payload_json')
  if (typeof raw !== 'string') {
    return null
  }
  const item = scope.parse(raw) as Partial<AgentJournalRenderItem> | null
  if (!item || !item.body || typeof item.observedAt !== 'number') {
    return null
  }
  if (item.body.kind === 'tool-call') {
    return {
      kind: 'tool-call',
      name: item.body.name,
      input: item.body.input,
      state: item.body.state,
      observedAt: item.observedAt
    }
  }
  if (item.body.kind === 'diff') {
    return {
      kind: 'diff',
      path: item.body.path,
      observedAt: item.observedAt
    }
  }
  return null
}

export function readJournalDomainLatestToolActivity(
  scope: JournalSqlScope
): JournalLatestToolActivity | null {
  const runningRow = scope.db.prepare(UNSETTLED_TOOL_SQL).get(...scope.prefix) as
    | SqliteRow
    | undefined
  const running = decodeToolOrDiff(scope, runningRow)
  if (running) {
    return running
  }
  const latestRow = scope.db.prepare(LATEST_TOOL_OR_DIFF_SQL).get(...scope.prefix) as
    | SqliteRow
    | undefined
  return decodeToolOrDiff(scope, latestRow)
}
