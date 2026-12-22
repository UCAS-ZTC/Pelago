// Bounded PDF outline/bookmark extractor helper for `google-pdf-text.ts`.
import type { PdfOutlineItem } from './google-pdf-text-worker-protocol'

const MAX_OUTLINE_ITEMS = 60
const MAX_OUTLINE_DEPTH = 4
const MAX_OUTLINE_VISITED_NODES = 500

type PdfJsDocLike = {
  numPages: number
  getOutline?(): Promise<unknown[] | null>
  getDestination?(dest: string): Promise<unknown[] | null>
  getPageIndex?(ref: unknown): Promise<number>
}

async function resolveDestPageNumber(doc: PdfJsDocLike, rawDest: unknown): Promise<number | null> {
  if (!rawDest) {
    return null
  }
  let destArr: unknown[] | null = null
  if (typeof rawDest === 'string' && doc.getDestination) {
    destArr = await doc.getDestination(rawDest).catch(() => null)
  } else if (Array.isArray(rawDest)) {
    destArr = rawDest
  }
  if (!destArr || destArr.length === 0) {
    return null
  }
  const ref = destArr[0]
  if (typeof ref === 'number' && Number.isInteger(ref)) {
    const page = ref + 1
    return page >= 1 && page <= doc.numPages ? page : null
  }
  if (ref && typeof ref === 'object' && doc.getPageIndex) {
    const idx = await doc.getPageIndex(ref).catch(() => -1)
    const page = idx + 1
    return page >= 1 && page <= doc.numPages ? page : null
  }
  return null
}

/** Extracts up to 60 bookmarks with 1-based page numbers without ever failing the parent PDF read. */
export async function extractPdfOutlineBounded(doc: PdfJsDocLike): Promise<PdfOutlineItem[]> {
  if (!doc.getOutline) {
    return []
  }
  let roots: unknown[] | null = null
  try {
    roots = await doc.getOutline()
  } catch {
    return []
  }
  if (!Array.isArray(roots) || roots.length === 0) {
    return []
  }
  const out: PdfOutlineItem[] = []
  let visitedNodes = 0
  const walk = async (nodes: readonly unknown[], level: number): Promise<void> => {
    if (level > MAX_OUTLINE_DEPTH || out.length >= MAX_OUTLINE_ITEMS || visitedNodes >= MAX_OUTLINE_VISITED_NODES) {
      return
    }
    for (const node of nodes) {
      if (out.length >= MAX_OUTLINE_ITEMS || visitedNodes >= MAX_OUTLINE_VISITED_NODES) {
        return
      }
      visitedNodes += 1
      if (!node || typeof node !== 'object') {
        continue
      }
      const rec = node as { title?: unknown; dest?: unknown; items?: unknown }
      const title =
        typeof rec.title === 'string'
          ? rec.title.replace(/[\r\n\t]+/g, ' ').replace(/\p{Cc}/gu, '').trim().slice(0, 140)
          : ''
      if (title) {
        const page = await resolveDestPageNumber(doc, rec.dest)
        if (page !== null) {
          out.push({ title, page, level })
        }
      }
      if (Array.isArray(rec.items) && rec.items.length > 0) {
        await walk(rec.items, level + 1)
      }
    }
  }
  await walk(roots, 1)
  return out
}
