// Worker protocol for off-main-thread PDF text extraction (`google-pdf-text-worker-entry.ts`).
export type PdfTextExtractOptions = {
  maxPages?: number
  maxTextBytes?: number
  /** Page marker label (default `'page'` for Google Drive compatibility; `'Page'` for Pelago grounding). */
  headerPrefix?: 'page' | 'Page'
  /** Escapes literal body lines matching `--- Page N ---` so untrusted PDFs cannot spoof page citations. */
  escapeHeaderMarkers?: boolean
}

export type PdfPageLineRange = {
  page: number
  lineStart: number
  lineEnd: number
}

export type PdfTextWorkerRequest = {
  id: number
  data: Uint8Array
  options?: PdfTextExtractOptions
}

export type PdfTextWorkerResponse =
  | { id: number; ok: true; text: string; pages: number; pageLineRanges: PdfPageLineRange[] }
  | { id: number; ok: false; error: string }
