// A PDF's text, read by a worker thread so the host's main thread stays free (and orcad.js stays pdfjs-free).
import { existsSync } from 'node:fs'
import type { Worker } from 'node:worker_threads'
import { spawnWorkerThread } from '../worker-threads/worker-thread-spawn'
import { WorkerThreadRequestQueue } from '../worker-threads/worker-thread-request-queue'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../worker-threads/worker-thread-entry-path'
import type {
  PdfOutlineItem,
  PdfPageCharCount,
  PdfPageLineRange,
  PdfTextExtractOptions,
  PdfTextWorkerRequest,
  PdfTextWorkerResponse
} from './google-pdf-text-worker-protocol'

const WORKER_FILENAME = 'google-pdf-text-worker-entry.js'
const WORKER_TIMEOUT_MS = 2 * 60_000
const IDLE_TEARDOWN_MS = 10_000

function createWorker(): Worker {
  const path = resolveWorkerThreadEntryPath(currentWorkerEntryLayout(__dirname), WORKER_FILENAME)
  if (!existsSync(path)) {
    throw new Error(`PDF text worker entry not found: ${path}`)
  }
  return spawnWorkerThread(path, { name: 'orca-google-pdf-text' })
}

let queue: WorkerThreadRequestQueue<PdfTextWorkerRequest, PdfTextWorkerResponse> | null = null

export async function pdfTextViaWorker(
  data: Uint8Array,
  options?: PdfTextExtractOptions,
  timeoutMs = WORKER_TIMEOUT_MS
): Promise<{
  text: string
  pages: number
  pageLineRanges: PdfPageLineRange[]
  truncated: boolean
  pageCharCounts: PdfPageCharCount[]
  outline?: PdfOutlineItem[]
}> {
  queue ??= new WorkerThreadRequestQueue({
    factory: createWorker,
    idleTeardownMs: IDLE_TEARDOWN_MS,
    maxConsecutiveDeaths: 3,
    createUnavailableError: (message) => new Error(`PDF reader unavailable: ${message}`),
    describeTimeout: (ms) => `PDF reading timed out after ${ms / 1000}s`,
    describeExit: (code) => `PDF reader exited with code ${code}`,
    describeCrashLoop: (error) => `PDF reader crashed repeatedly: ${error}`,
    onUnavailable: (error) => console.warn('[google] PDF text worker unavailable:', error)
  })
  const response = await queue.dispatch((id) => ({ id, data, options }), timeoutMs)
  if (!response.ok) {
    throw new Error(response.error)
  }
  return {
    text: response.text,
    pages: response.pages,
    pageLineRanges: response.pageLineRanges,
    truncated: response.truncated,
    pageCharCounts: response.pageCharCounts,
    ...(response.outline?.length ? { outline: response.outline } : {})
  }
}
