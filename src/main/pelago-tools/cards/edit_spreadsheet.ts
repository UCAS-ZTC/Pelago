import { EDIT_SPREADSHEET_SHARED_CARD } from '../../../shared/pelago-tools/cards/edit_spreadsheet'
import type { PelagoToolCard } from '../tool-card-types'
import {
  EDIT_SPREADSHEET_EXAMPLE,
  OFFICE_EDIT_EXISTING_PATH_SUFFIX,
  SPREADSHEET_KEYWORDS
} from './shared-snippets'

export const EDIT_SPREADSHEET_CARD = {
  ...EDIT_SPREADSHEET_SHARED_CARD,
  group: 'office' as const,
  model: {
    description: `Edit an existing Excel workbook (.xlsx) in place or save as a copy\u2014no Python or shell needed. Preserves untouched styles, fonts, images, charts, hidden sheets, comments, merges, filters, and frozen panes byte-for-byte. Applies changes in order: cell/range edits, insert_rows, append_rows (before total row), delete_rows, insert_column, delete_column, rename_sheet, add_sheet, number_format, column_width, and title. Automatically shifts formulas, shared formulas, merges, filters, conditional formatting, data validations, hyperlinks, comments, definedNames, tables, chart ranges, and drawing anchors; recalculates formulas and refreshes chart caches. Refuses deletions that would cause #REF! unless allow_ref_errors is true. Example changes: ${EDIT_SPREADSHEET_EXAMPLE}.`,
    compactDescription:
      'Edit an existing Excel workbook (.xlsx) in place or with save_as; no Python or shell needed. Preserves untouched styles, charts, images, comments, filters, and frozen panes byte-for-byte. Ordered changes: cell, range, insert_rows, append_rows (before total row), delete_rows, insert_column, delete_column, rename_sheet, add_sheet, number_format, column_width, title. Formulas, totals, filters and charts move along. Example changes: [{"sheet":"Days","append_rows":[["2026-12-30",5,"=B9*2"]]},{"insert_column":"F","header":"Note","values":["ok"]},{"cell":"B5","value":12},{"delete_rows":[6]}].',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: `Existing .xlsx file path ${OFFICE_EDIT_EXISTING_PATH_SUFFIX}`
        },
        save_as: {
          type: 'string',
          description: 'Optional new .xlsx path to save the edited copy without modifying the original.'
        },
        allow_ref_errors: {
          type: 'boolean',
          description:
            'Set true to allow row/column deletions that turn referenced formulas into #REF!.'
        },
        changes: {
          type: 'array',
          description:
            'Ordered list of edits. Each item is one of: {"sheet"?, "cell":"C5", "value":val|"=formula"|null}, {"sheet"?, "range":"A5", "values":[[...]]}, {"sheet"?, "insert_rows":5, "count"?, "values"?}, {"sheet"?, "append_rows":[[...]]}, {"sheet"?, "delete_rows":[5,6], "allow_ref_errors"?}, {"sheet"?, "insert_column":"D", "header"?, "values"?, "width"?}, {"sheet"?, "delete_column":"D", "allow_ref_errors"?}, {"rename_sheet":"Old", "to":"New"}, {"add_sheet":{...}}, {"sheet"?, "number_format":{"column"|"range":..., "format":...}}, {"sheet"?, "column_width":{"column":"D", "width":20}}, {"sheet"?, "title":"..."}. Omit "sheet" when the workbook has only one sheet.',
          items: { type: 'object' }
        }
      },
      required: ['path', 'changes']
    },
    searchKeywords: [
      ...SPREADSHEET_KEYWORDS,
      '\u6539\u8868',
      '\u7f16\u8f91\u8868\u683c',
      '\u4fee\u6539\u8868\u683c'
    ] as const
  },
  descriptor: {
    accessKind: 'edit' as const,
    compactCategory: 'core' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [
      'editexcel',
      'editxlsx',
      'editworkbook',
      'modifyexcel',
      'modifyspreadsheet',
      'updatespreadsheet',
      'updateexcel'
    ] as const,
    noFuzzyTarget: true
  },
  cliTier: 'routine' as const,
  fromFile: {
    kind: 'json_array_or_field' as const,
    field: 'changes',
    copyTrueBoolField: 'allow_ref_errors'
  },
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolSpreadsheet' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
