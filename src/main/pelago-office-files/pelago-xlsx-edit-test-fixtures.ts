// Hand-crafted third-party OOXML .xlsx fixture builders for testing real-world Excel features.
import { buildOoxmlZipBuffer } from '../pelago-presentations/pelago-ooxml-zip-writer'
import { OFFICE_REL_NS, OFFICE_XML_HEADER } from './pelago-office-xml'
import { CHART_NS, DRAWING_NS, XDR_NS } from './pelago-xlsx-chart-xml'
import { SHEET_NS } from './pelago-xlsx-styles'

const CT_BASE = `${OFFICE_XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>' +
  '<Default Extension="png" ContentType="image/png"/>'
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const ROOT_RELS = `${OFFICE_XML_HEADER}<Relationships xmlns="${PKG_REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`
const SAMPLE_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00])
const THEME_XML = `${OFFICE_XML_HEADER}<a:theme xmlns:a="${DRAWING_NS}" name="CustomTheme"><a:themeElements/></a:theme>`

/**
 * Builds a rich third-party `.xlsx` containing:
 * - Sheet1 ("Orders"): sharedStrings (incl. rich text + rPh), shared formulas, sparse cells & missing `r`,
 *   conditionalFormatting, dataValidation, hyperlink, comment + VML, Table (table1.xml), Chart + drawing1.xml,
 *   frozen pane, headerFooter, and cross-ref to Sheet2 ("Rates").
 * - Sheet2 ("Rates"): cross-ref back to Sheet1 (mutually referencing sheets!).
 * - Sheet3 ("Archive"): completely independent untouched sheet + theme1.xml + media/logo.png + calcChain.xml.
 */
export function buildThirdPartyComplexXlsx(options: { date1904?: boolean } = {}): Buffer {
  const date1904Attr = options.date1904 ? ' date1904="1"' : ''
  const stylesXml =
    `${OFFICE_XML_HEADER}<styleSheet xmlns="${SHEET_NS}">` +
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy-mm-dd"/><numFmt numFmtId="165" formatCode="#,##0.00"/></numFmts>' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="4">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '</cellXfs></styleSheet>'

  const sharedStringsXml =
    `${OFFICE_XML_HEADER}<sst xmlns="${SHEET_NS}" count="12" uniqueCount="10">` +
    '<si><t>Date</t></si>' +
    '<si><t>Item</t></si>' +
    '<si><t>Qty</t></si>' +
    '<si><t>Amount</t></si>' +
    '<si><r><rPr><b/></rPr><t>Coffee</t></r><r><t> Beans</t></r><rPh sb="0" eb="6"><t>kafei</t></rPh></si>' +
    '<si><t>Milk</t></si>' +
    '<si><t>Total</t></si>' +
    '<si><t>UnitPrice</t></si>' +
    '<si><t>Archive Note</t></si>' +
    '<si><t>Summary</t></si>' +
    '</sst>'

  // 2026-12-01 serial: 46357 in 1900, 44895 in 1904.
  const d1 = options.date1904 ? 44895 : 46357
  const d2 = d1 + 1
  const sheet1Xml =
    `${OFFICE_XML_HEADER}<worksheet xmlns="${SHEET_NS}" xmlns:r="${OFFICE_REL_NS}">` +
    '<dimension ref="A1:D5"/>' +
    '<sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<cols><col min="1" max="4" width="14" customWidth="1"/></cols>' +
    '<sheetData>' +
    '<row r="1"><c r="A1" s="1" t="s"><v>0</v></c><c s="1" t="s"><v>1</v></c><c s="1" t="s"><v>2</v></c><c r="D1" s="1" t="s"><v>3</v></c></row>' +
    `<row><c s="2"><v>${d1}</v></c><c t="s"><v>4</v></c><c><v>10</v></c><c r="D2" s="3"><f t="shared" ref="D2:D3" si="0">C2*Rates!$B$2</f><v>500</v></c></row>` +
    `<row r="3"><c r="A3" s="2"><v>${d2}</v></c><c r="B3" t="s"><v>5</v></c><c r="C3"><v>20</v></c><c r="D3" s="3"><f t="shared" si="0"/><v>1000</v></c></row>` +
    '<row r="4"><c r="A4" s="1" t="s"><v>6</v></c><c r="D4" s="3"><f>SUM(D2:D3)</f><v>1500</v></c></row>' +
    '<row r="5"><c r="A5" t="s"><v>9</v></c><c r="D5"><f>SUBTOTAL(9,D2:D3)</f><v>1500</v></c></row>' +
    '</sheetData>' +
    '<autoFilter ref="A1:D3"/>' +
    '<conditionalFormatting sqref="D2:D3"><cfRule type="cellIs" priority="1" operator="greaterThan"><formula>C2*10</formula></cfRule></conditionalFormatting>' +
    '<dataValidations count="1"><dataValidation type="list" sqref="B2:B3"><formula1>=Rates!$A$2:$A$3</formula1></dataValidation></dataValidations>' +
    '<hyperlinks><hyperlink ref="B2" location="Rates!A2"/></hyperlinks>' +
    '<headerFooter><oddHeader>&amp;CConfidential</oddHeader></headerFooter>' +
    '<drawing r:id="rId1"/><legacyDrawing r:id="rId4"/>' +
    '<tableParts count="1"><tablePart r:id="rId2"/></tableParts>' +
    '</worksheet>'

  // Sheet2 references Sheet1!D4 (mutual cross-sheet reference: Sheet1 -> Sheet2 -> Sheet1).
  const sheet2Xml =
    `${OFFICE_XML_HEADER}<worksheet xmlns="${SHEET_NS}">` +
    '<dimension ref="A1:C3"/>' +
    '<sheetData>' +
    '<row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" t="s"><v>7</v></c><c r="C1" t="s"><v>6</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>50</v></c><c r="C2"><f>Orders!D4*2</f><v>3000</v></c></row>' +
    '<row r="3"><c r="A3" t="s"><v>5</v></c><c r="B3"><v>30</v></c></row>' +
    '</sheetData></worksheet>'

  const sheet3Xml =
    `${OFFICE_XML_HEADER}<worksheet xmlns="${SHEET_NS}">` +
    '<dimension ref="A1:B2"/>' +
    '<sheetData><row r="1"><c r="A1" t="s"><v>8</v></c><c r="B1"><v>999</v></c></row></sheetData>' +
    '</worksheet>'

  const table1Xml =
    `${OFFICE_XML_HEADER}<table xmlns="${SHEET_NS}" id="1" name="OrderTable" displayName="OrderTable" ref="A1:D3" totalsRowShown="0">` +
    '<autoFilter ref="A1:D3"/>' +
    '<tableColumns count="4">' +
    '<tableColumn id="1" name="Date"/><tableColumn id="2" name="Item"/>' +
    '<tableColumn id="3" name="Qty"/><tableColumn id="4" name="Amount"/>' +
    '</tableColumns></table>'

  const comments1Xml =
    `${OFFICE_XML_HEADER}<comments xmlns="${SHEET_NS}"><authors><author>Boss</author></authors>` +
    '<commentList><comment ref="C3" authorId="0"><text><t>Check milk count</t></text></comment></commentList></comments>'

  const vml1Xml =
    '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
    '<v:shape id="_x0000_s1025" type="#_x0000_t202"><x:ClientData ObjectType="Note"><x:Anchor>3, 15, 2, 10, 5, 31, 4, 9</x:Anchor><x:Row>2</x:Row><x:Column>2</x:Column></x:ClientData></v:shape></xml>'

  const drawing1Xml =
    `${OFFICE_XML_HEADER}<xdr:wsDr xmlns:xdr="${XDR_NS}" xmlns:a="${DRAWING_NS}">` +
    '<xdr:twoCellAnchor><xdr:from><xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>' +
    '<xdr:to><xdr:col>12</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>14</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>' +
    `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Chart 1"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${CHART_NS}"><c:chart xmlns:c="${CHART_NS}" xmlns:r="${OFFICE_REL_NS}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`

  const chart1Xml =
    `${OFFICE_XML_HEADER}<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${DRAWING_NS}" xmlns:r="${OFFICE_REL_NS}">` +
    '<c:chart><c:plotArea><c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:ser><c:idx val="0"/><c:order val="0"/>' +
    '<c:cat><c:strRef><c:f>Orders!$B$2:$B$3</c:f><c:strCache><c:ptCount val="2"/><c:pt idx="0"><c:v>Coffee Beans</c:v></c:pt><c:pt idx="1"><c:v>Milk</c:v></c:pt></c:strCache></c:strRef></c:cat>' +
    '<c:val><c:numRef><c:f>Orders!$D$2:$D$3</c:f><c:numCache><c:formatCode>#,##0.00</c:formatCode><c:ptCount val="2"/><c:pt idx="0"><c:v>500</c:v></c:pt><c:pt idx="1"><c:v>1000</c:v></c:pt></c:numCache></c:numRef></c:val>' +
    '</c:ser><c:axId val="1"/><c:axId val="2"/></c:barChart></c:plotArea></c:chart></c:chartSpace>'

  const calcChainXml = `${OFFICE_XML_HEADER}<calcChain xmlns="${SHEET_NS}"><c r="D2" i="1"/><c r="D3" i="1"/><c r="D4" i="1"/></calcChain>`

  const wbXml =
    `${OFFICE_XML_HEADER}<workbook xmlns="${SHEET_NS}" xmlns:r="${OFFICE_REL_NS}">` +
    `<workbookPr${date1904Attr}/>` +
    '<sheets>' +
    '<sheet name="Orders" sheetId="1" r:id="rId1"/>' +
    '<sheet name="Rates" sheetId="2" r:id="rId2"/>' +
    '<sheet name="Archive" sheetId="3" r:id="rId3"/>' +
    '</sheets>' +
    '<definedNames>' +
    '<definedName name="_xlnm.Print_Area" localSheetId="0">Orders!$A$1:$D$4</definedName>' +
    '<definedName name="OrderAmounts">Orders!$D$2:$D$3</definedName>' +
    '</definedNames>' +
    '<calcPr calcId="191029"/></workbook>'

  const wbRelsXml =
    `${OFFICE_XML_HEADER}<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${OFFICE_REL_NS}/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="${OFFICE_REL_NS}/worksheet" Target="worksheets/sheet2.xml"/>` +
    `<Relationship Id="rId3" Type="${OFFICE_REL_NS}/worksheet" Target="worksheets/sheet3.xml"/>` +
    `<Relationship Id="rId4" Type="${OFFICE_REL_NS}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId5" Type="${OFFICE_REL_NS}/sharedStrings" Target="sharedStrings.xml"/>` +
    `<Relationship Id="rId6" Type="${OFFICE_REL_NS}/theme" Target="theme/theme1.xml"/>` +
    `<Relationship Id="rId7" Type="${OFFICE_REL_NS}/calcChain" Target="calcChain.xml"/>` +
    '</Relationships>'

  const sheet1RelsXml =
    `${OFFICE_XML_HEADER}<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${OFFICE_REL_NS}/drawing" Target="../drawings/drawing1.xml"/>` +
    `<Relationship Id="rId2" Type="${OFFICE_REL_NS}/table" Target="../tables/table1.xml"/>` +
    `<Relationship Id="rId3" Type="${OFFICE_REL_NS}/comments" Target="../comments1.xml"/>` +
    `<Relationship Id="rId4" Type="${OFFICE_REL_NS}/vmlDrawing" Target="../drawings/vmlDrawing1.vml"/>` +
    '</Relationships>'

  const drawing1RelsXml =
    `${OFFICE_XML_HEADER}<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${OFFICE_REL_NS}/chart" Target="../charts/chart1.xml"/>` +
    '</Relationships>'

  const ctXml =
    `${CT_BASE}` +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
    '<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>' +
    '<Override PartName="/xl/comments1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>' +
    '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' +
    '<Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>' +
    '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    '<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/>' +
    '</Types>'

  return buildOoxmlZipBuffer([
    { path: '[Content_Types].xml', data: ctXml },
    { path: '_rels/.rels', data: ROOT_RELS },
    { path: 'xl/workbook.xml', data: wbXml },
    { path: 'xl/_rels/workbook.xml.rels', data: wbRelsXml },
    { path: 'xl/worksheets/sheet1.xml', data: sheet1Xml },
    { path: 'xl/worksheets/_rels/sheet1.xml.rels', data: sheet1RelsXml },
    { path: 'xl/worksheets/sheet2.xml', data: sheet2Xml },
    { path: 'xl/worksheets/sheet3.xml', data: sheet3Xml },
    { path: 'xl/styles.xml', data: stylesXml },
    { path: 'xl/sharedStrings.xml', data: sharedStringsXml },
    { path: 'xl/tables/table1.xml', data: table1Xml },
    { path: 'xl/comments1.xml', data: comments1Xml },
    { path: 'xl/drawings/vmlDrawing1.vml', data: vml1Xml },
    { path: 'xl/drawings/drawing1.xml', data: drawing1Xml },
    { path: 'xl/drawings/_rels/drawing1.xml.rels', data: drawing1RelsXml },
    { path: 'xl/charts/chart1.xml', data: chart1Xml },
    { path: 'xl/theme/theme1.xml', data: THEME_XML },
    { path: 'xl/media/logo.png', data: SAMPLE_PNG },
    { path: 'xl/calcChain.xml', data: calcChainXml }
  ])
}

/** Builds a minimal workbook with a PivotTable on Sheet2 sourcing from Sheet1!A1:B3. */
export function buildPivotWorkbookXlsx(): Buffer {
  const wbXml =
    `${OFFICE_XML_HEADER}<workbook xmlns="${SHEET_NS}" xmlns:r="${OFFICE_REL_NS}"><sheets>` +
    '<sheet name="RawData" sheetId="1" r:id="rId1"/><sheet name="PivotSheet" sheetId="2" r:id="rId2"/></sheets></workbook>'
  const wbRels =
    `${OFFICE_XML_HEADER}<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${OFFICE_REL_NS}/worksheet" Target="worksheets/sheet1.xml"/>` +
    `<Relationship Id="rId2" Type="${OFFICE_REL_NS}/worksheet" Target="worksheets/sheet2.xml"/>` +
    '</Relationships>'
  const s1 =
    `${OFFICE_XML_HEADER}<worksheet xmlns="${SHEET_NS}"><sheetData>` +
    '<row r="1"><c r="A1" t="inlineStr"><is><t>Shop</t></is></c><c r="B1" t="inlineStr"><is><t>Amt</t></is></c></row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>East</t></is></c><c r="B2"><v>100</v></c></row>' +
    '<row r="3"><c r="A3" t="inlineStr"><is><t>West</t></is></c><c r="B3"><v>200</v></c></row>' +
    '</sheetData></worksheet>'
  const s2 = `${OFFICE_XML_HEADER}<worksheet xmlns="${SHEET_NS}"><sheetData><row r="1"><c r="A1"><v>300</v></c></row></sheetData></worksheet>`
  const s2Rels =
    `${OFFICE_XML_HEADER}<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${OFFICE_REL_NS}/pivotTable" Target="../pivotTables/pivotTable1.xml"/>` +
    '</Relationships>'
  const pt1 = `${OFFICE_XML_HEADER}<pivotTableDefinition xmlns="${SHEET_NS}" name="PT1" cacheId="1"><location ref="A1:B4"/></pivotTableDefinition>`
  const pt1Rels =
    `${OFFICE_XML_HEADER}<Relationships xmlns="${PKG_REL_NS}">` +
    `<Relationship Id="rId1" Type="${OFFICE_REL_NS}/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/>` +
    '</Relationships>'
  const pc1 = `${OFFICE_XML_HEADER}<pivotCacheDefinition xmlns="${SHEET_NS}"><cacheSource type="worksheet"><worksheetSource ref="A1:B3" sheet="RawData"/></cacheSource></pivotCacheDefinition>`
  const ct =
    `${CT_BASE}` +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/pivotTables/pivotTable1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml"/>' +
    '<Override PartName="/xl/pivotCache/pivotCacheDefinition1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml"/>' +
    '</Types>'
  return buildOoxmlZipBuffer([
    { path: '[Content_Types].xml', data: ct },
    { path: '_rels/.rels', data: ROOT_RELS },
    { path: 'xl/workbook.xml', data: wbXml },
    { path: 'xl/_rels/workbook.xml.rels', data: wbRels },
    { path: 'xl/worksheets/sheet1.xml', data: s1 },
    { path: 'xl/worksheets/sheet2.xml', data: s2 },
    { path: 'xl/worksheets/_rels/sheet2.xml.rels', data: s2Rels },
    { path: 'xl/pivotTables/pivotTable1.xml', data: pt1 },
    { path: 'xl/pivotTables/_rels/pivotTable1.xml.rels', data: pt1Rels },
    { path: 'xl/pivotCache/pivotCacheDefinition1.xml', data: pc1 }
  ])
}

/** Builds a macro-containing workbook disguised with a `.xlsx` extension (has `xl/vbaProject.bin`). */
export function buildMacroWorkbookBytes(): Buffer {
  const wbXml = `${OFFICE_XML_HEADER}<workbook xmlns="${SHEET_NS}" xmlns:r="${OFFICE_REL_NS}"><sheets><sheet name="S1" sheetId="1" r:id="rId1"/></sheets></workbook>`
  const wbRels = `${OFFICE_XML_HEADER}<Relationships xmlns="${PKG_REL_NS}"><Relationship Id="rId1" Type="${OFFICE_REL_NS}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`
  const s1 = `${OFFICE_XML_HEADER}<worksheet xmlns="${SHEET_NS}"><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>`
  const ct =
    `${CT_BASE}<Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/>` +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'
  return buildOoxmlZipBuffer([
    { path: '[Content_Types].xml', data: ct },
    { path: '_rels/.rels', data: ROOT_RELS },
    { path: 'xl/workbook.xml', data: wbXml },
    { path: 'xl/_rels/workbook.xml.rels', data: wbRels },
    { path: 'xl/worksheets/sheet1.xml', data: s1 },
    { path: 'xl/vbaProject.bin', data: Buffer.from('FAKEVBA') }
  ])
}
