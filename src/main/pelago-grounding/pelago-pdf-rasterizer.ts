// Electron-free host port for off-main-thread / offscreen scanned PDF page rasterization.
export const PELAGO_PDF_OCR_MAX_PAGES = 12
export const PELAGO_PDF_OCR_MAX_EDGE_PX = 1600
export const PELAGO_PDF_OCR_MAX_IMAGE_BYTES = 1_500_000
export const PELAGO_PDF_OCR_TIMEOUT_MS = 45_000

export type PdfRasterizedPage = {
  pageNumber: number
  mediaType: 'image/jpeg' | 'image/png'
  dataBase64: string
  width: number
  height: number
}

export type PdfRasterizeRequest = {
  data: Uint8Array
  pageNumbers: readonly number[]
  maxEdgePx?: number
  jpegQuality?: number
  timeoutMs?: number
  signal?: AbortSignal
}

export type PdfRasterizeResult =
  | { ok: true; totalPages: number; pages: PdfRasterizedPage[] }
  | { ok: false; unavailable?: boolean; error: string }

export type HostPdfPageRasterizerFn = (req: PdfRasterizeRequest) => Promise<PdfRasterizeResult>

let hostRasterizer: HostPdfPageRasterizerFn | null = null

/** Installs the Electron desktop offscreen PDF page rasterizer at host startup. */
export function setHostPdfPageRasterizer(fn: HostPdfPageRasterizerFn | null): void {
  hostRasterizer = fn
}

export function getHostPdfPageRasterizer(): HostPdfPageRasterizerFn | null {
  return hostRasterizer
}

/** Rasterizes selected PDF pages to bounded base64 JPEG/PNG images via the installed desktop host port. */
export async function rasterizePdfPages(req: PdfRasterizeRequest): Promise<PdfRasterizeResult> {
  if (!hostRasterizer) {
    return {
      ok: false,
      unavailable: true,
      error: 'Scanned PDF page rasterizer is only available in the Pelago desktop runtime.'
    }
  }
  return hostRasterizer(req)
}
