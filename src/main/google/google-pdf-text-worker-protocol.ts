// Worker protocol for off-main-thread PDF text extraction (`google-pdf-text-worker-entry.ts`).
export type PdfTextExtractOptions = {
  /** Optional 1-based inclusive start page (defaults to 1). */
  startPage?: number
  /** Optional 1-based inclusive end page (clamped by total pages & `maxPages`). */
  endPage?: number
  maxPages?: number
  maxTextBytes?: number
  /** Page marker label (default `'page'` for Google Drive compatibility; `'Page'` for Pelago grounding). */
  headerPrefix?: 'page' | 'Page'
  /** Escapes literal body lines matching `--- Page N ---` so untrusted PDFs cannot spoof page citations. */
  escapeHeaderMarkers?: boolean
  /** Return empty-text pages instead of throwing so callers can trigger Vision OCR on scanned PDFs. */
  allowEmptyText?: boolean
  /** Extract up to 60 embedded PDF bookmarks/headings for long-document navigation. */
  includeOutline?: boolean
}

export type PdfPageLineRange = {
  page: number
  lineStart: number
  lineEnd: number
}

export type PdfPageCharCount = {
  page: number
  chars: number
}

export type PdfOutlineItem = {
  title: string
  page: number
  level: number
}

export type PdfTextWorkerRequest = {
  id: number
  data: Uint8Array
  options?: PdfTextExtractOptions
}

export type PdfTextWorkerResponse =
  | {
      id: number
      ok: true
      text: string
      pages: number
      pageLineRanges: PdfPageLineRange[]
      truncated: boolean
      pageCharCounts: PdfPageCharCount[]
      outline?: PdfOutlineItem[]
    }
  | { id: number; ok: false; error: string }
