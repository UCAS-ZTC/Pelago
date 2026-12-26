// Isolated LibreOffice headless `.pptx -> .pdf -> per-slide PNGs` renderer with 60s idle process cleanup & timeout guard.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { PelagoPresentationRendererStatusKind } from '../../shared/pelago-presentations/pelago-presentation-types'
import {
  rasterizePdfPages,
  type HostPdfPageRasterizerFn
} from '../pelago-grounding/pelago-pdf-rasterizer'
import {
  detectLibreOfficeRenderer,
  downloadVerifiedLibreOfficeArchive,
  type LibreOfficeInstallSpec,
  type PresentationRendererDetection
} from './pelago-presentation-renderer-install'

export {
  detectLibreOfficeRenderer,
  downloadVerifiedLibreOfficeArchive,
  type LibreOfficeInstallSpec,
  type PresentationRendererDetection
}

export const PELAGO_RENDERER_DEFAULT_TIMEOUT_MS = 90_000
export const PELAGO_RENDERER_IDLE_CLEANUP_MS = 60_000

export type RenderedSlideImage = {
  slideNumber: number
  slideId: string
  mediaType: 'image/png' | 'image/jpeg'
  dataBase64: string
}

export type PresentationRenderResult =
  | { ok: true; status: 'ready'; images: RenderedSlideImage[]; rendererPath: string }
  | { ok: false; status: Exclude<PelagoPresentationRendererStatusKind, 'ready'>; reason: string }

const activeProcesses = new Set<ChildProcess>()
let idleCleanupTimer: ReturnType<typeof setTimeout> | undefined

function cancelIdleProcessCleanup(): void {
  if (idleCleanupTimer) {
    clearTimeout(idleCleanupTimer)
    idleCleanupTimer = undefined
  }
}

function scheduleIdleProcessCleanup(): void {
  cancelIdleProcessCleanup()
  if (activeProcesses.size > 0) {
    return
  }
  idleCleanupTimer = setTimeout(() => {
    idleCleanupTimer = undefined
    if (activeProcesses.size === 0) {
      shutdownPresentationRenderers()
    }
  }, PELAGO_RENDERER_IDLE_CLEANUP_MS)
  idleCleanupTimer.unref?.()
}

/** Exported for regression testing: ensures idle cleanup never arms or fires while renders are active. */
export function getActivePresentationRendererCount(): number {
  return activeProcesses.size
}

/** Terminates any lingering headless LibreOffice helper processes and clears the 60s idle timer. */
export function shutdownPresentationRenderers(): void {
  if (idleCleanupTimer) {
    clearTimeout(idleCleanupTimer)
    idleCleanupTimer = undefined
  }
  for (const child of activeProcesses) {
    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill('SIGTERM')
      } catch {
        // Ignore already-exited process.
      }
    }
  }
  activeProcesses.clear()
}

function spawnBounded(
  command: string,
  args: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
  spawnFn: typeof spawn = spawn
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Presentation rendering aborted.'))
      return
    }
    const child = spawnFn(command, [...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    cancelIdleProcessCleanup()
    activeProcesses.add(child)
    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []
    let settled = false

    const finish = (fn: () => void) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      activeProcesses.delete(child)
      if (activeProcesses.size === 0) {
        scheduleIdleProcessCleanup()
      }
      fn()
    }
    const killChild = () => {
      try {
        child.kill('SIGKILL')
      } catch {
        // Ignore already-closed child.
      }
    }
    const onAbort = () => {
      killChild()
      finish(() => reject(new Error('Presentation rendering aborted.')))
    }
    const timer = setTimeout(() => {
      killChild()
      finish(() => reject(new Error(`LibreOffice rendering timed out after ${timeoutMs}ms.`)))
    }, timeoutMs)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout?.on('data', (chunk: Buffer) => stdoutChunks.push(chunk.toString('utf8')))
    child.stderr?.on('data', (chunk: Buffer) => stderrChunks.push(chunk.toString('utf8')))
    child.once('error', (err) => finish(() => reject(err)))
    child.once('close', (code) => {
      const stdout = stdoutChunks.join('')
      const stderr = stderrChunks.join('')
      if (code === 0) {
        finish(() => resolve({ stdout, stderr }))
      } else {
        finish(() => reject(new Error(`Renderer exited with code ${code}: ${stderr || stdout}`)))
      }
    })
  })
}

async function tryPdftoppmRasterize(
  pdfPath: string,
  outDir: string,
  slideIds: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal
): Promise<RenderedSlideImage[] | null> {
  const prefix = join(outDir, 'slide')
  try {
    await spawnBounded('pdftoppm', ['-png', '-r', '150', pdfPath, prefix], timeoutMs, signal)
  } catch {
    return null
  }
  const files = (await readdir(outDir))
    .filter((f) => /^slide-\d+\.png$/i.test(f))
    .toSorted((a, b) => Number.parseInt(a.replace(/\D+/g, ''), 10) - Number.parseInt(b.replace(/\D+/g, ''), 10))
  if (files.length !== slideIds.length) {
    return null
  }
  const images: RenderedSlideImage[] = []
  for (let i = 0; i < files.length; i += 1) {
    const raw = await readFile(join(outDir, files[i]!))
    images.push({
      slideNumber: i + 1,
      slideId: slideIds[i]!,
      mediaType: 'image/png',
      dataBase64: raw.toString('base64')
    })
  }
  return images
}

/** Converts a `.pptx` buffer to per-slide PNGs via headless LibreOffice in an isolated temp dir, degrading cleanly if unavailable. */
export async function renderPptxBufferToSlideImages(args: {
  pptxBuffer: Uint8Array
  slideIds: readonly string[]
  explicitRendererPath?: string
  timeoutMs?: number
  signal?: AbortSignal
  spawnFn?: typeof spawn
  pdfRasterizer?: HostPdfPageRasterizerFn
  customRenderer?: (input: {
    pptxBuffer: Uint8Array
    slideIds: readonly string[]
  }) => Promise<PresentationRenderResult>
}): Promise<PresentationRenderResult> {
  if (args.customRenderer) {
    return args.customRenderer({ pptxBuffer: args.pptxBuffer, slideIds: args.slideIds })
  }
  const detection = await detectLibreOfficeRenderer({ explicitPath: args.explicitRendererPath })
  if (!detection.available || !detection.executablePath) {
    return {
      ok: false,
      status: 'libreoffice_unavailable',
      reason:
        'LibreOffice (soffice) is not installed locally. Install LibreOffice or set PELAGO_LIBREOFFICE_PATH to enable pixel-level visual QA.'
    }
  }
  const timeoutMs = args.timeoutMs ?? PELAGO_RENDERER_DEFAULT_TIMEOUT_MS
  const workDir = await mkdtemp(join(tmpdir(), `pelago-pptx-render-${randomUUID().slice(0, 8)}-`))
  const profileDir = join(workDir, 'profile')
  const pdfDir = join(workDir, 'pdf')
  const pngDir = join(workDir, 'png')
  const pptxPath = join(workDir, 'deck.pptx')
  try {
    await Promise.all([
      mkdir(profileDir, { recursive: true }),
      mkdir(pdfDir, { recursive: true }),
      mkdir(pngDir, { recursive: true })
    ])
    await writeFile(pptxPath, args.pptxBuffer)
    await spawnBounded(
      detection.executablePath,
      [
        '--headless',
        '--nologo',
        '--nodefault',
        '--nolockcheck',
        '--nofirststartwizard',
        `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
        '--convert-to',
        'pdf:impress_pdf_Export',
        '--outdir',
        pdfDir,
        pptxPath
      ],
      timeoutMs,
      args.signal,
      args.spawnFn
    )
    const pdfPath = join(pdfDir, `${basename(pptxPath, extname(pptxPath))}.pdf`)
    const pdfBytes = new Uint8Array(await readFile(pdfPath))
    const pageNumbers = args.slideIds.map((_, idx) => idx + 1)
    const rasterizer = args.pdfRasterizer ?? rasterizePdfPages
    const hostResult = await rasterizer({
      data: pdfBytes,
      pageNumbers,
      maxEdgePx: 1600,
      timeoutMs,
      signal: args.signal
    })
    if (hostResult.ok && hostResult.pages.length === args.slideIds.length) {
      return {
        ok: true,
        status: 'ready',
        rendererPath: detection.executablePath,
        images: hostResult.pages.map((page, idx) => ({
          slideNumber: page.pageNumber,
          slideId: args.slideIds[idx]!,
          mediaType: page.mediaType,
          dataBase64: page.dataBase64
        }))
      }
    }
    const ppmImages = await tryPdftoppmRasterize(pdfPath, pngDir, args.slideIds, timeoutMs, args.signal)
    if (ppmImages) {
      return { ok: true, status: 'ready', images: ppmImages, rendererPath: detection.executablePath }
    }
    return {
      ok: false,
      status: 'pdf_rasterizer_unavailable',
      reason: !hostResult.ok
        ? `LibreOffice produced PDF, but no PDF-to-PNG rasterizer was available (${hostResult.error}).`
        : 'PDF-to-PNG rasterizer returned mismatched slide count.'
    }
  } catch (err) {
    return {
      ok: false,
      status: 'render_failed',
      reason: err instanceof Error ? err.message : String(err)
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
