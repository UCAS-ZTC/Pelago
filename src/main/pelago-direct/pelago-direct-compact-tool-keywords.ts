// Words people and models use for a file type when they look for the tool that makes it. A search such as
// "spreadsheet xlsx excel create table" holds words no description has, so one of these is enough.
import { mergeOrderedRecord } from '../../shared/pelago-tools'
import { cardCompactKeywordEntries } from '../pelago-tools'

export const HANDWRITTEN_DIRECT_TOOL_KEYWORDS: Readonly<Record<string, readonly string[]>> = {}

const KEYWORDS_BY_TOOL: Readonly<Record<string, readonly string[]>> = mergeOrderedRecord({
  tableName: 'KEYWORDS_BY_TOOL',
  generated: cardCompactKeywordEntries(),
  handwritten: Object.entries(HANDWRITTEN_DIRECT_TOOL_KEYWORDS),
  insertBefore: { undo_file_change: 'create_document' }
})

/** `query` is in lower case. A Latin word must stand by itself: "password" does not ask for Word. */
export function matchesDirectToolKeyword(toolName: string, query: string): boolean {
  const keywords = Object.hasOwn(KEYWORDS_BY_TOOL, toolName) ? KEYWORDS_BY_TOOL[toolName]! : []
  return keywords.some((keyword) =>
    /^[a-z]+$/.test(keyword) ? query.split(/[^a-z]+/).includes(keyword) : query.includes(keyword)
  )
}
