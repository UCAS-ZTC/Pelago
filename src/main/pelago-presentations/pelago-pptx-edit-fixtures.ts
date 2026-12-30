// Real-Microsoft-PowerPoint-style 5-slide OOXML (.pptx) test fixture builder.
import { buildOoxmlZipBuffer, type OoxmlZipInputEntry } from './pelago-ooxml-zip-writer'
import { makeRealJpeg, makeRealPng } from './pelago-pptx-edit-test-images'

export { makeRealJpeg, makeRealPng }

const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main'
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const P14_NS = 'http://schemas.microsoft.com/office/powerpoint/2010/main'
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const O_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const XML_HDR = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

const relsXml = (items: readonly (readonly [string, string, string])[]): string =>
  `${XML_HDR}<Relationships xmlns="${REL_NS}">${items
    .map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`)
    .join('')}</Relationships>`

const spTreeWrap = (shapes: string): string =>
  `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${shapes}</p:spTree>`

const phTitleSp = (id: number, name: string, type: 'ctrTitle' | 'title', text: string, x: number, y: number, cx: number, cy: number): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="3200" b="1"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>${text}</a:t></a:r><a:endParaRPr lang="en-US" sz="3200"/></a:p></p:txBody></p:sp>`

const picXml = (id: number, name: string, descr: string, rId: string, x: number, y: number, cx: number, cy: number): string =>
  `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}" descr="${descr}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`

const notesXml = (num: number, text: string): string =>
  `${XML_HDR}<p:notes xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld>${spTreeWrap(
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>' +
    `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>` +
    `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Slide Number Placeholder 3"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="10"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{55555555-5555-4555-8555-555555555555}" type="slidenum"><a:rPr lang="en-US"/><a:t>${num}</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`
  )}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`

function animClickEffect(clickId: number, withId: number, effId: number, setId: number, fxId: number, spid: number): string {
  return (
    `<p:par><p:cTn id="${clickId}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>` +
    `<p:par><p:cTn id="${withId}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>` +
    `<p:par><p:cTn id="${effId}" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>` +
    `<p:set><p:cBhvr><p:cTn id="${setId}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set>` +
    `<p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="${fxId}" dur="500"/><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cBhvr></p:animEffect>` +
    '</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>'
  )
}

/** Builds a complete 5-slide real-PowerPoint-style `.pptx` with masters, layouts, theme, props, sections, custom show, animations, groups, tables, shared/unique media & notes. */
export function buildRealPowerPointFixture(): Buffer {
  const logoPng = makeRealPng(160, 160, [22, 163, 74], [240, 253, 244])
  const heroPng = makeRealPng(320, 160, [37, 99, 235], [219, 234, 254])
  const appendixPng = makeRealPng(240, 160, [234, 88, 12], [255, 237, 213])

  const themeXml =
    `${XML_HDR}<a:theme xmlns:a="${A_NS}" name="Office Theme"><a:themeElements>` +
    '<a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F2937"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="16A34A"/></a:accent2><a:accent3><a:srgbClr val="EA580C"/></a:accent3><a:accent4><a:srgbClr val="7C3AED"/></a:accent4><a:accent5><a:srgbClr val="0891B2"/></a:accent5><a:accent6><a:srgbClr val="DC2626"/></a:accent6><a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink></a:clrScheme>' +
    '<a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    '<a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:solidFill><a:schemeClr val="lt2"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="dk1"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:solidFill><a:schemeClr val="lt2"/></a:solidFill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
    '</a:themeElements></a:theme>'

  const slideMasterXml =
    `${XML_HDR}<p:sldMaster xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${spTreeWrap('')}</p:cSld>` +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst>' +
    '<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="3600"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="342900" indent="-342900"><a:buChar char="\u2022"/><a:defRPr sz="2000"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:otherStyle></p:txStyles></p:sldMaster>'

  const layout1Xml = `${XML_HDR}<p:sldLayout xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}" type="title" preserve="1"><p:cSld name="Title Slide">${spTreeWrap('')}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
  const layout2Xml = `${XML_HDR}<p:sldLayout xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}" type="obj" preserve="1"><p:cSld name="Title and Content">${spTreeWrap('')}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`
  const notesMasterXml = `${XML_HDR}<p:notesMaster xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld>${spTreeWrap('')}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:notesStyle><a:lvl1pPr><a:defRPr sz="1200"/></a:lvl1pPr></p:notesStyle></p:notesMaster>`

  const slide1Xml =
    `${XML_HDR}<p:sld xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld>${spTreeWrap(
      [
        phTitleSp(2, 'Title 1', 'ctrTitle', 'Annual Business Review', 914400, 1828800, 10363200, 1143000),
        '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Subtitle 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="subTitle" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="3100000"/><a:ext cx="10363200" cy="700000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2000"><a:solidFill><a:srgbClr val="475569"/></a:solidFill></a:rPr><a:t>Prepared by Strategy Team</a:t></a:r><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>',
        picXml(4, 'Company Logo', 'Brand mark', 'rId3', 10200000, 5200000, 1200000, 1200000)
      ].join('')
    )}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`

  const slide2Xml =
    `${XML_HDR}<p:sld xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld>${spTreeWrap(
      [
        phTitleSp(2, 'Title 1', 'title', 'Key Priorities', 685800, 457200, 10820400, 914400),
        '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Content Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="1550000"/><a:ext cx="6800000" cy="4200000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/>',
        '<a:p><a:pPr marL="285750" indent="-285750"><a:spcAft><a:spcPts val="800"/></a:spcAft><a:buChar char="\u2022"/></a:pPr><a:r><a:rPr lang="en-US" sz="1800" b="1"><a:solidFill><a:srgbClr val="1E3A8A"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>Expand APAC channels</a:t></a:r><a:endParaRPr lang="en-US" sz="1800"/></a:p>',
        '<a:p><a:pPr marL="285750" indent="-285750"><a:spcAft><a:spcPts val="800"/></a:spcAft><a:buChar char="\u2022"/></a:pPr><a:r><a:rPr lang="en-US" sz="1800" b="1"><a:solidFill><a:srgbClr val="1E3A8A"/></a:solidFill><a:latin typeface="Calibri"/></a:rPr><a:t>Cut cloud latency by 25%</a:t></a:r><a:endParaRPr lang="en-US" sz="1800"/></a:p>',
        '</p:txBody></p:sp>',
        '<p:grpSp><p:nvGrpSpPr><p:cNvPr id="5" name="Badge Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="7800000" y="1800000"/><a:ext cx="3600000" cy="1400000"/><a:chOff x="0" y="0"/><a:chExt cx="3600000" cy="1400000"/></a:xfrm></p:grpSpPr>',
        '<p:sp><p:nvSpPr><p:cNvPr id="6" name="Group Badge Text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3600000" cy="1400000"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="EFF6FF"/></a:solidFill></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="2000" b="1"><a:solidFill><a:srgbClr val="2563EB"/></a:solidFill></a:rPr><a:t>Q3 </a:t></a:r><a:r><a:rPr lang="en-US" sz="2000" i="1"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr><a:t>2026 </a:t></a:r><a:r><a:rPr lang="en-US" sz="2000"><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill></a:rPr><a:t>Target</a:t></a:r><a:endParaRPr lang="en-US" sz="2000"/></a:p></p:txBody></p:sp></p:grpSp>'
      ].join('')
    )}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`

  const slide3Xml = [
    `${XML_HDR}<p:sld xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld>${spTreeWrap(
      [
        phTitleSp(2, 'Title 1', 'title', 'Product Visuals', 685800, 457200, 10820400, 914400),
        picXml(4, 'Hero Banner', 'Main product hero', 'rId2', 685800, 1600000, 6480000, 3600000),
        picXml(5, 'Company Logo', 'Brand mark', 'rId3', 8200000, 1600000, 2160000, 2160000)
      ].join('')
    )}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>`,
    '<p:transition spd="med"><p:fade/></p:transition>',
    '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>',
    '<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>',
    animClickEffect(3, 4, 5, 6, 7, 2),
    animClickEffect(8, 9, 10, 11, 12, 4),
    '</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>',
    '</p:childTnLst></p:cTn></p:par></p:tnLst><p:bldLst><p:bldP spid="2" grpId="0"/><p:bldP spid="4" grpId="0"/></p:bldLst></p:timing></p:sld>'
  ].join('')

  const mkCell = (text: string, fill: string, fg: string, bold: boolean): string =>
    `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400"${bold ? ' b="1"' : ''}><a:solidFill><a:srgbClr val="${fg}"/></a:solidFill></a:rPr><a:t>${text}</a:t></a:r><a:endParaRPr lang="en-US" sz="1400"/></a:p></a:txBody><a:tcPr anchor="ctr"><a:solidFill><a:srgbClr val="${fill}"/></a:solidFill></a:tcPr></a:tc>`

  const slide4Xml =
    `${XML_HDR}<p:sld xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld>${spTreeWrap(
      [
        phTitleSp(2, 'Title 1', 'title', 'Regional Metrics', 685800, 457200, 10820400, 914400),
        '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="3" name="Metrics Table"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>',
        '<p:xfrm><a:off x="685800" y="1600000"/><a:ext cx="10800000" cy="3200000"/></p:xfrm>',
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid><a:gridCol w="3600000"/><a:gridCol w="3600000"/><a:gridCol w="3600000"/></a:tblGrid>',
        `<a:tr h="700000">${mkCell('Region', '2563EB', 'FFFFFF', true)}${mkCell('Q3 Revenue', '2563EB', 'FFFFFF', true)}${mkCell('Margin', '2563EB', 'FFFFFF', true)}</a:tr>`,
        `<a:tr h="700000">${mkCell('North', 'F8FAFC', '0F172A', true)}${mkCell('$1.2M', 'F8FAFC', '0F172A', false)}${mkCell('18.0%', 'F8FAFC', '0F172A', false)}</a:tr>`,
        `<a:tr h="700000">${mkCell('South', 'FFFFFF', '0F172A', true)}${mkCell('$0.9M', 'FFFFFF', '0F172A', false)}${mkCell('15.0%', 'FFFFFF', '0F172A', false)}</a:tr>`,
        `<a:tr h="700000">${mkCell('Total', 'EFF6FF', '1E3A8A', true)}${mkCell('$2.1M', 'EFF6FF', '1E3A8A', true)}${mkCell('16.7%', 'EFF6FF', '1E3A8A', true)}</a:tr>`,
        '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>'
      ].join('')
    )}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`

  const slide5Xml =
    `${XML_HDR}<p:sld xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:cSld>${spTreeWrap(
      phTitleSp(2, 'Title 1', 'title', 'Appendix Backup', 685800, 457200, 10820400, 914400) +
      picXml(4, 'Appendix Graphic', 'Unique appendix chart', 'rId3', 685800, 1600000, 4800000, 3200000) +
      picXml(5, 'Company Logo', 'Brand mark', 'rId4', 8200000, 1600000, 1600000, 1600000)
    )}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`

  const presentationXml =
    `${XML_HDR}<p:presentation xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}">` +
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
    '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>' +
    '<p:sldIdLst><p:sldId id="256" r:id="rId7"/><p:sldId id="257" r:id="rId8"/><p:sldId id="258" r:id="rId9"/><p:sldId id="259" r:id="rId10"/><p:sldId id="260" r:id="rId11"/></p:sldIdLst>' +
    '<p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/>' +
    '<p:custShowLst><p:custShow name="Executive Summary" id="0"><p:sldLst><p:sld r:id="rId7"/><p:sld r:id="rId11"/></p:sldLst></p:custShow></p:custShowLst>' +
    '<p:defaultTextStyle><a:defPPr><a:defRPr lang="en-US"/></a:defPPr></p:defaultTextStyle>' +
    `<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="${P14_NS}">` +
    '<p14:section name="Overview" id="{11111111-1111-4111-8111-111111111111}"><p14:sldIdLst><p14:sldId id="256"/><p14:sldId id="257"/></p14:sldIdLst></p14:section>' +
    '<p14:section name="Details" id="{22222222-2222-4222-8222-222222222222}"><p14:sldIdLst><p14:sldId id="258"/><p14:sldId id="259"/></p14:sldIdLst></p14:section>' +
    '<p14:section name="Appendix" id="{33333333-3333-4333-8333-333333333333}"><p14:sldIdLst><p14:sldId id="260"/></p14:sldIdLst></p14:section>' +
    '</p14:sectionLst></p:ext></p:extLst></p:presentation>'

  const contentTypesXml =
    `${XML_HDR}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>' +
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
    '<Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>' +
    '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>' +
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
    '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>' +
    '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>' +
    '<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>' +
    '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
    '<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
    '<Override PartName="/ppt/slides/slide3.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
    '<Override PartName="/ppt/slides/slide4.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
    '<Override PartName="/ppt/slides/slide5.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>' +
    '<Override PartName="/ppt/notesSlides/notesSlide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>' +
    '<Override PartName="/ppt/notesSlides/notesSlide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>' +
    '<Override PartName="/ppt/notesSlides/notesSlide4.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>' +
    '<Override PartName="/ppt/notesSlides/notesSlide5.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>' +
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
    '</Types>'

  const entries: OoxmlZipInputEntry[] = [
    { path: '[Content_Types].xml', data: contentTypesXml },
    {
      path: '_rels/.rels',
      data: relsXml([
        ['rId1', `${O_REL}/officeDocument`, 'ppt/presentation.xml'],
        ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'],
        ['rId3', `${O_REL}/extended-properties`, 'docProps/app.xml']
      ])
    },
    {
      path: 'docProps/core.xml',
      data: `${XML_HDR}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Annual Business Review</dc:title><dc:creator>Pelago</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">2026-12-30T00:00:00Z</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">2026-12-30T00:00:00Z</dcterms:modified></cp:coreProperties>`
    },
    {
      path: 'docProps/app.xml',
      data: `${XML_HDR}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Office PowerPoint</Application><Slides>5</Slides><Notes>4</Notes></Properties>`
    },
    { path: 'ppt/presentation.xml', data: presentationXml },
    {
      path: 'ppt/_rels/presentation.xml.rels',
      data: relsXml([
        ['rId1', `${O_REL}/slideMaster`, 'slideMasters/slideMaster1.xml'],
        ['rId2', `${O_REL}/notesMaster`, 'notesMasters/notesMaster1.xml'],
        ['rId3', `${O_REL}/theme`, 'theme/theme1.xml'],
        ['rId4', `${O_REL}/presProps`, 'presProps.xml'],
        ['rId5', `${O_REL}/viewProps`, 'viewProps.xml'],
        ['rId6', `${O_REL}/tableStyles`, 'tableStyles.xml'],
        ['rId7', `${O_REL}/slide`, 'slides/slide1.xml'],
        ['rId8', `${O_REL}/slide`, 'slides/slide2.xml'],
        ['rId9', `${O_REL}/slide`, 'slides/slide3.xml'],
        ['rId10', `${O_REL}/slide`, 'slides/slide4.xml'],
        ['rId11', `${O_REL}/slide`, 'slides/slide5.xml']
      ])
    },
    { path: 'ppt/theme/theme1.xml', data: themeXml },
    { path: 'ppt/theme/theme2.xml', data: themeXml },
    { path: 'ppt/slideMasters/slideMaster1.xml', data: slideMasterXml },
    {
      path: 'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      data: relsXml([
        ['rId1', `${O_REL}/slideLayout`, '../slideLayouts/slideLayout1.xml'],
        ['rId2', `${O_REL}/slideLayout`, '../slideLayouts/slideLayout2.xml'],
        ['rId3', `${O_REL}/theme`, '../theme/theme1.xml']
      ])
    },
    { path: 'ppt/slideLayouts/slideLayout1.xml', data: layout1Xml },
    { path: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: relsXml([['rId1', `${O_REL}/slideMaster`, '../slideMasters/slideMaster1.xml']]) },
    { path: 'ppt/slideLayouts/slideLayout2.xml', data: layout2Xml },
    { path: 'ppt/slideLayouts/_rels/slideLayout2.xml.rels', data: relsXml([['rId1', `${O_REL}/slideMaster`, '../slideMasters/slideMaster1.xml']]) },
    { path: 'ppt/notesMasters/notesMaster1.xml', data: notesMasterXml },
    { path: 'ppt/notesMasters/_rels/notesMaster1.xml.rels', data: relsXml([['rId1', `${O_REL}/theme`, '../theme/theme2.xml']]) },
    { path: 'ppt/presProps.xml', data: `${XML_HDR}<p:presentationPr xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"/>` },
    { path: 'ppt/viewProps.xml', data: `${XML_HDR}<p:viewPr xmlns:a="${A_NS}" xmlns:r="${R_NS}" xmlns:p="${P_NS}"><p:normalViewPr><p:restoredLeft sz="15620"/><p:restoredTop sz="94660"/></p:normalViewPr><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>` },
    { path: 'ppt/tableStyles.xml', data: `${XML_HDR}<a:tblStyleLst xmlns:a="${A_NS}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>` },
    { path: 'ppt/slides/slide1.xml', data: slide1Xml },
    { path: 'ppt/slides/_rels/slide1.xml.rels', data: relsXml([['rId1', `${O_REL}/slideLayout`, '../slideLayouts/slideLayout1.xml'], ['rId2', `${O_REL}/notesSlide`, '../notesSlides/notesSlide1.xml'], ['rId3', `${O_REL}/image`, '../media/image1.png']]) },
    { path: 'ppt/slides/slide2.xml', data: slide2Xml },
    { path: 'ppt/slides/_rels/slide2.xml.rels', data: relsXml([['rId1', `${O_REL}/slideLayout`, '../slideLayouts/slideLayout2.xml'], ['rId2', `${O_REL}/notesSlide`, '../notesSlides/notesSlide2.xml']]) },
    { path: 'ppt/slides/slide3.xml', data: slide3Xml },
    { path: 'ppt/slides/_rels/slide3.xml.rels', data: relsXml([['rId1', `${O_REL}/slideLayout`, '../slideLayouts/slideLayout2.xml'], ['rId2', `${O_REL}/image`, '../media/image2.png'], ['rId3', `${O_REL}/image`, '../media/image1.png']]) },
    { path: 'ppt/slides/slide4.xml', data: slide4Xml },
    { path: 'ppt/slides/_rels/slide4.xml.rels', data: relsXml([['rId1', `${O_REL}/slideLayout`, '../slideLayouts/slideLayout2.xml'], ['rId2', `${O_REL}/notesSlide`, '../notesSlides/notesSlide4.xml']]) },
    { path: 'ppt/slides/slide5.xml', data: slide5Xml },
    { path: 'ppt/slides/_rels/slide5.xml.rels', data: relsXml([['rId1', `${O_REL}/slideLayout`, '../slideLayouts/slideLayout2.xml'], ['rId2', `${O_REL}/notesSlide`, '../notesSlides/notesSlide5.xml'], ['rId3', `${O_REL}/image`, '../media/image3.png'], ['rId4', `${O_REL}/image`, '../media/image1.png']]) },
    { path: 'ppt/notesSlides/notesSlide1.xml', data: notesXml(1, 'Welcome everyone to the Annual Business Review.') },
    { path: 'ppt/notesSlides/_rels/notesSlide1.xml.rels', data: relsXml([['rId1', `${O_REL}/notesMaster`, '../notesMasters/notesMaster1.xml'], ['rId2', `${O_REL}/slide`, '../slides/slide1.xml']]) },
    { path: 'ppt/notesSlides/notesSlide2.xml', data: notesXml(2, 'Internal speaker memo: mention Q3 2026 Target and margin upside.') },
    { path: 'ppt/notesSlides/_rels/notesSlide2.xml.rels', data: relsXml([['rId1', `${O_REL}/notesMaster`, '../notesMasters/notesMaster1.xml'], ['rId2', `${O_REL}/slide`, '../slides/slide2.xml']]) },
    { path: 'ppt/notesSlides/notesSlide4.xml', data: notesXml(4, 'Highlight North margin lead over South.') },
    { path: 'ppt/notesSlides/_rels/notesSlide4.xml.rels', data: relsXml([['rId1', `${O_REL}/notesMaster`, '../notesMasters/notesMaster1.xml'], ['rId2', `${O_REL}/slide`, '../slides/slide4.xml']]) },
    { path: 'ppt/notesSlides/notesSlide5.xml', data: notesXml(5, 'Backup appendix notes only.') },
    { path: 'ppt/notesSlides/_rels/notesSlide5.xml.rels', data: relsXml([['rId1', `${O_REL}/notesMaster`, '../notesMasters/notesMaster1.xml'], ['rId2', `${O_REL}/slide`, '../slides/slide5.xml']]) },
    { path: 'ppt/media/image1.png', data: logoPng, compress: false },
    { path: 'ppt/media/image2.png', data: heroPng, compress: false },
    { path: 'ppt/media/image3.png', data: appendixPng, compress: false }
  ]
  return buildOoxmlZipBuffer(entries, new Date('2026-12-30T00:00:00Z'))
}
