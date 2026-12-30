// Text inside a Word paragraph: runs, links, check boxes.
import type { Definition, PhrasingContent } from 'mdast'
import {
  escapeOfficeXml,
  hasWideCharacters,
  type OfficeRelationship,
  OFFICE_REL_NS
} from './pelago-office-xml'

type RunStyle = {
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
  link?: boolean
}

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])
const MAX_LINK_LENGTH = 2_000
const LINE_BREAK_TAG_RE = /^<br\s*\/?>$/i
/** Formatting tags without a meaning here; any other tag may be a placeholder such as `<name>` and stays. */
const FORMATTING_TAG_RE =
  /<\/?(?:a|b|i|u|s|p|em|del|div|img|ins|sub|sup|big|font|mark|span|small|center|strong|table|thead|tbody|tr|td|th|ul|ol|li|h[1-6])(?:\s[^<>]*)?\/?>/gi

export function stripFormattingTags(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(FORMATTING_TAG_RE, '')
}

function runProperties(style: RunStyle, text: string): string {
  const properties =
    (style.code
      ? '<w:rStyle w:val="InlineCode"/>'
      : style.link
        ? '<w:rStyle w:val="Hyperlink"/>'
        : '') +
    // Shared punctuation such as curly quotes takes the Chinese font in Chinese text.
    (hasWideCharacters(text) ? '<w:rFonts w:hint="eastAsia"/>' : '') +
    (style.bold ? '<w:b/><w:bCs/>' : '') +
    (style.italic ? '<w:i/><w:iCs/>' : '') +
    (style.strike ? '<w:strike/>' : '')
  return properties ? `<w:rPr>${properties}</w:rPr>` : ''
}

export function docxRun(text: string, style: RunStyle = {}): string {
  const body = text
    .replace(/\r\n?/g, '\n')
    .split(/([\n\t])/)
    .map((piece) =>
      piece === '\n'
        ? '<w:br/>'
        : piece === '\t'
          ? '<w:tab/>'
          : piece
            ? `<w:t xml:space="preserve">${escapeOfficeXml(piece)}</w:t>`
            : ''
    )
    .join('')
  return body ? `<w:r>${runProperties(style, text)}${body}</w:r>` : ''
}

/** A box the reader can click in Word. */
export function docxCheckBox(checked: boolean): string {
  const font = 'Segoe UI Symbol'
  return (
    `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${checked ? 1 : 0}"/><w14:checkedState w14:val="2611" w14:font="${font}"/><w14:uncheckedState w14:val="2610" w14:font="${font}"/></w14:checkbox></w:sdtPr>` +
    `<w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}" w:cs="${font}"/></w:rPr><w:t>${checked ? '\u2611' : '\u2610'}</w:t></w:r></w:sdtContent></w:sdt><w:r><w:tab/></w:r>`
  )
}

export class DocxInlineWriter {
  readonly relationships: OfficeRelationship[] = []
  /** What the reader sees, for counting. */
  plainText = ''
  unusableLinks = 0
  private readonly linkIds = new Map<string, string>()

  constructor(
    private readonly definitions: ReadonlyMap<string, Definition>,
    private readonly renderInlineImage?: (url: string, alt: string, node: PhrasingContent) => string | null
  ) {}

  text(value: string, style: RunStyle = {}): string {
    this.plainText += value
    return docxRun(value, style)
  }

  render(nodes: readonly PhrasingContent[], style: RunStyle = {}): string {
    return nodes.map((node) => this.renderNode(node, style)).join('')
  }

  private renderNode(node: PhrasingContent, style: RunStyle): string {
    switch (node.type) {
      case 'text':
        return this.text(node.value, style)
      case 'strong':
        return this.render(node.children, { ...style, bold: true })
      case 'emphasis':
        return this.render(node.children, { ...style, italic: true })
      case 'delete':
        return this.render(node.children, { ...style, strike: true })
      case 'inlineCode':
        return this.text(node.value, { ...style, code: true })
      case 'break':
        return this.text('\n', style)
      case 'html':
        return this.text(
          LINE_BREAK_TAG_RE.test(node.value) ? '\n' : stripFormattingTags(node.value),
          style
        )
      case 'link':
        return this.link(node.url, node.children, style)
      case 'linkReference': {
        const definition = this.definitions.get(node.identifier)
        return definition
          ? this.link(definition.url, node.children, style)
          : this.render(node.children, style)
      }
      case 'image':
        return this.renderInlineImage?.(node.url, node.alt ?? '', node) ?? this.text(node.alt ?? '', style)
      case 'imageReference': {
        const definition = this.definitions.get(node.identifier)
        return (
          (definition ? this.renderInlineImage?.(definition.url, node.alt ?? '', node) : null) ??
          this.text(node.alt ?? '', style)
        )
      }
      case 'footnoteReference':
        return this.text(`[${node.label ?? node.identifier}]`, style)
      default:
        return ''
    }
  }

  private link(url: string, children: readonly PhrasingContent[], style: RunStyle): string {
    const target = this.linkTarget(url)
    if (!target) {
      this.unusableLinks += 1
      return this.render(children, style)
    }
    let id = this.linkIds.get(target)
    if (!id) {
      id = `rIdLink${this.linkIds.size + 1}`
      this.linkIds.set(target, id)
      this.relationships.push({
        id,
        type: `${OFFICE_REL_NS}/hyperlink`,
        target,
        external: true
      })
    }
    return `<w:hyperlink r:id="${id}" w:history="1">${this.render(children, { ...style, link: true })}</w:hyperlink>`
  }

  private linkTarget(url: string): string | null {
    try {
      // Word refuses the whole file when a target is not a well-formed address.
      const parsed = new URL(url)
      return LINK_PROTOCOLS.has(parsed.protocol) && parsed.href.length <= MAX_LINK_LENGTH
        ? parsed.href
        : null
    } catch {
      return null
    }
  }
}
