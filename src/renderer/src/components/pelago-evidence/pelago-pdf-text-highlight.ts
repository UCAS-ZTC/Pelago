// Target-page PDF.js text-layer highlighter for source-grounding Evidence reveal.
const PDF_REVEAL_MARK_ATTR = 'data-pelago-pdf-reveal'

type NormalizedCharMap = {
  readonly normalized: string
  readonly spanIdx: number[]
  readonly charOffset: number[]
}

function normalizeTextWithMap(spans: readonly HTMLElement[]): NormalizedCharMap {
  let normalized = ''
  const spanIdx: number[] = []
  const charOffset: number[] = []
  let prevWasSpace = true

  for (let s = 0; s < spans.length; s += 1) {
    const raw = spans[s]!.textContent ?? ''
    if (!raw) {
      continue
    }
    if (!prevWasSpace && normalized.length > 0 && !/^\s/.test(raw)) {
      // Insert virtual word boundary between adjacent PDF text spans when they don't carry whitespace.
      const lastChar = normalized.at(-1) ?? ''
      const firstChar = raw[0] ?? ''
      if (/[A-Za-z0-9]/.test(lastChar) && /[A-Za-z0-9]/.test(firstChar)) {
        normalized += ' '
        spanIdx.push(s)
        charOffset.push(0)
        prevWasSpace = true
      }
    }
    for (let i = 0; i < raw.length; i += 1) {
      const ch = raw[i]!
      if (/\s/.test(ch)) {
        if (!prevWasSpace) {
          normalized += ' '
          spanIdx.push(s)
          charOffset.push(i)
          prevWasSpace = true
        }
      } else {
        normalized += ch.toLowerCase()
        spanIdx.push(s)
        charOffset.push(i)
        prevWasSpace = false
      }
    }
  }
  return { normalized: normalized.trimEnd(), spanIdx, charOffset }
}

function normalizeQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase()
}

function findMatchBounds(
  haystack: string,
  needle: string
): { start: number; end: number } | null {
  if (!needle) {
    return null
  }
  const exact = haystack.indexOf(needle)
  if (exact !== -1) {
    return { start: exact, end: exact + needle.length }
  }
  // Fallback: remove spaces when PDF text spans break mid-word or CJK lacks spaces.
  const compactNeedle = needle.replace(/\s+/g, '')
  if (compactNeedle.length >= 2) {
    let compactHay = ''
    const compactToOrig: number[] = []
    for (let i = 0; i < haystack.length; i += 1) {
      if (haystack[i] !== ' ') {
        compactHay += haystack[i]!
        compactToOrig.push(i)
      }
    }
    const compactIdx = compactHay.indexOf(compactNeedle)
    if (compactIdx !== -1) {
      const start = compactToOrig[compactIdx]!
      const end = compactToOrig[compactIdx + compactNeedle.length - 1]! + 1
      return { start, end }
    }
  }
  return null
}

function wrapSpanSubstring(span: HTMLElement, startOffset: number, endOffset: number): HTMLElement | null {
  const text = span.textContent ?? ''
  if (!text) {
    return null
  }
  const safeStart = Math.max(0, Math.min(text.length, startOffset))
  const safeEnd = Math.max(safeStart, Math.min(text.length, endOffset))
  if (safeEnd <= safeStart) {
    return null
  }
  const doc = span.ownerDocument
  const frag = doc.createDocumentFragment()
  if (safeStart > 0) {
    frag.appendChild(doc.createTextNode(text.slice(0, safeStart)))
  }
  const mark = doc.createElement('mark')
  mark.setAttribute(PDF_REVEAL_MARK_ATTR, 'true')
  mark.style.backgroundColor = 'color-mix(in srgb, var(--markdown-search-match) 42%, transparent)'
  mark.style.color = 'inherit'
  mark.style.borderRadius = '2px'
  mark.style.boxShadow = '0 0 0 1px color-mix(in srgb, var(--annotation-highlight) 85%, transparent)'
  mark.textContent = text.slice(safeStart, safeEnd)
  frag.appendChild(mark)
  if (safeEnd < text.length) {
    frag.appendChild(doc.createTextNode(text.slice(safeEnd)))
  }
  span.replaceChildren(frag)
  return mark
}

export function clearPdfRevealHighlights(viewerDiv: HTMLElement): void {
  const marks = viewerDiv.querySelectorAll<HTMLElement>(`mark[${PDF_REVEAL_MARK_ATTR}="true"]`)
  for (const mark of marks) {
    const parent = mark.parentNode
    if (!parent) {
      continue
    }
    parent.replaceChild(mark.ownerDocument.createTextNode(mark.textContent ?? ''), mark)
    parent.normalize()
  }
}

/**
 * Highlights `matchedText` inside the rendered pdf.js `.textLayer` of a specific 1-based page
 * without changing `currentPageNumber`. Returns true when at least one mark was applied.
 */
export function highlightPdfPageMatchedText(
  viewerDiv: HTMLElement,
  pageNumber: number,
  matchedText: string
): boolean {
  const needle = normalizeQuery(matchedText)
  if (!needle) {
    return false
  }
  clearPdfRevealHighlights(viewerDiv)
  const pageEl = viewerDiv.querySelector<HTMLElement>(`.page[data-page-number="${pageNumber}"]`)
  const textLayer = pageEl?.querySelector<HTMLElement>('.textLayer')
  if (!textLayer) {
    return false
  }
  const spans = Array.from(textLayer.querySelectorAll<HTMLElement>('span')).filter(
    (s) => (s.textContent ?? '').length > 0
  )
  if (spans.length === 0) {
    return false
  }
  const mapped = normalizeTextWithMap(spans)
  const bounds = findMatchBounds(mapped.normalized, needle)
  if (!bounds) {
    return false
  }

  const perSpanRanges = new Map<number, { start: number; end: number }>()
  for (let i = bounds.start; i < bounds.end && i < mapped.spanIdx.length; i += 1) {
    const sIdx = mapped.spanIdx[i]!
    const offset = mapped.charOffset[i]!
    const existing = perSpanRanges.get(sIdx)
    if (!existing) {
      perSpanRanges.set(sIdx, { start: offset, end: offset + 1 })
    } else {
      existing.start = Math.min(existing.start, offset)
      existing.end = Math.max(existing.end, offset + 1)
    }
  }

  let firstMark: HTMLElement | null = null
  for (const [sIdx, range] of perSpanRanges) {
    const span = spans[sIdx]
    if (!span) {
      continue
    }
    const mark = wrapSpanSubstring(span, range.start, range.end)
    if (mark && !firstMark) {
      firstMark = mark
    }
  }
  if (firstMark && typeof firstMark.scrollIntoView === 'function') {
    firstMark.scrollIntoView({ block: 'center', inline: 'nearest' })
  }
  return firstMark !== null
}
