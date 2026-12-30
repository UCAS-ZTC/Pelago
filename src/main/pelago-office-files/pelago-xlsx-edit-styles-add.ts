// SheetWriter-compatible style look builder appended onto an existing EditableStyleSheet for add_sheet.
import type { CellLook } from './pelago-xlsx-styles'

export type AddSheetPalette = {
  normalFont: number
  boldFont: number
  titleFont?: number
  subFont?: number
  headerFill: number
  headerBorder: number
  totalBorder: number
}

export type StyleSheetAppender = {
  appendFont: (xml: string) => number
  appendFill: (xml: string) => number
  appendBorder: (xml: string) => number
  appendCellXf: (xml: string, dateKind?: 'date' | 'datetime') => number
  ensureNumFmtId: (code: string | undefined) => number
  hasCellStyleXfs: boolean
}

const FONT_TAIL = '<name val="Microsoft YaHei"/><family val="2"/>'

export function ensureAddSheetPalette(
  current: AddSheetPalette | null,
  appender: StyleSheetAppender
): AddSheetPalette {
  if (current) { return current }
  const normalFont = appender.appendFont(`<font><sz val="10.5"/>${FONT_TAIL}</font>`)
  const boldFont = appender.appendFont(`<font><b/><sz val="10.5"/>${FONT_TAIL}</font>`)
  const headerFill = appender.appendFill(
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F5"/><bgColor indexed="64"/></patternFill></fill>'
  )
  const headerBorder = appender.appendBorder(
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FFBFC5CE"/></bottom><diagonal/></border>'
  )
  const totalBorder = appender.appendBorder(
    '<border><left/><right/><top style="thin"><color rgb="FFBFC5CE"/></top><bottom/><diagonal/></border>'
  )
  return { normalFont, boldFont, headerFill, headerBorder, totalBorder }
}

export function appendCellLookXf(
  look: CellLook,
  palette: AddSheetPalette,
  appender: StyleSheetAppender
): number {
  let fontId = palette.normalFont
  if (look.title === 'main') {
    palette.titleFont ??= appender.appendFont(
      `<font><b/><sz val="14"/><color rgb="FF1F2937"/>${FONT_TAIL}</font>`
    )
    fontId = palette.titleFont
  } else if (look.title === 'sub') {
    palette.subFont ??= appender.appendFont(
      `<font><sz val="10.5"/><color rgb="FF4B5563"/>${FONT_TAIL}</font>`
    )
    fontId = palette.subFont
  } else if (look.header || look.total) {
    fontId = palette.boldFont
  }
  const formatId = appender.ensureNumFmtId(look.numberFormat)
  let alignment = ''
  if (look.title) {
    alignment = '<alignment horizontal="center" vertical="center" wrapText="1"/>'
  } else if (look.valign === 'top') {
    alignment = `<alignment vertical="top"${look.wrap ? ' wrapText="1"' : ''}/>`
  } else if (look.wrap || look.header) {
    alignment = `<alignment vertical="center"${look.wrap ? ' wrapText="1"' : ''}/>`
  }
  const fillId = look.header ? palette.headerFill : 0
  const borderId = look.header ? palette.headerBorder : look.total ? palette.totalBorder : 0
  const xfIdAttr = appender.hasCellStyleXfs ? ' xfId="0"' : ''
  const attrs =
    `numFmtId="${formatId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}"${xfIdAttr}` +
    `${look.literal ? ' quotePrefix="1"' : ''}${formatId ? ' applyNumberFormat="1"' : ''} applyFont="1"` +
    `${look.header ? ' applyFill="1" applyBorder="1"' : look.total ? ' applyBorder="1"' : ''}${alignment ? ' applyAlignment="1"' : ''}`
  const xfXml = alignment ? `<xf ${attrs}>${alignment}</xf>` : `<xf ${attrs}/>`
  const isDate = Boolean(look.numberFormat && /[ymd\u5e74\u6708\u65e5]/i.test(look.numberFormat))
  return appender.appendCellXf(
    xfXml,
    isDate ? (look.numberFormat!.includes(':') ? 'datetime' : 'date') : undefined
  )
}
