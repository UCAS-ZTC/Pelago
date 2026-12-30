// OOXML Word field-aware text extraction: replaces dynamic PAGE/NUMPAGES/SECTIONPAGES cached values with placeholders.
import { decodeXmlEntities, extractXmlAttr, scanXmlElements } from './pelago-ooxml-xml-scan'

export const DOCX_PAGE_PLACEHOLDER = '{page}'
export const DOCX_NUMPAGES_PLACEHOLDER = '{total pages}'
export const DOCX_SECTIONPAGES_PLACEHOLDER = '{section pages}'

const FIELD_SCAN_TAGS = new Set(['fldSimple', 'fldChar', 'instrText', 't', 'tab', 'br', 'cr'])
const PAGE_FIELD_INSTR_RE = /^\s*(PAGE|NUMPAGES|SECTIONPAGES)(?=$|[\s\\])/i
const MAX_FIELD_NESTING = 16
// ASCII-safe escapes so headless `orcad` bundles stay pure ASCII.
const PURE_PAGE_LINE_STRIP_RE =
  /\{(?:page|total pages|section pages)\}|\b(?:page|pages|of|total|section)\b|[\u7b2c\u9875\u9801\u5171\u672c\u8282\u7bc0\u603b\u7e3d\s/|\\\-_\u2013\u2014\u00b7.,:;\uff1a\uff0c\u3002()[\]\uff08\uff09]+/gi

type ComplexFieldFrame = {
  instr: string
  phase: 'instr' | 'result'
  placeholder: string | null
  suppressResult: boolean
}

/** Returns the unified placeholder for PAGE / NUMPAGES / SECTIONPAGES instructions, or null for all other fields. */
export function classifyDocxPageFieldInstruction(instr: string): string | null {
  const match = PAGE_FIELD_INSTR_RE.exec(instr)
  if (!match) {
    return null
  }
  const keyword = match[1]!.toUpperCase()
  if (keyword === 'PAGE') {
    return DOCX_PAGE_PLACEHOLDER
  }
  if (keyword === 'NUMPAGES') {
    return DOCX_NUMPAGES_PLACEHOLDER
  }
  return DOCX_SECTIONPAGES_PLACEHOLDER
}

function areFramesVisible(stack: readonly ComplexFieldFrame[]): boolean {
  return stack.every((frame) => frame.phase === 'result' && !frame.suppressResult)
}

function walkInlineXmlWithFields(
  xml: string,
  stack: ComplexFieldFrame[],
  state: { out: string; hasPageField: boolean },
  depth: number
): void {
  if (!xml || depth > MAX_FIELD_NESTING) {
    return
  }
  scanXmlElements(xml, FIELD_SCAN_TAGS, (el) => {
    if (el.localName === 'fldSimple') {
      const rawInstr = extractXmlAttr(el.attrs, 'w:instr') ?? extractXmlAttr(el.attrs, 'instr') ?? ''
      const placeholder = classifyDocxPageFieldInstruction(rawInstr)
      if (placeholder) {
        state.hasPageField = true
        if (areFramesVisible(stack)) {
          state.out += placeholder
        }
        return
      }
      if (el.inner && areFramesVisible(stack)) {
        walkInlineXmlWithFields(el.inner, stack, state, depth + 1)
      }
      return
    }
    if (el.localName === 'fldChar') {
      const kind = (
        extractXmlAttr(el.attrs, 'w:fldCharType') ??
        extractXmlAttr(el.attrs, 'fldCharType') ??
        ''
      ).toLowerCase()
      if (kind === 'begin') {
        if (stack.length < MAX_FIELD_NESTING) {
          stack.push({ instr: '', phase: 'instr', placeholder: null, suppressResult: false })
        }
      } else if (kind === 'separate') {
        const top = stack.at(-1)
        if (top && top.phase === 'instr') {
          const placeholder = classifyDocxPageFieldInstruction(top.instr)
          top.placeholder = placeholder
          top.phase = 'result'
          if (placeholder) {
            state.hasPageField = true
            top.suppressResult = true
            if (areFramesVisible(stack.slice(0, -1))) {
              state.out += placeholder
            }
          }
        }
      } else if (kind === 'end') {
        const top = stack.pop()
        // Valid OOXML allows `begin` + `instrText` + `end` with no `separate`/cached value.
        if (top && top.phase === 'instr') {
          const placeholder = classifyDocxPageFieldInstruction(top.instr)
          if (placeholder) {
            state.hasPageField = true
            if (areFramesVisible(stack)) {
              state.out += placeholder
            }
          }
        }
      }
      return
    }
    if (el.localName === 'instrText') {
      const top = stack.at(-1)
      if (top && top.phase === 'instr' && el.inner) {
        top.instr += decodeXmlEntities(el.inner)
      }
      return
    }
    if (!areFramesVisible(stack)) {
      return
    }
    if (el.localName === 't') {
      if (el.inner) {
        state.out += decodeXmlEntities(el.inner)
      }
    } else if (el.localName === 'tab') {
      state.out += '\t'
    } else {
      state.out += '\n'
    }
  })
}

/** Extracts visible paragraph text, substituting PAGE/NUMPAGES/SECTIONPAGES cached numbers with dynamic placeholders. */
export function extractDocxParagraphTextWithFields(
  innerXml: string | null
): { text: string; hasPageField: boolean } {
  if (!innerXml) {
    return { text: '', hasPageField: false }
  }
  const state = { out: '', hasPageField: false }
  walkInlineXmlWithFields(innerXml, [], state, 0)
  return {
    text: state.out
      .replace(/\r\n?/g, '\n')
      .replace(/[^\S\n\t]+/g, ' ')
      .trim(),
    hasPageField: state.hasPageField
  }
}

/** True when a header/footer paragraph containing page fields carries no other static label text. */
export function isPureDocxPageNumberLine(normalizedText: string): boolean {
  return normalizedText.replace(PURE_PAGE_LINE_STRIP_RE, '').trim().length === 0
}
