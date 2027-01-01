import { CREATE_SPREADSHEET_SHARED_CARD } from '../../../shared/pelago-tools/cards/create_spreadsheet'
import type { PelagoToolCard } from '../tool-card-types'
import {
  OFFICE_CREATE_PATH_DESCRIPTION,
  SPREADSHEET_EXAMPLE,
  SPREADSHEET_KEYWORDS
} from './shared-snippets'

export const CREATE_SPREADSHEET_CARD = {
  ...CREATE_SPREADSHEET_SHARED_CARD,
  group: 'office' as const,
  model: {
    description: `Create a finished Excel workbook (.xlsx) from rows of cells\u2014with merged title, frozen header, auto-filter, total rows, number/date formats, column widths, text wrapping, print setup, and native charts. No Python, shell command or other program is needed. To turn a CSV into Excel, read it with read_file first. A cell starting with "=" is a formula\u2014common Excel functions work; formulas and chart ranges ALWAYS use final Excel row numbers (e.g. with 1 title line, header is row 2 and first data row is row 3). Example sheet: ${SPREADSHEET_EXAMPLE}. Returns exact row numbers, filter/chart layout, calculated values, and ref warnings; check existing files with read_file instead of a script.`,
    compactDescription: `Create a finished Excel workbook (.xlsx); no Python or shell needed. Supports common Excel formulas, title (string/list), header, filter, total_rows, number_formats (numbers & dates like yyyy-mm-dd), column_widths, wrap_columns, and charts (column/bar/line/pie). Formulas & chart ranges use final Excel row numbers (1 title line -> header row 2, data starts row 3). Example: ${SPREADSHEET_EXAMPLE}.`,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: `.xlsx ${OFFICE_CREATE_PATH_DESCRIPTION}` },
        sheets: {
          type: 'array',
          description: 'The worksheets, at least one.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Sheet name, at most 31 characters.' },
              title: {
                anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                description:
                  'Optional merged title above the table (string with \\n or list of lines for title + subtitle). Shifts header/data rows down; formulas and chart ranges use final Excel row numbers (1 title line -> header row 2, first data row 3).'
              },
              rows: {
                type: 'array',
                description:
                  'Rows from top to bottom (header first unless header: false, then data, then optional totals). Write amounts as numbers without quotes; write IDs, phone numbers and codes as text ("00123").',
                items: {
                  type: 'array',
                  items: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] }
                }
              },
              header: {
                type: 'boolean',
                description:
                  'First row of "rows" is a header: bold, light fill, frozen (default true).'
              },
              filter: {
                type: 'boolean',
                description: 'Add auto-filter dropdowns on the header row, excluding total rows.'
              },
              total_rows: {
                type: 'integer',
                description:
                  'How many trailing rows are summary/total rows: bold with top border and excluded from auto-filter (default 0).'
              },
              number_formats: {
                type: 'array',
                description:
                  'Number or date format by column letter or header name, e.g. [{"column":"A","format":"yyyy-mm-dd"},{"column":"B","format":"\u00a5#,##0.00"}]. Supported: 0, 0.00, #,##0, #,##0.00, 0%, 0.0%, \u00a5#,##0.00, yyyy-mm-dd, yyyy\u5e74m\u6708d\u65e5, m/d. Date text like "2026-12-01" in a date-formatted column becomes a real Excel date.',
                items: {
                  type: 'object',
                  properties: { column: { type: 'string' }, format: { type: 'string' } },
                  required: ['column', 'format']
                }
              },
              column_widths: {
                type: 'array',
                description:
                  'Optional explicit column widths (4-120), e.g. [{"column":"A","width":14}]. Omitted columns auto-fit content.',
                items: {
                  type: 'object',
                  properties: { column: { type: 'string' }, width: { type: 'number' } },
                  required: ['column', 'width']
                }
              },
              wrap_columns: {
                type: 'array',
                description:
                  'Optional list of column letters or header names to wrap and top-align (for long text).',
                items: { type: 'string' }
              },
              charts: {
                type: 'array',
                description:
                  'Optional native Excel charts. Ranges use final Excel row numbers; place defaults to one blank column right of the table.',
                items: {
                  type: 'object',
                  properties: {
                    type: { type: 'string', enum: ['column', 'bar', 'line', 'pie'] },
                    title: { type: 'string', description: 'Chart title.' },
                    categories: {
                      type: 'string',
                      description: 'Category cell range, e.g. "A3:A33".'
                    },
                    series: {
                      type: 'array',
                      description: 'One or more numeric data series (1 series for pie).',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          values: {
                            type: 'string',
                            description: 'Numeric value range, e.g. "B3:B33".'
                          }
                        },
                        required: ['name', 'values']
                      }
                    },
                    place: {
                      type: 'string',
                      description: 'Optional top-left anchor cell, e.g. "M2".'
                    }
                  },
                  required: ['type', 'categories', 'series']
                }
              }
            },
            required: ['name', 'rows']
          }
        }
      },
      required: ['path', 'sheets']
    },
    searchKeywords: SPREADSHEET_KEYWORDS
  },
  descriptor: {
    accessKind: 'edit' as const,
    compactCategory: 'core' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: ['createexcel', 'createxlsx', 'createworkbook'] as const,
    noFuzzyTarget: true
  },
  cliTier: 'routine' as const,
  fromFile: { kind: 'json_array_or_field' as const, field: 'sheets' },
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
