// Turns Markdown into a Word document (.docx) without any other program.
import type { Definition, RootContent } from 'mdast'
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { remarkAutolinkLiteralProseBoundary } from '../../shared/remark-autolink-literal-prose-boundary'
import { DocxBodyWriter } from './pelago-docx-body'
import {
  buildDocxNumberingXml,
  DOCX_SETTINGS_XML,
  DOCX_STYLES_XML,
  WORD_NS
} from './pelago-docx-styles'
import {
  buildOfficePackage,
  OFFICE_REL_NS,
  OFFICE_XML_HEADER,
  OfficeInputError,
  officeRelationships
} from './pelago-office-xml'

const MAX_MARKDOWN_CHARS = 200_000
const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml'

// One "~" stays text: in Chinese it writes a range, as in 3~5.
const markdown = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(remarkCjkFriendly)
  .use(remarkAutolinkLiteralProseBoundary)

export type DocxResult = {
  bytes: Buffer
  plainText: string
  headings: number
  tables: number
  unusableLinks: number
}

function nodeText(node: RootContent): string {
  return 'value' in node
    ? node.value
    : 'children' in node
      ? node.children.map(nodeText).join('')
      : ''
}

function collectDefinitions(nodes: readonly RootContent[], into: Map<string, Definition>): void {
  for (const node of nodes) {
    if (node.type === 'definition' && !into.has(node.identifier)) {
      into.set(node.identifier, node)
    } else if ('children' in node) {
      collectDefinitions(node.children, into)
    }
  }
}

export function buildDocxFromMarkdown(
  source: string,
  options: { title?: string; now?: Date } = {}
): DocxResult {
  if (source.length > MAX_MARKDOWN_CHARS) {
    throw new OfficeInputError(
      `The text has ${source.length} characters; one document takes ${MAX_MARKDOWN_CHARS}. Split it into several files.`
    )
  }
  const root = markdown.parse(source)
  // The one transformer corrects the tree in place.
  markdown.runSync(root, source)
  const definitions = new Map<string, Definition>()
  collectDefinitions(root.children, definitions)
  const body = new DocxBodyWriter(definitions)
  const title = options.title?.trim()
  const first = root.children[0]
  const firstHeading = first?.type === 'heading' && first.depth === 1 ? nodeText(first).trim() : ''
  const titleXml =
    title && title !== firstHeading ? body.paragraph('Title', body.inline.text(title)) : ''
  const bodyXml = titleXml + body.blocks(root.children)
  const documentXml =
    `${OFFICE_XML_HEADER}<w:document xmlns:w="${WORD_NS}" xmlns:r="${OFFICE_REL_NS}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"><w:body>` +
    `${bodyXml || '<w:p/>'}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`
  const bytes = buildOfficePackage({
    mainPart: 'word/document.xml',
    title: title || firstHeading || undefined,
    now: options.now,
    contentTypes: [
      ['/word/document.xml', `${WORD_TYPE}.document.main+xml`],
      ['/word/styles.xml', `${WORD_TYPE}.styles+xml`],
      ['/word/numbering.xml', `${WORD_TYPE}.numbering+xml`],
      ['/word/settings.xml', `${WORD_TYPE}.settings+xml`]
    ],
    parts: [
      { path: 'word/document.xml', data: documentXml },
      {
        path: 'word/_rels/document.xml.rels',
        data: officeRelationships([
          { id: 'rIdStyles', type: `${OFFICE_REL_NS}/styles`, target: 'styles.xml' },
          { id: 'rIdNumbering', type: `${OFFICE_REL_NS}/numbering`, target: 'numbering.xml' },
          { id: 'rIdSettings', type: `${OFFICE_REL_NS}/settings`, target: 'settings.xml' },
          ...body.inline.relationships
        ])
      },
      { path: 'word/styles.xml', data: DOCX_STYLES_XML },
      { path: 'word/numbering.xml', data: buildDocxNumberingXml(body.numberedLists) },
      { path: 'word/settings.xml', data: DOCX_SETTINGS_XML }
    ]
  })
  return {
    bytes,
    plainText: body.inline.plainText,
    headings: body.headings,
    tables: body.tables,
    unusableLinks: body.inline.unusableLinks
  }
}
