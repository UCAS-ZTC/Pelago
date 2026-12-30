// Turns Markdown into a Word document (.docx) without any other program.
import type { Definition, Root, RootContent } from 'mdast'
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { remarkAutolinkLiteralProseBoundary } from '../../shared/remark-autolink-literal-prose-boundary'
import { analyzeDocxParts, estimatedDocxPageCount } from '../pelago-grounding/pelago-docx-metrics'
import type { OoxmlZipInputEntry } from '../pelago-presentations/pelago-ooxml-zip-writer'
import { DocxBodyWriter } from './pelago-docx-body'
import { collectMarkdownImageUrls, type DocxImageAsset } from './pelago-docx-image-codec'
import { takeImageSizes, type DocxImageSizes } from './pelago-docx-image-size'
import { parseDocxFrontmatter, type DocxLayoutOptions } from './pelago-docx-options'
import {
  buildDocxFooterXml,
  buildDocxHeaderXml,
  buildDocxSectPrXml,
  isChineseDominantText
} from './pelago-docx-page-xml'
import {
  buildDocxNumberingXml,
  DOCX_SETTINGS_XML,
  buildDocxStylesXml,
  WORD_NS
} from './pelago-docx-styles'
import {
  buildOfficePackage,
  OFFICE_REL_NS,
  OFFICE_XML_HEADER,
  OfficeInputError,
  type OfficeRelationship,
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
  images: number
  /** Name and size on the page of each picture. */
  placedImages: readonly string[]
  unusableLinks: number
  layout: DocxLayoutOptions
}

export type ParsedDocxMarkdown = {
  layout: DocxLayoutOptions
  root: Root
  definitions: Map<string, Definition>
  imageUrls: string[]
  imageSizes: DocxImageSizes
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

/** Validates length, parses optional top layout settings, and builds the Markdown AST + image list. */
export function parseDocxMarkdown(source: string): ParsedDocxMarkdown {
  if (source.length > MAX_MARKDOWN_CHARS) {
    throw new OfficeInputError(
      `The text has ${source.length} characters; one document takes ${MAX_MARKDOWN_CHARS}. Split it into several files.`
    )
  }
  const { layout, body } = parseDocxFrontmatter(source)
  const root = markdown.parse(body)
  // The one transformer corrects the tree in place.
  markdown.runSync(root, body)
  const definitions = new Map<string, Definition>()
  collectDefinitions(root.children, definitions)
  const imageUrls = collectMarkdownImageUrls(root.children, definitions)
  return { layout, root, definitions, imageUrls, imageSizes: takeImageSizes(root) }
}

export function buildDocxFromMarkdown(
  source: string,
  options: {
    title?: string
    now?: Date
    images?: ReadonlyMap<string, DocxImageAsset>
    parsed?: ParsedDocxMarkdown
  } = {}
): DocxResult {
  const { layout, root, definitions, imageSizes } = options.parsed ?? parseDocxMarkdown(source)
  const body = new DocxBodyWriter(definitions, {
    contentWidth: layout.contentWidthTwips,
    contentHeight: layout.contentHeightTwips,
    resetFirstLineIndent: layout.firstLineIndentChars > 0,
    images: options.images,
    imageSizes
  })
  const title = options.title?.trim()
  const first = root.children[0]
  const firstHeading = first?.type === 'heading' && first.depth === 1 ? nodeText(first).trim() : ''
  const titleXml =
    title && title !== firstHeading ? body.paragraph('Title', body.inline.text(title)) : ''
  const bodyXml = titleXml + body.blocks(root.children)

  const headerRelId = layout.header ? 'rIdHeader1' : undefined
  const hasFooterPart = Boolean(layout.footer) || layout.pageNumbers
  const footerRelId = hasFooterPart ? 'rIdFooter1' : undefined
  const sectPrXml = buildDocxSectPrXml(layout, { headerRelId, footerRelId })
  const documentXml =
    `${OFFICE_XML_HEADER}<w:document xmlns:w="${WORD_NS}" xmlns:r="${OFFICE_REL_NS}" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"><w:body>` +
    `${bodyXml || '<w:p/>'}${sectPrXml}</w:body></w:document>`

  const contentTypes: [string, string][] = [
    ['/word/document.xml', `${WORD_TYPE}.document.main+xml`],
    ['/word/styles.xml', `${WORD_TYPE}.styles+xml`],
    ['/word/numbering.xml', `${WORD_TYPE}.numbering+xml`],
    ['/word/settings.xml', `${WORD_TYPE}.settings+xml`]
  ]
  const relationships: OfficeRelationship[] = [
    { id: 'rIdStyles', type: `${OFFICE_REL_NS}/styles`, target: 'styles.xml' },
    { id: 'rIdNumbering', type: `${OFFICE_REL_NS}/numbering`, target: 'numbering.xml' },
    { id: 'rIdSettings', type: `${OFFICE_REL_NS}/settings`, target: 'settings.xml' }
  ]
  const extraParts: OoxmlZipInputEntry[] = []
  if (layout.header && headerRelId) {
    contentTypes.push(['/word/header1.xml', `${WORD_TYPE}.header+xml`])
    relationships.push({ id: headerRelId, type: `${OFFICE_REL_NS}/header`, target: 'header1.xml' })
    extraParts.push({
      path: 'word/header1.xml',
      data: buildDocxHeaderXml(WORD_NS, OFFICE_REL_NS, layout.header)
    })
  }
  const stylesXml = buildDocxStylesXml(layout, body.hasCaption)
  if (hasFooterPart && footerRelId) {
    const sampleText = body.inline.plainText.trim() || `${layout.header ?? ''} ${layout.footer ?? ''}`
    const estimatedPages = layout.pageNumbers
      ? estimatedDocxPageCount(analyzeDocxParts({ docXml: documentXml, stylesXml, appXml: null }).pages)
      : 1
    contentTypes.push(['/word/footer1.xml', `${WORD_TYPE}.footer+xml`])
    relationships.push({ id: footerRelId, type: `${OFFICE_REL_NS}/footer`, target: 'footer1.xml' })
    extraParts.push({
      path: 'word/footer1.xml',
      data: buildDocxFooterXml(WORD_NS, OFFICE_REL_NS, {
        footer: layout.footer,
        pageNumbers: layout.pageNumbers,
        isChinese: isChineseDominantText(sampleText),
        estimatedPages
      })
    })
  }
  relationships.push(...body.inline.relationships)

  const mediaExts = new Set<'png' | 'jpeg'>()
  for (const media of body.mediaParts) {
    mediaExts.add(media.ext)
    extraParts.push({ path: media.path, data: media.bytes, compress: false })
  }
  const defaultContentTypes: [string, string][] = []
  if (mediaExts.has('png')) {
    defaultContentTypes.push(['png', 'image/png'])
  }
  if (mediaExts.has('jpeg')) {
    defaultContentTypes.push(['jpeg', 'image/jpeg'])
  }

  const bytes = buildOfficePackage({
    mainPart: 'word/document.xml',
    title: title || firstHeading || undefined,
    now: options.now,
    contentTypes,
    defaultContentTypes,
    parts: [
      { path: 'word/document.xml', data: documentXml },
      { path: 'word/_rels/document.xml.rels', data: officeRelationships(relationships) },
      { path: 'word/styles.xml', data: stylesXml },
      { path: 'word/numbering.xml', data: buildDocxNumberingXml(body.numberedLists) },
      { path: 'word/settings.xml', data: DOCX_SETTINGS_XML },
      ...extraParts
    ]
  })
  return {
    bytes,
    plainText: body.inline.plainText,
    headings: body.headings,
    tables: body.tables,
    images: body.images,
    placedImages: body.placedImages,
    unusableLinks: body.inline.unusableLinks,
    layout
  }
}
