// Schemas of the Pelago Direct tools that make Word and Excel files.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

const PATH_DESCRIPTION =
  'path, relative to the workspace or absolute inside an authorized Shared Deliverable Workspace. Folders are created as needed; an existing file is replaced.'

export const PELAGO_DIRECT_OFFICE_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'create_document',
    description:
      'Create a Word document (.docx) from Markdown. This is the way to make a Word file: no Python, shell command or other program is needed. Supports headings, bold, italic, bullet and numbered lists, check boxes (- [ ] item), tables, links, quotes, code, and a page break (a line with <!-- pagebreak -->). Reports page and word counts; check existing files with read_file instead of a script.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: `.docx ${PATH_DESCRIPTION}` },
        markdown: { type: 'string', description: 'The whole text of the document as Markdown.' },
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
    name: 'create_spreadsheet',
    description:
      'Create an Excel workbook (.xlsx) from rows of cells. This is the way to make an Excel table or spreadsheet: no Python, shell command or other program is needed. To turn a CSV into Excel, read it with read_file first and pass its rows. A cell that starts with "=" is a formula, for example "=SUM(B2:B9)" or "=SUMIF(A:A,D2,B:B)"; the answer reports calculated values and warns on empty/text references, and read_file checks formulas without a script.',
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
              rows: {
                type: 'array',
                description:
                  'Rows from top to bottom, each a list of cells, for example [["Shop","Sales"],["North",120.5],["Total","=SUM(B2:B2)"]]. Write amounts as numbers without quotes; write IDs, phone numbers and codes as text ("00123").',
                items: {
                  type: 'array',
                  items: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] }
                }
              },
              header: {
                type: 'boolean',
                description: 'The first row is a header: bold, and it stays visible (default true).'
              },
              number_formats: {
                type: 'array',
                description:
                  'Optional number format by column, for example [{"column":"B","format":"#,##0.00"}]; also 0, 0.0%, \u00a5#,##0.00.',
                items: {
                  type: 'object',
                  properties: { column: { type: 'string' }, format: { type: 'string' } },
                  required: ['column', 'format']
                }
              }
            },
            required: ['name', 'rows']
          }
        }
      },
      required: ['path', 'sheets']
    }
  }
]
