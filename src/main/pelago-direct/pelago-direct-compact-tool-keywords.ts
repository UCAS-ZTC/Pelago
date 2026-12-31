// Words people and models use for a file type when they look for the tool that makes it. A search such as
// "spreadsheet xlsx excel create table" holds words no description has, so one of these is enough.
import { mergeOrderedRecord } from '../../shared/pelago-tools'
import { cardCompactKeywordEntries } from '../pelago-tools'

export const HANDWRITTEN_DIRECT_TOOL_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  undo_file_change: [
    'undo',
    'revert',
    'restore',
    'rollback',
    '\u64a4\u9500',
    '\u64a4\u56de',
    '\u6062\u590d',
    '\u8fd8\u539f',
    '\u56de\u9000'
  ],
  edit_document: [
    'word',
    'docx',
    'edit',
    'modify',
    'resize',
    '\u4fee\u6539\u6587\u6863',
    '\u6539\u6587\u6863',
    '\u6539\u56fe\u7247',
    '\u6587\u6863',
    '\u6587\u6a94'
  ],
  create_spreadsheet: [
    'excel',
    'xlsx',
    'xls',
    'openpyxl',
    'spreadsheet',
    'workbook',
    '\u8868\u683c',
    '\u7535\u5b50\u8868',
    '\u96fb\u5b50\u8868',
    '\u8a66\u7b97\u8868'
  ],
  edit_spreadsheet: [
    'excel',
    'xlsx',
    'xls',
    'openpyxl',
    'spreadsheet',
    'workbook',
    '\u8868\u683c',
    '\u7535\u5b50\u8868',
    '\u96fb\u5b50\u8868',
    '\u8a66\u7b97\u8868',
    '\u6539\u8868',
    '\u7f16\u8f91\u8868\u683c',
    '\u4fee\u6539\u8868\u683c'
  ],
  generate_presentation: [
    'powerpoint',
    'pptx',
    'ppt',
    'slides',
    '\u5e7b\u706f\u7247',
    '\u6f14\u793a\u6587\u7a3f',
    '\u7c21\u5831',
    '\u6295\u5f71\u7247'
  ],
  edit_presentation: [
    'powerpoint',
    'pptx',
    'ppt',
    'slides',
    '\u5e7b\u706f\u7247',
    '\u6f14\u793a\u6587\u7a3f',
    '\u7c21\u5831',
    '\u6295\u5f71\u7247',
    '\u6539\u5e7b\u706f\u7247',
    '\u4fee\u6539\u5e7b\u706f\u7247',
    '\u4fee\u6539ppt',
    '\u6539ppt'
  ]
}

const KEYWORDS_BY_TOOL: Readonly<Record<string, readonly string[]>> = mergeOrderedRecord({
  tableName: 'KEYWORDS_BY_TOOL',
  generated: cardCompactKeywordEntries(),
  handwritten: Object.entries(HANDWRITTEN_DIRECT_TOOL_KEYWORDS),
  insertBefore: { create_document: 'edit_document' }
})

/** `query` is in lower case. A Latin word must stand by itself: "password" does not ask for Word. */
export function matchesDirectToolKeyword(toolName: string, query: string): boolean {
  return (KEYWORDS_BY_TOOL[toolName] ?? []).some((keyword) =>
    /^[a-z]+$/.test(keyword) ? query.split(/[^a-z]+/).includes(keyword) : query.includes(keyword)
  )
}
