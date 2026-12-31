import { EDIT_DOCUMENT_SHARED_CARD } from '../../../shared/pelago-tools/cards/edit_document'
import type { PelagoToolCard } from '../tool-card-types'
import { OFFICE_EDIT_EXISTING_PATH_SUFFIX } from './shared-snippets'

export const EDIT_DOCUMENT_CARD = {
  ...EDIT_DOCUMENT_SHARED_CARD,
  group: 'office' as const,
  model: {
    description:
      'Edit an existing Word document (.docx) in place or save to save_as while preserving untouched styles, headers, images, comments, and formatting byte-for-byte\u2014no Python or shell command is needed. Validates all changes before writing once. Supports an ordered array of changes: 1) {"replace":"old","with":"new","all":true?} (cross-run matching in body/tables/headers/footers; inherits first-char style; **bold** allowed in "with"); 2) {"delete":"unique text"} (deletes the containing paragraph or table row); 3) {"insert_after":"unique text"|"start"|"end","markdown":"..."} (paragraphs, headings, lists, tables, images); 4) {"picture":1|"name/alt","width":"7cm"|"height":"5cm"} (proportional resize), {"picture":1,"replace_with":"local.jpg"}, or {"picture":1,"delete":true}; 5) {"layout":{font_size,line_spacing,space_after,first_line_indent,align,heading_align,margins,page,header,footer,page_numbers}} (applies to direct-formatted body paragraphs without shrinking headings). Read the file with read_file first to see picture numbers, sizes, and exact wording.',
    compactDescription:
      'Edit an existing Word document (.docx) in place or save to save_as while preserving untouched parts byte-for-byte; no Python or shell needed. Pass path and an ordered changes array: {"replace":"old","with":"new","all":true?} (cross-run, **bold** allowed), {"delete":"unique text"} (paragraph/table row), {"insert_after":"unique text"|"start"|"end","markdown":"..."}, {"picture":1|"name/alt","width":"7cm"|"height":"5cm"|"replace_with":"img.jpg"|"delete":true}, {"layout":{font_size,line_spacing,space_after,first_line_indent,align,heading_align,margins,page,header,footer,page_numbers}}. Check picture numbers with read_file first.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: `Existing .docx file path ${OFFICE_EDIT_EXISTING_PATH_SUFFIX}`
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
                description:
                  'Unique text identifying paragraph/table row to delete, or true when paired with "picture".'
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
              replace_with: {
                type: 'string',
                description: 'Local PNG/JPG path to replace the picture.'
              },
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
    },
    searchKeywords: [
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
    names: ['editdocx', 'editword', 'editworddocument', 'modifydocx', 'modifyword'] as const,
    noFuzzyTarget: true
  },
  cliTier: 'routine' as const,
  fromFile: { kind: 'json_array_or_field' as const, field: 'changes' },
  delegationActivity: {
    kind: 'with_file' as const,
    copyKey: 'toolDocEdit' as const,
    fileCopyKey: 'toolDocEditFile' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
