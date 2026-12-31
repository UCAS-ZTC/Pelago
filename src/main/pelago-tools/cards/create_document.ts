import { CREATE_DOCUMENT_SHARED_CARD } from '../../../shared/pelago-tools/cards/create_document'
import type { PelagoToolCard } from '../tool-card-types'

const PATH_DESCRIPTION =
  'path, relative to the workspace or absolute inside an authorized Shared Deliverable Workspace, an owner-named file, or a new file inside an owner-named folder. Folders are created as needed; an existing file is replaced (other non-forbidden paths ask the owner once).'

const DOCUMENT_EXAMPLE =
  '---\\nfont_size: 12\\nline_spacing: 1.5\\nspace_after: 6\\nmargins: 2.5\\npage_numbers: true\\n---\\n# Title\\n\\nBody text.'

export const CREATE_DOCUMENT_CARD = {
  ...CREATE_DOCUMENT_SHARED_CARD,
  group: 'office' as const,
  model: {
    description: `Create a Word document (.docx) from Markdown\u2014no Python, shell command or other program is needed. Supports headings, bold, italic, lists, check boxes (- [ ] item), tables, links, quotes, code, local PNG/JPG images (![caption](path), or ![caption](path){width=8cm}; at most half a page high by themselves; a phone photo is turned upright and made smaller for you), page breaks (<!-- pagebreak -->), and optional layout settings in a leading --- block (font_size pt 8-36, line_spacing 1-3, space_after pt 0-72, first_line_indent chars 0-8, align left|center|right|justify, heading_align left|center, margins cm 0.5-6, page A4|Letter portrait|landscape, header, footer, page_numbers true|false). Example: ${DOCUMENT_EXAMPLE} To change only layout, add or update the top settings on the same Markdown and write again\u2014the wording stays unchanged. Reports actual layout, page estimate, page fill ratio, and word counts; check existing files with read_file instead of a script.`,
    compactDescription:
      'Create a Word document (.docx) from Markdown; no Python or shell needed. Supports local PNG/JPG images (![caption](path) or ![caption](path){width=8cm}; a phone photo is turned upright and made smaller for you), <!-- pagebreak -->, and a top --- layout block (font_size pt, line_spacing, space_after pt, first_line_indent chars, align, heading_align, margins cm, page A4|Letter portrait|landscape, header, footer, page_numbers). Example: ---\\nfont_size: 12\\nline_spacing: 1.5\\nspace_after: 6\\n---\\n# Title. To change only layout, rewrite the same Markdown with updated settings\u2014the wording stays unchanged.',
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
    },
    searchKeywords: ['word', 'docx', '\u6587\u6863', '\u6587\u6a94', '\u6587\u4ef6\u6a94'] as const
  },
  descriptor: {
    accessKind: 'edit' as const,
    compactCategory: 'core' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: ['createdocx', 'createword', 'createworddocument'] as const,
    noFuzzyTarget: true
  },
  cliTier: 'routine' as const,
  fromFile: { kind: 'raw_text' as const, field: 'markdown' },
  delegationActivity: {
    kind: 'with_file' as const,
    copyKey: 'toolDocWrite' as const,
    fileCopyKey: 'toolDocWriteFile' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
