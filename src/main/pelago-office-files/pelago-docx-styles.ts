// The fixed and configurable parts of a Word file: styles, list numbering and settings.
import type { DocxLayoutOptions } from './pelago-docx-options'
import { OFFICE_XML_HEADER } from './pelago-office-xml'

export const WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const LATIN_FONT = 'Calibri'
const EAST_ASIAN_FONT = 'Microsoft YaHei'
const CODE_FONT = 'Consolas'

export const BULLET_NUM_ID = 1
export const MAX_LIST_LEVEL = 8
/** Indent of one list level, in twentieths of a point. */
export const LIST_INDENT = 420

function fonts(latin: string): string {
  return `<w:rFonts w:ascii="${latin}" w:hAnsi="${latin}" w:eastAsia="${EAST_ASIAN_FONT}" w:cs="${latin}"/>`
}

function heading(level: number, halfPoints: number, before: number, after: number): string {
  return (
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:bCs/><w:color w:val="1F2937"/><w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/></w:rPr></w:style>`
  )
}

function styledHeading(
  level: number,
  halfPoints: number,
  before: number,
  after: number,
  align: 'left' | 'center'
): string {
  return (
    `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}" w:line="300" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="${align}"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:rPr><w:b/><w:bCs/><w:color w:val="1F2937"/><w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/></w:rPr></w:style>`
  )
}

const CAPTION_STYLE_XML =
  '<w:style w:type="paragraph" w:customStyle="1" w:styleId="Caption"><w:name w:val="Caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="35"/><w:qFormat/>' +
  '<w:pPr><w:spacing w:before="0" w:after="160" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="center"/></w:pPr>' +
  '<w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>'

export const DOCX_STYLES_XML = [
  `${OFFICE_XML_HEADER}<w:styles xmlns:w="${WORD_NS}">`,
  `<w:docDefaults><w:rPrDefault><w:rPr>${fonts(LATIN_FONT)}<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-CN" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>`,
  '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>',
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>',
  '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>',
  '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>',
  heading(1, 36, 360, 160),
  heading(2, 30, 300, 120),
  heading(3, 26, 240, 100),
  heading(4, 23, 200, 80),
  '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="280"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="1F2937"/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>',
  '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="60"/></w:pPr></w:style>',
  '<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="29"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="CBD5E1"/></w:pBdr><w:ind w:left="360"/></w:pPr><w:rPr><w:color w:val="475569"/></w:rPr></w:style>',
  `<w:style w:type="paragraph" w:customStyle="1" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:spacing w:line="260" w:lineRule="auto"/></w:pPr><w:rPr>${fonts(CODE_FONT)}<w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>`,
  '<w:style w:type="paragraph" w:customStyle="1" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="40" w:after="40" w:line="264" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>',
  `<w:style w:type="character" w:customStyle="1" w:styleId="InlineCode"><w:name w:val="Inline Code"/><w:qFormat/><w:rPr>${fonts(CODE_FONT)}<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/></w:rPr></w:style>`,
  '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:rPr><w:color w:val="1D4ED8"/><w:u w:val="single"/></w:rPr></w:style>',
  '</w:styles>'
].join('')

/** Builds `word/styles.xml`; returns the legacy constant byte-for-byte when no layout or caption overrides are active. */
export function buildDocxStylesXml(layout: DocxLayoutOptions, hasCaption: boolean): string {
  if (!layout.hasSettings) {
    return hasCaption ? DOCX_STYLES_XML.replace('</w:styles>', `${CAPTION_STYLE_XML}</w:styles>`) : DOCX_STYLES_XML
  }
  const bodyHalfPt = Math.round(layout.fontSizePt * 2)
  const tableHalfPt = Math.max(16, bodyHalfPt - 2)
  const afterTwips = Math.round(layout.spaceAfterPt * 20)
  const lineTwips = Math.round(layout.lineSpacing * 240)
  const firstLineTwips =
    layout.firstLineIndentChars > 0
      ? Math.round(layout.firstLineIndentChars * layout.fontSizePt * 20)
      : 0
  const firstLineChars = Math.round(layout.firstLineIndentChars * 100)
  const normalInd =
    firstLineTwips > 0
      ? `<w:ind w:firstLine="${firstLineTwips}" w:firstLineChars="${firstLineChars}"/>`
      : ''
  const normalJc =
    layout.align !== 'left'
      ? `<w:jc w:val="${layout.align === 'justify' ? 'both' : layout.align}"/>`
      : ''
  const normalPPr = normalInd || normalJc ? `<w:pPr>${normalInd}${normalJc}</w:pPr>` : ''
  const resetInd = '<w:ind w:firstLine="0" w:firstLineChars="0"/>'

  return [
    `${OFFICE_XML_HEADER}<w:styles xmlns:w="${WORD_NS}">`,
    `<w:docDefaults><w:rPrDefault><w:rPr>${fonts(LATIN_FONT)}<w:sz w:val="${bodyHalfPt}"/><w:szCs w:val="${bodyHalfPt}"/><w:lang w:val="en-US" w:eastAsia="zh-CN" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>`,
    `<w:pPrDefault><w:pPr><w:spacing w:after="${afterTwips}" w:line="${lineTwips}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`,
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/>${normalPPr}</w:style>`,
    '<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>',
    '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>',
    styledHeading(1, 36, 360, 160, layout.headingAlign),
    styledHeading(2, 30, 300, 120, layout.headingAlign),
    styledHeading(3, 26, 240, 100, layout.headingAlign),
    styledHeading(4, 23, 200, 80, layout.headingAlign),
    `<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="10"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="280" w:line="300" w:lineRule="auto"/>${resetInd}<w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="1F2937"/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>`,
    `<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="34"/><w:qFormat/><w:pPr><w:spacing w:after="60" w:line="300" w:lineRule="auto"/>${resetInd}<w:jc w:val="left"/></w:pPr><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>`,
    `<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:uiPriority w:val="29"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="CBD5E1"/></w:pBdr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/><w:ind w:left="360" w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="left"/></w:pPr><w:rPr><w:color w:val="475569"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>`,
    `<w:style w:type="paragraph" w:customStyle="1" w:styleId="CodeBlock"><w:name w:val="Code Block"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:spacing w:after="120" w:line="260" w:lineRule="auto"/>${resetInd}<w:jc w:val="left"/></w:pPr><w:rPr>${fonts(CODE_FONT)}<w:sz w:val="19"/><w:szCs w:val="19"/></w:rPr></w:style>`,
    `<w:style w:type="paragraph" w:customStyle="1" w:styleId="TableText"><w:name w:val="Table Text"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="40" w:after="40" w:line="264" w:lineRule="auto"/>${resetInd}<w:jc w:val="left"/></w:pPr><w:rPr><w:sz w:val="${tableHalfPt}"/><w:szCs w:val="${tableHalfPt}"/></w:rPr></w:style>`,
    ...(hasCaption ? [CAPTION_STYLE_XML] : []),
    `<w:style w:type="character" w:customStyle="1" w:styleId="InlineCode"><w:name w:val="Inline Code"/><w:qFormat/><w:rPr>${fonts(CODE_FONT)}<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/></w:rPr></w:style>`,
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:uiPriority w:val="99"/><w:rPr><w:color w:val="1D4ED8"/><w:u w:val="single"/></w:rPr></w:style>',
    '</w:styles>'
  ].join('')
}

const BULLETS = ['\u2022', '\u2013', '\u25AA'] as const
const NUMBER_FORMATS = ['decimal', 'lowerLetter', 'lowerRoman'] as const

function levels(render: (level: number) => string): string {
  return Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => render(level)).join('')
}

function levelIndent(level: number): string {
  return `<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${LIST_INDENT * (level + 1)}" w:hanging="${LIST_INDENT}"/></w:pPr>`
}

export type NumberedList = { numId: number; level: number; start: number }

/** One bullet definition for all bullets, and one restarting instance for every numbered list. */
export function buildDocxNumberingXml(lists: readonly NumberedList[]): string {
  return [
    `${OFFICE_XML_HEADER}<w:numbering xmlns:w="${WORD_NS}">`,
    `<w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels(
      (level) =>
        `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${BULLETS[level % BULLETS.length]}"/>${levelIndent(level)}<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:hint="default"/></w:rPr></w:lvl>`
    )}</w:abstractNum>`,
    `<w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels(
      (level) =>
        `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${NUMBER_FORMATS[level % NUMBER_FORMATS.length]}"/><w:lvlText w:val="%${level + 1}."/>${levelIndent(level)}</w:lvl>`
    )}</w:abstractNum>`,
    `<w:num w:numId="${BULLET_NUM_ID}"><w:abstractNumId w:val="0"/></w:num>`,
    lists
      .map(
        (list) =>
          `<w:num w:numId="${list.numId}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${list.level}"><w:startOverride w:val="${list.start}"/></w:lvlOverride></w:num>`
      )
      .join(''),
    '</w:numbering>'
  ].join('')
}

export const DOCX_SETTINGS_XML =
  `${OFFICE_XML_HEADER}<w:settings xmlns:w="${WORD_NS}"><w:defaultTabStop w:val="${LIST_INDENT}"/><w:characterSpacingControl w:val="compressPunctuation"/>` +
  '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>'
