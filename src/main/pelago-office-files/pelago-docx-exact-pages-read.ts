// Formatting, boundary-hint, and policy-gated `read_file` integration for exact Word page counts.
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { DocxMetrics } from '../pelago-grounding/pelago-docx-format'
import { getActiveWordPageCounter, type WordExactPageCountResult } from './pelago-docx-word-pages'

export const EXACT_PAGES_DOCX_ONLY_NOTE =
  'Note: exact_pages only works on Word (.docx) files; showing normal read output.'

const LOOK_AROUND_EXACT_PAGES_NOTE =
  'Exact page counting with Word is disabled in look-around mode, so the page count is estimated.'

const EXTERNAL_TURN_EXACT_PAGES_NOTE =
  'Exact page counting with Word is only available on turns acting for the owner, so the page count is estimated.'

const PAGE_LINE_RE = /^Pages: .*$/m

/** True when an estimated page count is near 1 page (85%-115%) or >=2 pages with a nearly empty last page (<=20%). */
export function isDocxPageBoundaryEstimate(metrics: DocxMetrics): boolean {
  const p = metrics.pages
  if (p.kind !== 'estimated') {
    return false
  }
  if (p.estimatedPagesFloat >= 0.85 && p.estimatedPagesFloat <= 1.15) {
    return true
  }
  return p.maxPages >= 2 && p.lastPageFillPct <= 20
}

function quoteCliPath(path: string): string {
  return /\s/.test(path) ? `"${path}"` : path
}

/** Short suffix added after the `Pages: ...` estimate in `create_document` when the layout sits near a page boundary. */
export function formatCreateDocumentExactPagesHint(
  metrics: DocxMetrics,
  displayPath: string,
  invokedViaEmployeeCli?: boolean
): string {
  if (!isDocxPageBoundaryEstimate(metrics)) {
    return ''
  }
  if (invokedViaEmployeeCli) {
    return ` \u2014 run pelago bot doc read --file ${quoteCliPath(displayPath)} --exact-pages for the real number`
  }
  return ' \u2014 ask read_file with exact_pages for the real number'
}

/** Formats the exact Word page count line, including last-page fill percentage only when Word supplied it. */
export function formatWordExactPagesLine(pages: number, lastPageFillPct?: number): string {
  const base = `Pages: ${pages} (counted by Word on this computer)`
  if (lastPageFillPct === undefined) {
    return base
  }
  const target = pages === 1 ? 'page' : 'last page'
  return `${base}, ~${lastPageFillPct}% of ${target} used`
}

/** Applies either an exact Word count or a fallback note onto a DOCX Document Map string. */
export function applyExactPagesToDocxDocumentMap(
  documentMap: string | undefined,
  update: { kind: 'exact'; line: string } | { kind: 'note'; message: string }
): string {
  if (update.kind === 'exact') {
    if (!documentMap) {
      return update.line
    }
    return PAGE_LINE_RE.test(documentMap)
      ? documentMap.replace(PAGE_LINE_RE, update.line)
      : `${update.line}\n${documentMap}`
  }
  const noteLine = `Note: ${update.message}`
  if (!documentMap) {
    return noteLine
  }
  return PAGE_LINE_RE.test(documentMap)
    ? documentMap.replace(PAGE_LINE_RE, (matched) => `${matched}\n${noteLine}`)
    : `${documentMap}\n${noteLine}`
}

/** Policy-gated exact page resolution for `read_file` / `pelago bot doc read` on a `.docx` file. */
export async function resolveExactDocxPagesForRead(input: {
  documentMap?: string
  rawDocxBytes?: Uint8Array
  sha256?: string
  displayPath: string
  actsForOwner?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  signal?: AbortSignal
}): Promise<string | undefined> {
  if (input.readOnlyMode != null) {
    return applyExactPagesToDocxDocumentMap(input.documentMap, {
      kind: 'note',
      message: LOOK_AROUND_EXACT_PAGES_NOTE
    })
  }
  if (input.actsForOwner !== true) {
    return applyExactPagesToDocxDocumentMap(input.documentMap, {
      kind: 'note',
      message: EXTERNAL_TURN_EXACT_PAGES_NOTE
    })
  }
  if (!input.rawDocxBytes) {
    return applyExactPagesToDocxDocumentMap(input.documentMap, {
      kind: 'note',
      message: 'Could not inspect the .docx file bytes for Word page counting, so the page count is estimated.'
    })
  }
  const outcome: WordExactPageCountResult = await getActiveWordPageCounter().count({
    bytes: input.rawDocxBytes,
    sha256: input.sha256,
    label: input.displayPath,
    signal: input.signal
  })
  if (outcome.status === 'counted') {
    return applyExactPagesToDocxDocumentMap(input.documentMap, {
      kind: 'exact',
      line: formatWordExactPagesLine(outcome.pages, outcome.lastPageFillPct)
    })
  }
  return applyExactPagesToDocxDocumentMap(input.documentMap, {
    kind: 'note',
    message: outcome.message
  })
}
