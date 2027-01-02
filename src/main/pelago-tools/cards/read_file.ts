import { READ_FILE_SHARED_CARD } from '../../../shared/pelago-tools/cards/read_file'
import type { PelagoToolCard } from '../tool-card-types'

export const READ_FILE_CARD = {
  ...READ_FILE_SHARED_CARD,
  group: 'core' as const,
  model: {
    description:
      'Read a text, document, or image file (including PNG/JPG/GIF/WebP pictures with size and orientation, PDF with automatic Vision OCR for scanned pages, DOCX, XLSX, PPTX, CSV/TSV) inside the workspace, an authorized project/attachment, or any folder/file the owner named in this chat. DOCX reports page/word/structure counts (pass exact_pages: true on Windows with Word installed for the real paginated page count) and XLSX reports cell addresses, formulas, values, and formats\u2014read the file directly to check page counts, formulas, or image size, no script needed. Long documents automatically include a Document Map (TOC/pages/worksheets) and support targeted slicing via start_page/end_page, sheet_name, start_line/end_line, or outline_only.',
    compactDescription:
      'Read a file, a document (Word, Excel, PowerPoint, PDF) or an image (PNG/JPG/GIF/WebP with size; supports start_line/end_line, hashline: true for LINE#HASH anchors, start_page/end_page, sheet_name, outline_only, and exact_pages: true for local Word .docx page count).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Path in the workspace, an authorized project, attachment or owner-named place. "chat:list", "chat:find <words>": record of your chats.'
        },
        start_line: { type: 'integer', description: '1-based inclusive start line.' },
        end_line: { type: 'integer', description: '1-based inclusive end line.' },
        start_page: {
          type: 'integer',
          description: 'Optional 1-based inclusive start page (PDF) or slide (PPTX).'
        },
        end_page: {
          type: 'integer',
          description: 'Optional 1-based inclusive end page (PDF) or slide (PPTX).'
        },
        sheet_name: {
          type: 'string',
          description: 'Optional worksheet name filter for Excel (.xlsx) workbooks.'
        },
        outline_only: {
          type: 'boolean',
          description:
            'When true, return only the lightweight Document Map (TOC, page count, headings, or sheet dimensions) without full body text.'
        },
        exact_pages: {
          type: 'boolean',
          description:
            'For Word (.docx) files on Windows with Microsoft Word installed, ask local Word hidden and read-only for the exact page count instead of the estimate.'
        },
        hashline: {
          type: 'boolean',
          description:
            'When true, prefix each line with a compact content anchor "LINE#HASH| content" (e.g. "42#a7| const x = 1") for edit_file hashline_edits.'
        }
      },
      required: ['path']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'strict_read_only' as const,
    compactCategory: 'core' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: ['read', 'viewfile', 'openfile', 'getfile', 'showfile', 'cat'] as const,
    noFuzzyTarget: false
  },
  cliTier: { command: 'bot doc read', tier: 'view' as const },
  fromFile: null,
  delegationActivity: {
    kind: 'with_file' as const,
    copyKey: 'toolReadGeneric' as const,
    fileCopyKey: 'toolReadFile' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
