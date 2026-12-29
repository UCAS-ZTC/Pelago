// Cell formats of a workbook: collects the combinations in use and writes xl/styles.xml.
import { escapeOfficeXml, OFFICE_XML_HEADER } from './pelago-office-xml'

export const SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'

export type CellLook = {
  /** Merged title banner above the table: 'main' for line 1 (14pt bold), 'sub' for subtitle lines. */
  title?: 'main' | 'sub'
  header?: boolean
  /** The row of totals under a table. */
  total?: boolean
  wrap?: boolean
  /** Top alignment for explicitly wrapped long-text columns. */
  valign?: 'top'
  /** A text that starts with "=": without this mark it turns into a formula when somebody edits the cell. */
  literal?: boolean
  numberFormat?: string
}

const BUILT_IN_FORMATS: Readonly<Record<string, number>> = {
  '0': 1,
  '0.00': 2,
  '#,##0': 3,
  '#,##0.00': 4,
  '0%': 9,
  '0.00%': 10
}
const FIRST_OWN_FORMAT = 164

export class XlsxStyleTable {
  private readonly looks = new Map<string, { index: number; xml: string }>()
  private readonly ownFormats = new Map<string, number>()
  private hasMainTitle = false
  private hasSubTitle = false

  constructor() {
    this.indexOf({})
  }

  indexOf(look: CellLook): number {
    const key = JSON.stringify([
      look.title ?? '',
      Boolean(look.header),
      Boolean(look.total),
      Boolean(look.wrap),
      look.valign ?? '',
      Boolean(look.literal),
      look.numberFormat
    ])
    const known = this.looks.get(key)
    if (known) {
      return known.index
    }
    if (look.title === 'main') {
      this.hasMainTitle = true
    } else if (look.title === 'sub') {
      this.hasMainTitle = true
      this.hasSubTitle = true
    }
    const formatId = this.formatId(look.numberFormat)
    const fontId =
      look.title === 'main'
        ? 2
        : look.title === 'sub'
          ? 3
          : look.header || look.total
            ? 1
            : 0
    let alignment = ''
    if (look.title) {
      alignment = '<alignment horizontal="center" vertical="center" wrapText="1"/>'
    } else if (look.valign === 'top') {
      alignment = `<alignment vertical="top"${look.wrap ? ' wrapText="1"' : ''}/>`
    } else if (look.wrap || look.header) {
      alignment = `<alignment vertical="center"${look.wrap ? ' wrapText="1"' : ''}/>`
    }
    const applyFont = Boolean(look.title || look.header || look.total)
    const attributes =
      `numFmtId="${formatId}" fontId="${fontId}" fillId="${look.header ? 2 : 0}" borderId="${look.header ? 1 : look.total ? 2 : 0}" xfId="0"` +
      `${look.literal ? ' quotePrefix="1"' : ''}${formatId ? ' applyNumberFormat="1"' : ''}${applyFont ? ' applyFont="1"' : ''}${look.header ? ' applyFill="1" applyBorder="1"' : look.total ? ' applyBorder="1"' : ''}${alignment ? ' applyAlignment="1"' : ''}`
    const index = this.looks.size
    this.looks.set(key, {
      index,
      xml: alignment ? `<xf ${attributes}>${alignment}</xf>` : `<xf ${attributes}/>`
    })
    return index
  }

  private formatId(code: string | undefined): number {
    if (!code) {
      return 0
    }
    const known = BUILT_IN_FORMATS[code] ?? this.ownFormats.get(code)
    if (known) {
      return known
    }
    const id = FIRST_OWN_FORMAT + this.ownFormats.size
    this.ownFormats.set(code, id)
    return id
  }

  toXml(): string {
    const font = '<name val="Microsoft YaHei"/><family val="2"/>'
    const fonts = [
      `<font><sz val="10.5"/>${font}</font>`,
      `<font><b/><sz val="10.5"/>${font}</font>`
    ]
    if (this.hasMainTitle) {
      fonts.push(`<font><b/><sz val="14"/><color rgb="FF1F2937"/>${font}</font>`)
    }
    if (this.hasSubTitle) {
      fonts.push(`<font><sz val="10.5"/><color rgb="FF4B5563"/>${font}</font>`)
    }
    const formats = [...this.ownFormats].map(
      ([code, id]) => `<numFmt numFmtId="${id}" formatCode="${escapeOfficeXml(code)}"/>`
    )
    return [
      `${OFFICE_XML_HEADER}<styleSheet xmlns="${SHEET_NS}">`,
      formats.length > 0 ? `<numFmts count="${formats.length}">${formats.join('')}</numFmts>` : '',
      `<fonts count="${fonts.length}">${fonts.join('')}</fonts>`,
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F5"/><bgColor indexed="64"/></patternFill></fill></fills>',
      '<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FFBFC5CE"/></bottom><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FFBFC5CE"/></top><bottom/><diagonal/></border></borders>',
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
      `<cellXfs count="${this.looks.size}">${[...this.looks.values()].map((look) => look.xml).join('')}</cellXfs>`,
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'
    ].join('')
  }
}
