// Writes the blocks of a Markdown tree as Word paragraphs, lists, images and tables.
import type { Definition, List, ListItem, PhrasingContent, RootContent, Table } from 'mdast'
import {
  DocxImageRegistry,
  type DocxImageAsset,
  type DocxMediaPart
} from './pelago-docx-image-codec'
import type { DocxImageSizes } from './pelago-docx-image-size'
import { docxCheckBox, DocxInlineWriter, stripFormattingTags } from './pelago-docx-inline'
import { BULLET_NUM_ID, LIST_INDENT, MAX_LIST_LEVEL, type NumberedList } from './pelago-docx-styles'
import { OfficeInputError, textDisplayWidth } from './pelago-office-xml'

const MAX_TABLE_COLUMNS = 63
/** A4 with margins of 2.54 cm, in twentieths of a point. */
const TEXT_WIDTH = 9_026
const DEFAULT_CONTENT_HEIGHT = 13_958
const PAGE_BREAK_HTML_RE =
  /^\s*<!--\s*page-?\s?break\s*-->\s*$|(?:page-)?break-(?:after|before)\s*:\s*(?:always|page)/i
const PAGE_BREAK_TEXT_RE = /^(?:\\pagebreak|\\newpage|\[pagebreak\])$/i

type BlockPlace = { quote: boolean; indent: number; listLevel: number }

export type { DocxMediaPart }

export type DocxBodyOptions = {
  contentWidth?: number
  contentHeight?: number
  resetFirstLineIndent?: boolean
  images?: ReadonlyMap<string, DocxImageAsset>
  imageSizes?: DocxImageSizes
}

const TOP: BlockPlace = { quote: false, indent: 0, listLevel: -1 }

export class DocxBodyWriter {
  headings = 0
  tables = 0
  hasCaption = false
  readonly numberedLists: NumberedList[] = []
  readonly inline: DocxInlineWriter
  private readonly definitions: ReadonlyMap<string, Definition>
  private readonly contentWidth: number
  private readonly resetFirstLineIndent: boolean
  private readonly imageRegistry: DocxImageRegistry
  private readonly imageSizes: DocxImageSizes | undefined
  private pageBreakPending = false

  constructor(definitions: ReadonlyMap<string, Definition>, options: DocxBodyOptions = {}) {
    this.definitions = definitions
    this.contentWidth = options.contentWidth ?? TEXT_WIDTH
    this.resetFirstLineIndent = options.resetFirstLineIndent === true
    this.inline = new DocxInlineWriter(definitions, (url, alt, node) =>
      this.imageRegistry.renderRun(url, alt, Math.floor(this.contentWidth * 0.45), options.imageSizes?.get(node))
    )
    this.imageSizes = options.imageSizes
    this.imageRegistry = new DocxImageRegistry(
      options.images,
      this.inline.relationships,
      options.contentHeight ?? DEFAULT_CONTENT_HEIGHT
    )
  }

  get images(): number {
    return this.imageRegistry.count
  }

  get placedImages(): readonly string[] {
    return this.imageRegistry.placed
  }

  get mediaParts(): readonly DocxMediaPart[] {
    return this.imageRegistry.mediaParts
  }

  blocks(nodes: readonly RootContent[], place: BlockPlace = TOP): string {
    return nodes.map((node) => this.block(node, place)).join('')
  }

  /** `after` holds properties the schema wants behind the numbering, in its order. */
  paragraph(style: string, runs: string, numbering = '', after = ''): string {
    const pageBreak = this.pageBreakPending ? '<w:pageBreakBefore/>' : ''
    this.pageBreakPending = false
    this.inline.plainText += '\n'
    return `<w:p><w:pPr><w:pStyle w:val="${style}"/>${pageBreak}${numbering}${after}</w:pPr>${runs}</w:p>`
  }

  private block(node: RootContent, place: BlockPlace): string {
    switch (node.type) {
      case 'heading':
        this.headings += 1
        return this.paragraph(
          `Heading${Math.min(node.depth, 4)}`,
          this.inline.render(node.children)
        )
      case 'paragraph': {
        const only = node.children.length === 1 ? node.children[0] : undefined
        if (only?.type === 'text' && PAGE_BREAK_TEXT_RE.test(only.value.trim())) {
          this.pageBreakPending = true
          return ''
        }
        return this.paragraphBlock(node.children, place)
      }
      case 'list':
        return this.list(node, place)
      case 'table':
        return this.table(node, place)
      case 'blockquote':
        return this.blocks(node.children, { ...place, quote: true })
      case 'code':
        return this.paragraph(
          'CodeBlock',
          this.inline.text(node.value),
          '',
          this.indentation(place.indent)
        )
      case 'thematicBreak':
        return this.paragraph(
          'Normal',
          '',
          '',
          `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr><w:spacing w:before="60" w:after="180" w:line="240" w:lineRule="auto"/>${this.resetFirstLineIndent ? '<w:ind w:firstLine="0" w:firstLineChars="0"/>' : ''}`
        )
      case 'html': {
        if (PAGE_BREAK_HTML_RE.test(node.value)) {
          this.pageBreakPending = true
          return ''
        }
        const text = stripFormattingTags(node.value.replace(/<br\s*\/?>/gi, '\n')).trim()
        return text ? this.placedParagraph(this.inline.text(text), place) : ''
      }
      case 'footnoteDefinition': {
        const label = `[${node.label ?? node.identifier}] `
        const [first, ...rest] = node.children
        return first?.type === 'paragraph'
          ? this.placedParagraph(
              this.inline.text(label) + this.inline.render(first.children),
              place
            ) + this.blocks(rest, place)
          : this.placedParagraph(this.inline.text(label), place) + this.blocks(node.children, place)
      }
      default:
        return ''
    }
  }

  private resolveImageNode(node: PhrasingContent): { url: string; alt: string } | null {
    if (node.type === 'image') {
      return { url: node.url, alt: node.alt ?? '' }
    }
    if (node.type === 'imageReference') {
      const def = this.definitions.get(node.identifier)
      return def ? { url: def.url, alt: node.alt ?? '' } : null
    }
    return null
  }

  private imageBlock(url: string, alt: string, place: BlockPlace, node: PhrasingContent): string {
    const availWidth = place.indent > 0 ? Math.max(1_440, this.contentWidth - place.indent) : this.contentWidth
    const run = this.imageRegistry.renderRun(url, alt, availWidth, this.imageSizes?.get(node))
    if (!run) {
      return this.placedParagraph(this.inline.text(alt), place)
    }
    const caption = alt.trim()
    const keepNext = caption ? '<w:keepNext/>' : ''
    const afterSpacing = caption ? '60' : '120'
    const pageBreak = this.pageBreakPending ? '<w:pageBreakBefore/>' : ''
    this.pageBreakPending = false
    const imagePara =
      `<w:p><w:pPr><w:pStyle w:val="Normal"/>${keepNext}${pageBreak}<w:spacing w:before="120" w:after="${afterSpacing}" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="center"/></w:pPr>${run}</w:p>`
    if (!caption) {
      return imagePara
    }
    this.hasCaption = true
    return `${imagePara}${this.paragraph('Caption', this.inline.text(caption))}`
  }

  private paragraphBlock(children: readonly PhrasingContent[], place: BlockPlace): string {
    const hasBlockImage = children.some((child) => this.resolveImageNode(child) !== null)
    if (!hasBlockImage) {
      return this.placedParagraph(this.inline.render(children), place)
    }
    let out = ''
    let textBuffer: PhrasingContent[] = []
    const flushText = (): void => {
      if (textBuffer.length === 0) {
        return
      }
      const hasVisible = textBuffer.some((item) => item.type !== 'text' || item.value.trim().length > 0)
      if (hasVisible) {
        out += this.placedParagraph(this.inline.render(textBuffer), place)
      }
      textBuffer = []
    }
    for (const child of children) {
      const img = this.resolveImageNode(child)
      if (img) {
        flushText()
        out += this.imageBlock(img.url, img.alt, place, child)
      } else {
        textBuffer.push(child)
      }
    }
    flushText()
    return out
  }

  private indentation(left: number, hanging = 0): string {
    return left > 0
      ? `<w:ind w:left="${left}"${hanging > 0 ? ` w:hanging="${hanging}"` : ''}/>`
      : ''
  }

  private placedParagraph(runs: string, place: BlockPlace): string {
    return place.quote
      ? this.paragraph(
          'Quote',
          runs,
          '',
          this.indentation(place.indent > 0 ? place.indent + 360 : 0)
        )
      : place.indent > 0
        ? this.paragraph('ListParagraph', runs, '', this.indentation(place.indent))
        : this.paragraph('Normal', runs)
  }

  private list(node: List, place: BlockPlace): string {
    const level = Math.min(place.listLevel + 1, MAX_LIST_LEVEL)
    let numId = BULLET_NUM_ID
    if (node.ordered) {
      numId = BULLET_NUM_ID + this.numberedLists.length + 1
      this.numberedLists.push({ numId, level, start: node.start ?? 1 })
    }
    return node.children.map((item) => this.listItem(item, numId, level, place)).join('')
  }

  private listItem(item: ListItem, numId: number, level: number, place: BlockPlace): string {
    const indent = LIST_INDENT * (level + 1)
    const [first, ...rest] = item.children
    const opening = first?.type === 'paragraph' ? first : null
    const runs = opening ? this.inline.render(opening.children) : ''
    const isTask = typeof item.checked === 'boolean'
    const head = isTask
      ? this.paragraph(
          'ListParagraph',
          docxCheckBox(item.checked === true) + runs,
          '',
          this.indentation(indent, LIST_INDENT)
        )
      : this.paragraph(
          'ListParagraph',
          runs,
          `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`
        )
    return (
      head + this.blocks(opening ? rest : item.children, { ...place, indent, listLevel: level })
    )
  }

  private table(node: Table, place: BlockPlace): string {
    this.tables += 1
    const columns = Math.max(...node.children.map((row) => row.children.length), 1)
    if (columns > MAX_TABLE_COLUMNS) {
      throw new OfficeInputError(
        `A table has ${columns} columns; Word allows ${MAX_TABLE_COLUMNS}. Split the table, or make an Excel file with create_spreadsheet.`
      )
    }
    const widest = Array.from({ length: columns }, () => 4)
    const rows = node.children.map((row, rowIndex) =>
      Array.from({ length: columns }, (_, index) => {
        const before = this.inline.plainText.length
        const cell = row.children[index]
        const runs = cell ? this.inline.render(cell.children, { bold: rowIndex === 0 }) : ''
        for (const line of this.inline.plainText.slice(before).split('\n')) {
          widest[index] = Math.max(widest[index]!, Math.min(40, textDisplayWidth(line)))
        }
        this.inline.plainText += '\t'
        return runs
      })
    )
    const tableWidth =
      place.indent > 0 ? Math.max(1_440, this.contentWidth - place.indent) : this.contentWidth
    const widths = this.columnWidths(widest, tableWidth)
    const border = (side: string): string =>
      `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BFC5CE"/>`
    const lead = this.pageBreakPending ? this.paragraph('TableText', '') : ''
    return [
      `${lead}<w:tbl><w:tblPr><w:tblW w:w="${tableWidth}" w:type="dxa"/>${place.indent > 0 ? `<w:tblInd w:w="${place.indent}" w:type="dxa"/>` : ''}`,
      `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>`,
      `<w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>`,
      rows
        .map(
          (cells, rowIndex) =>
            `<w:tr><w:trPr><w:cantSplit/>${rowIndex === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${cells
              .map((runs, index) =>
                this.tableCell(runs, widths[index]!, rowIndex === 0, node.align?.[index])
              )
              .join('')}</w:tr>`
        )
        .join(''),
      // Keeps a following table apart, and a table may not be the last thing in the document.
      `</w:tbl>${this.paragraph('TableText', '')}`
    ].join('')
  }

  private tableCell(
    runs: string,
    width: number,
    isHeader: boolean,
    align: string | null | undefined
  ): string {
    const jc = align === 'center' || align === 'right' ? `<w:jc w:val="${align}"/>` : ''
    return (
      `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="EEF1F5"/>' : ''}<w:vAlign w:val="center"/></w:tcPr>` +
      `<w:p><w:pPr><w:pStyle w:val="TableText"/>${isHeader ? '<w:keepNext/>' : ''}${jc}</w:pPr>${runs}</w:p></w:tc>`
    )
  }

  private columnWidths(weights: readonly number[], total: number): number[] {
    const sum = weights.reduce((all, weight) => all + weight, 0)
    const even = Math.floor(total / weights.length)
    const least = even > 700 ? 700 : Math.max(1, Math.floor(even * 0.55))
    const spare = total - least * weights.length
    return weights.map((weight) => least + Math.floor((spare * weight) / sum))
  }
}
