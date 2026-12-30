// Schemas of the Pelago Direct tools that make Word and Excel files.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

const PATH_DESCRIPTION =
  'path, relative to the workspace or absolute inside an authorized Shared Deliverable Workspace, an owner-named file, or a new file inside an owner-named folder. Folders are created as needed; an existing file is replaced (other non-forbidden paths ask the owner once).'

const DOCUMENT_EXAMPLE =
  '---\\nfont_size: 12\\nline_spacing: 1.5\\nspace_after: 6\\nmargins: 2.5\\npage_numbers: true\\n---\\n# Title\\n\\nBody text.'

const SPREADSHEET_EXAMPLE =
  '{"name":"Sales","title":"Dec Daily Sales","rows":[["Date","Revenue"],["2026-12-01",1200],["2026-12-02",1500],["Total","=SUM(B3:B4)"]],"filter":true,"total_rows":1,"number_formats":[{"column":"A","format":"yyyy-mm-dd"},{"column":"B","format":"#,##0.00"}],"charts":[{"type":"line","title":"Trend","categories":"A3:A4","series":[{"name":"Revenue","values":"B3:B4"}]}]}'

export const PELAGO_DIRECT_OFFICE_TOOL_NAMES = [
  'create_document',
  'edit_document',
  'create_spreadsheet',
  'edit_spreadsheet'
] as const

const EDIT_SPREADSHEET_EXAMPLE =
  '[{"insert_column":"D","header":"Note","values":["By bag"]},{"append_rows":[["2026-12-30",1200,10,"New"]]},{"cell":"B5","value":1350}]'

export const PELAGO_DIRECT_OFFICE_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'create_document',
    description:
      `Create a Word document (.docx) from Markdown—no Python, shell command or other program is needed. Supports headings, bold, italic, lists, check boxes (- [ ] item), tables, links, quotes, code, local PNG/JPG images (![caption](path), or ![caption](path){width=8cm}; at most half a page high by themselves; a phone photo is turned upright and made smaller for you), page breaks (<!-- pagebreak -->), and optional layout settings in a leading --- block (font_size pt 8-36, line_spacing 1-3, space_after pt 0-72, first_line_indent chars 0-8, align left|center|right|justify, heading_align left|center, margins cm 0.5-6, page A4|Letter portrait|landscape, header, footer, page_numbers true|false). Example: ${DOCUMENT_EXAMPLE} To change only layout, add or update the top settings on the same Markdown and write again—the wording stays unchanged. Reports actual layout, page estimate, page fill ratio, and word counts; check existing files with read_file instead of a script.`,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: `.docx ${PATH_DESCRIPTION}` },
        markdown: {
          type: 'string',
          description:
            'The whole text of the document as Markdown, optionally starting with a --- layout block. Local PNG/JPG images use ![caption](path) or ![caption](path){width=8cm}.'
        },
        title: {
          type: 'string',
          description:
            'Optional title, shown centered above the text. Leave it out when the text starts with its own "# " heading.'
        }
      },
      required: ['path', 'markdown']
    }
  },
  {
    name: 'edit_document',
    description:
      'Edit an existing Word document (.docx) in place or save to save_as while preserving untouched styles, headers, images, comments, and formatting byte-for-byte—no Python or shell command is needed. Validates all changes before writing once. Supports an ordered array of changes: 1) {"replace":"old","with":"new","all":true?} (cross-run matching in body/tables/headers/footers; inherits first-char style; **bold** allowed in "with"); 2) {"delete":"unique text"} (deletes the containing paragraph or table row); 3) {"insert_after":"unique text"|"start"|"end","markdown":"..."} (paragraphs, headings, lists, tables, images); 4) {"picture":1|"name/alt","width":"7cm"|"height":"5cm"} (proportional resize), {"picture":1,"replace_with":"local.jpg"}, or {"picture":1,"delete":true}; 5) {"layout":{font_size,line_spacing,space_after,first_line_indent,align,heading_align,margins,page,header,footer,page_numbers}} (applies to direct-formatted body paragraphs without shrinking headings). Read the file with read_file first to see picture numbers, sizes, and exact wording.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Existing .docx file path (workspace-relative, authorized folder, or any file the owner named in this chat—editable in place with automatic backup).'
        },
        changes: {
          type: 'array',
          description: 'Ordered list of edit objects applied atomically.',
          items: {
            type: 'object',
            properties: {
              replace: { type: 'string', description: 'Exact text to find across runs.' },
              with: { type: 'string', description: 'Replacement text (**bold** supported).' },
              all: { type: 'boolean', description: 'Replace every match when true.' },
              delete: {
                anyOf: [{ type: 'string' }, { type: 'boolean' }],
                description: 'Unique text identifying paragraph/table row to delete, or true when paired with "picture".'
              },
              insert_after: {
                type: 'string',
                description: 'Unique paragraph text, "start", or "end".'
              },
              markdown: { type: 'string', description: 'Markdown content to insert.' },
              picture: {
                anyOf: [{ type: 'integer' }, { type: 'string' }],
                description: '1-based picture number from read_file, or filename/alt text.'
              },
              width: { type: 'string', description: 'New picture width with unit, e.g. "7cm".' },
              height: { type: 'string', description: 'New picture height with unit, e.g. "5cm".' },
              replace_with: { type: 'string', description: 'Local PNG/JPG path to replace the picture.' },
              layout: {
                type: 'object',
                description:
                  'Layout settings (same names as create_document --- block: font_size, line_spacing, space_after, first_line_indent, align, heading_align, margins, page, header, footer, page_numbers).'
              }
            }
          }
        },
        save_as: {
          type: 'string',
          description: 'Optional output .docx path; omit to update "path" in place.'
        }
      },
      required: ['path', 'changes']
    }
  },
  {
    name: 'create_spreadsheet',
    description:
      `Create a finished Excel workbook (.xlsx) from rows of cells—with merged title, frozen header, auto-filter, total rows, number/date formats, column widths, text wrapping, print setup, and native charts. No Python, shell command or other program is needed. To turn a CSV into Excel, read it with read_file first. A cell starting with "=" is a formula—common Excel functions work; formulas and chart ranges ALWAYS use final Excel row numbers (e.g. with 1 title line, header is row 2 and first data row is row 3). Example sheet: ${SPREADSHEET_EXAMPLE}. Returns exact row numbers, filter/chart layout, calculated values, and ref warnings; check existing files with read_file instead of a script.`,
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: `.xlsx ${PATH_DESCRIPTION}` },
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
                description: 'First row of "rows" is a header: bold, light fill, frozen (default true).'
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
                description: 'Optional list of column letters or header names to wrap and top-align (for long text).',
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
                    categories: { type: 'string', description: 'Category cell range, e.g. "A3:A33".' },
                    series: {
                      type: 'array',
                      description: 'One or more numeric data series (1 series for pie).',
                      items: {
                        type: 'object',
                        properties: {
                          name: { type: 'string' },
                          values: { type: 'string', description: 'Numeric value range, e.g. "B3:B33".' }
                        },
                        required: ['name', 'values']
                      }
                    },
                    place: { type: 'string', description: 'Optional top-left anchor cell, e.g. "M2".' }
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
    }
  },
  {
    name: 'edit_spreadsheet',
    description:
      `Edit an existing Excel workbook (.xlsx) in place or save as a copy—no Python or shell needed. Preserves untouched styles, fonts, images, charts, hidden sheets, comments, merges, filters, and frozen panes byte-for-byte. Applies changes in order: cell/range edits, insert_rows, append_rows (before total row), delete_rows, insert_column, delete_column, rename_sheet, add_sheet, number_format, column_width, and title. Automatically shifts formulas, shared formulas, merges, filters, conditional formatting, data validations, hyperlinks, comments, definedNames, tables, chart ranges, and drawing anchors; recalculates formulas and refreshes chart caches. Refuses deletions that would cause #REF! unless allow_ref_errors is true. Example changes: ${EDIT_SPREADSHEET_EXAMPLE}.`,
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Existing .xlsx file path (workspace-relative, authorized folder, or any file the owner named in this chat—editable in place with automatic backup).'
        },
        save_as: {
          type: 'string',
          description: 'Optional new .xlsx path to save the edited copy without modifying the original.'
        },
        allow_ref_errors: {
          type: 'boolean',
          description: 'Set true to allow row/column deletions that turn referenced formulas into #REF!.'
        },
        changes: {
          type: 'array',
          description:
            'Ordered list of edits. Each item is one of: {"sheet"?, "cell":"C5", "value":val|"=formula"|null}, {"sheet"?, "range":"A5", "values":[[...]]}, {"sheet"?, "insert_rows":5, "count"?, "values"?}, {"sheet"?, "append_rows":[[...]]}, {"sheet"?, "delete_rows":[5,6], "allow_ref_errors"?}, {"sheet"?, "insert_column":"D", "header"?, "values"?, "width"?}, {"sheet"?, "delete_column":"D", "allow_ref_errors"?}, {"rename_sheet":"Old", "to":"New"}, {"add_sheet":{...}}, {"sheet"?, "number_format":{"column"|"range":..., "format":...}}, {"sheet"?, "column_width":{"column":"D", "width":20}}, {"sheet"?, "title":"..."}. Omit "sheet" when the workbook has only one sheet.',
          items: { type: 'object' }
        }
      },
      required: ['path', 'changes']
    }
  }
]
