// Removes deleted shape animation targets (<p:spTgt spid="...">) and <p:bldLst> entries while preserving <p:transition> and other shapes' timing.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan,
  type XmlTextEdit
} from '../pelago-office-files/pelago-docx-xml-span'

const BEHAVIOR_TAGS = new Set([
  'set', 'anim', 'animClr', 'animEffect', 'animMotion', 'animRot', 'animScale', 'cmd', 'audio', 'video'
])
const CONTAINER_TAGS = new Set(['par', 'seq', 'excl'])
const BLD_ENTRY_TAGS = new Set(['bldP', 'bldDgm', 'bldOleChart', 'bldGraphic'])
const COND_LIST_TAGS = new Set(['stCondLst', 'endCondLst', 'prevCondLst', 'nextCondLst'])

function subtreeTargetsSpid(xml: string, span: XmlSpan, spid: string): boolean {
  for (const spTgt of findElementSpans(xml, new Set(['spTgt']), {
    rangeStart: span.openEnd,
    rangeEnd: span.closeStart
  })) {
    if ((extractXmlAttr(spTgt.attrs, 'spid') ?? '').trim() === spid) {
      return true
    }
  }
  return false
}

function collectCtnIds(xml: string, span: XmlSpan, into: Set<string>): void {
  for (const cTn of findElementSpans(xml, new Set(['cTn']), {
    rangeStart: span.start,
    rangeEnd: span.end
  })) {
    const id = (extractXmlAttr(cTn.attrs, 'id') ?? '').trim()
    if (id) {
      into.add(id)
    }
  }
}

function cleanCondList(
  xml: string,
  listSpan: XmlSpan,
  spid: string,
  removedCtnIds: ReadonlySet<string>
): { xml: string; removedAnyTrigger: boolean; empty: boolean } {
  const conds = findDirectChildSpans(xml, listSpan.openEnd, listSpan.closeStart)
  const edits: XmlTextEdit[] = []
  let keptCount = 0
  let removedTrigger = false
  for (const cond of conds) {
    if (cond.localName !== 'cond') {
      keptCount += 1
      continue
    }
    const hitsSpid = subtreeTargetsSpid(xml, cond, spid)
    const hitsDeletedTn =
      removedCtnIds.size > 0 &&
      findElementSpans(xml, new Set(['tn']), {
        rangeStart: cond.openEnd,
        rangeEnd: cond.closeStart
      }).some((tn) => removedCtnIds.has((extractXmlAttr(tn.attrs, 'val') ?? '').trim()))
    if (hitsSpid || hitsDeletedTn) {
      edits.push({ start: cond.start, end: cond.end, replacement: '' })
      if (hitsSpid) {
        removedTrigger = true
      }
    } else {
      keptCount += 1
    }
  }
  if (edits.length === 0) {
    return { xml: xml.slice(listSpan.start, listSpan.end), removedAnyTrigger: false, empty: keptCount === 0 }
  }
  if (keptCount === 0) {
    return { xml: '', removedAnyTrigger: removedTrigger, empty: true }
  }
  const sliced = applySpanEdits(
    xml.slice(listSpan.start, listSpan.end),
    edits.map((e) => ({ start: e.start - listSpan.start, end: e.end - listSpan.start, replacement: e.replacement }))
  )
  return { xml: sliced, removedAnyTrigger: removedTrigger, empty: false }
}

function cleanTimeNode(
  xml: string,
  nodeSpan: XmlSpan,
  spid: string,
  removedCtnIds: Set<string>
): { xml: string; removed: boolean } {
  if (BEHAVIOR_TAGS.has(nodeSpan.localName)) {
    if (subtreeTargetsSpid(xml, nodeSpan, spid)) {
      collectCtnIds(xml, nodeSpan, removedCtnIds)
      return { xml: '', removed: true }
    }
    return { xml: xml.slice(nodeSpan.start, nodeSpan.end), removed: false }
  }
  if (!CONTAINER_TAGS.has(nodeSpan.localName)) {
    return { xml: xml.slice(nodeSpan.start, nodeSpan.end), removed: false }
  }

  const children = findDirectChildSpans(xml, nodeSpan.openEnd, nodeSpan.closeStart)
  const edits: XmlTextEdit[] = []
  let shouldDropContainer = false

  for (const child of children) {
    if (COND_LIST_TAGS.has(child.localName)) {
      const cleaned = cleanCondList(xml, child, spid, removedCtnIds)
      if (cleaned.xml !== xml.slice(child.start, child.end)) {
        edits.push({ start: child.start, end: child.end, replacement: cleaned.xml })
      }
      continue
    }
    if (child.localName !== 'cTn') {
      continue
    }
    const ctnChildren = findDirectChildSpans(xml, child.openEnd, child.closeStart)
    const ctnEdits: XmlTextEdit[] = []
    for (const sub of ctnChildren) {
      if (sub.localName === 'stCondLst' || sub.localName === 'endCondLst') {
        const cleaned = cleanCondList(xml, sub, spid, removedCtnIds)
        if (cleaned.removedAnyTrigger && cleaned.empty && sub.localName === 'stCondLst') {
          shouldDropContainer = true
        }
        if (cleaned.xml !== xml.slice(sub.start, sub.end)) {
          ctnEdits.push({ start: sub.start, end: sub.end, replacement: cleaned.xml })
        }
      } else if (sub.localName === 'endSync') {
        if (subtreeTargetsSpid(xml, sub, spid)) {
          ctnEdits.push({ start: sub.start, end: sub.end, replacement: '' })
        }
      } else if (sub.localName === 'childTnLst') {
        const grandChildren = findDirectChildSpans(xml, sub.openEnd, sub.closeStart)
        if (grandChildren.length === 0) {
          continue
        }
        const subEdits: XmlTextEdit[] = []
        let kept = 0
        for (const gc of grandChildren) {
          const res = cleanTimeNode(xml, gc, spid, removedCtnIds)
          if (res.removed) {
            subEdits.push({ start: gc.start, end: gc.end, replacement: '' })
          } else {
            kept += 1
            if (res.xml !== xml.slice(gc.start, gc.end)) {
              subEdits.push({ start: gc.start, end: gc.end, replacement: res.xml })
            }
          }
        }
        if (kept === 0) {
          shouldDropContainer = true
        } else if (subEdits.length > 0) {
          const nextChildTnLst = applySpanEdits(
            xml.slice(sub.start, sub.end),
            subEdits.map((e) => ({ start: e.start - sub.start, end: e.end - sub.start, replacement: e.replacement }))
          )
          ctnEdits.push({ start: sub.start, end: sub.end, replacement: nextChildTnLst })
        }
      }
    }
    if (ctnEdits.length > 0 && !shouldDropContainer) {
      const nextCtn = applySpanEdits(
        xml.slice(child.start, child.end),
        ctnEdits.map((e) => ({ start: e.start - child.start, end: e.end - child.start, replacement: e.replacement }))
      )
      edits.push({ start: child.start, end: child.end, replacement: nextCtn })
    }
  }

  if (shouldDropContainer) {
    collectCtnIds(xml, nodeSpan, removedCtnIds)
    return { xml: '', removed: true }
  }
  if (edits.length === 0) {
    return { xml: xml.slice(nodeSpan.start, nodeSpan.end), removed: false }
  }
  const nextNode = applySpanEdits(
    xml.slice(nodeSpan.start, nodeSpan.end),
    edits.map((e) => ({ start: e.start - nodeSpan.start, end: e.end - nodeSpan.start, replacement: e.replacement }))
  )
  return { xml: nextNode, removed: false }
}

function cleanBldLst(xml: string, bldSpan: XmlSpan, spid: string): string {
  const children = findDirectChildSpans(xml, bldSpan.openEnd, bldSpan.closeStart)
  const edits: XmlTextEdit[] = []
  let kept = 0
  for (const child of children) {
    if (BLD_ENTRY_TAGS.has(child.localName) && (extractXmlAttr(child.attrs, 'spid') ?? '').trim() === spid) {
      edits.push({ start: child.start, end: child.end, replacement: '' })
    } else {
      kept += 1
    }
  }
  if (edits.length === 0) {
    return xml.slice(bldSpan.start, bldSpan.end)
  }
  if (kept === 0) {
    return ''
  }
  return applySpanEdits(
    xml.slice(bldSpan.start, bldSpan.end),
    edits.map((e) => ({ start: e.start - bldSpan.start, end: e.end - bldSpan.start, replacement: e.replacement }))
  )
}

/** Prunes `<p:timing>` references to a deleted `shapeId` without touching `<p:transition>` or other shapes' animations. */
export function pruneTimingForDeletedShape(slideXml: string, shapeId: string): string {
  const spid = shapeId.trim()
  if (!spid) {
    return slideXml
  }
  const timingSpan = findElementSpans(slideXml, new Set(['timing']))[0]
  if (!timingSpan) {
    return slideXml
  }

  let timingXml = slideXml.slice(timingSpan.start, timingSpan.end)
  const removedCtnIds = new Set<string>()

  // Repeat up to 4 passes so cascading `<p:cond><p:tn val="..."/></p:cond>` deletions also prune empty wrappers.
  for (let pass = 0; pass < 4; pass += 1) {
    const prevIdsSize = removedCtnIds.size
    const rootSpan = findElementSpans(timingXml, new Set(['timing']))[0]
    if (!rootSpan) {
      break
    }
    const children = findDirectChildSpans(timingXml, rootSpan.openEnd, rootSpan.closeStart)
    const edits: XmlTextEdit[] = []
    let tnLstEmptied = false

    for (const child of children) {
      if (child.localName === 'tnLst') {
        const tnNodes = findDirectChildSpans(timingXml, child.openEnd, child.closeStart)
        if (tnNodes.length === 0) {
          tnLstEmptied = true
          continue
        }
        const tnEdits: XmlTextEdit[] = []
        let kept = 0
        for (const tn of tnNodes) {
          const cleaned = cleanTimeNode(timingXml, tn, spid, removedCtnIds)
          if (cleaned.removed) {
            tnEdits.push({ start: tn.start, end: tn.end, replacement: '' })
          } else {
            kept += 1
            if (cleaned.xml !== timingXml.slice(tn.start, tn.end)) {
              tnEdits.push({ start: tn.start, end: tn.end, replacement: cleaned.xml })
            }
          }
        }
        if (kept === 0) {
          tnLstEmptied = true
        } else if (tnEdits.length > 0) {
          const nextTnLst = applySpanEdits(
            timingXml.slice(child.start, child.end),
            tnEdits.map((e) => ({ start: e.start - child.start, end: e.end - child.start, replacement: e.replacement }))
          )
          edits.push({ start: child.start, end: child.end, replacement: nextTnLst })
        }
      } else if (child.localName === 'bldLst') {
        const nextBld = cleanBldLst(timingXml, child, spid)
        if (nextBld !== timingXml.slice(child.start, child.end)) {
          edits.push({ start: child.start, end: child.end, replacement: nextBld })
        }
      }
    }

    if (tnLstEmptied) {
      return slideXml.slice(0, timingSpan.start) + slideXml.slice(timingSpan.end)
    }
    if (edits.length > 0) {
      timingXml = applySpanEdits(timingXml, edits)
    }
    if (removedCtnIds.size === prevIdsSize && edits.length === 0) {
      break
    }
  }

  return timingXml === slideXml.slice(timingSpan.start, timingSpan.end)
    ? slideXml
    : slideXml.slice(0, timingSpan.start) + timingXml + slideXml.slice(timingSpan.end)
}
