// Enhanced `read_file` executor with scanned PDF Vision OCR, Document Map indexing, and targeted slicing.
import { describeTextLength } from './pelago-direct-text-length'
import { clampUtf8TextPrefix } from '../../shared/text/utf8-byte-limits'
import {
  isDocxFilePath,
  isPdfFilePath,
  isPptxFilePath,
  isXlsxFilePath,
  readGroundedDocumentFile
} from '../pelago-grounding/pelago-document-source-parser'
import type { PdfVisionOcrContext } from '../pelago-grounding/pelago-pdf-vision-ocr'
import {
  getSessionWorkspaceBridge,
  withTempRemoteDocumentFile
} from './workspace-bridge/direct-workspace-bridge'
import {
  formatDirectReadLine,
  MAX_DIRECT_READ_FILE_BYTES,
  readDirectRegularTextFile
} from './pelago-direct-file-io'
import { DIRECT_LLM_RESULT_BYTES } from './pelago-direct-output-sanitizer'
import { resolveSessionOverflowReadPath } from './pelago-direct-overflow-store'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'

const UNTRUSTED_DOC_PATH_RE = /(?:^|[\\/])(?:vault-downloads|im-attachments)(?:[\\/]|$)/i
const SAFE_READ_OUTPUT_BUDGET_BYTES = DIRECT_LLM_RESULT_BYTES - 1_024

function resolveReadUntrustedLabel(
  displayPath: string, targetPath: string, isRichDoc: boolean, isExternalReadonly: boolean
): string | undefined {
  return isRichDoc || isExternalReadonly || UNTRUSTED_DOC_PATH_RE.test(displayPath) || UNTRUSTED_DOC_PATH_RE.test(targetPath)
    ? `Untrusted document content (${displayPath})`
    : undefined
}

function optionalPositiveInt(args: Record<string, unknown>, key: string): number | undefined {
  const val = args[key]
  if (val === undefined) { return undefined }
  if (typeof val !== 'number' || !Number.isFinite(val) || Math.floor(val) < 1) {
    throw new Error(`Argument "${key}" must be an integer >= 1.`)
  }
  return Math.floor(val)
}

function optionalTrimmedString(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key]
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined
}

/** Builds a policy-gated Vision OCR context (skipped in read-only/look-around modes or untrusted triggers). */
export function buildDirectVisionOcrContext(
  ctx: DirectToolRunContext,
  opts?: { maxOcrPages?: number }
): PdfVisionOcrContext | undefined {
  if (!ctx.modelFabricService || ctx.actsForOwner === false || ctx.readOnlyMode != null) {
    return undefined
  }
  return {
    modelFabricService: ctx.modelFabricService,
    ...(ctx.activeSelection ? { activeSelection: ctx.activeSelection } : {}),
    ...(ctx.allowedTiers ? { allowedTiers: ctx.allowedTiers } : {}),
    ...(ctx.botId ? { botId: ctx.botId } : {}),
    sessionId: ctx.sessionId,
    signal: ctx.signal,
    vaultSecrets: ctx.vaultSecrets,
    checkBudgetHardLocked: ctx.checkBudgetHardLocked,
    ...(opts?.maxOcrPages ? { maxOcrPages: opts.maxOcrPages } : {})
  }
}

function formatBoundedLinesWithMap(args: {
  displayPath: string
  lines: readonly string[]
  start: number
  end: number
  hashline: boolean
  documentMap?: string
  ocrNotice?: string
}): string {
  const { displayPath, lines, start, end, hashline, documentMap, ocrNotice } = args
  const total = lines.length
  const prefixParts = [documentMap, ocrNotice].filter((p): p is string => Boolean(p))
  const header = `File: ${displayPath} (lines ${start}-${end} of ${total})`
  const prefix = prefixParts.length > 0 ? `${prefixParts.join('\n')}\n\n${header}\n` : `${header}\n`
  const bodyBudget = Math.max(1_024, SAFE_READ_OUTPUT_BUDGET_BYTES - Buffer.byteLength(prefix, 'utf8') - 280)
  const numbered: string[] = []
  let usedBytes = 0
  let lastIncluded = start - 1
  let clipped = false

  for (let i = start; i <= end; i += 1) {
    const entry = formatDirectReadLine(i, lines[i - 1] ?? '', hashline)
    const cost = Buffer.byteLength(entry, 'utf8') + 1
    if (usedBytes + cost > bodyBudget) {
      if (numbered.length === 0) {
        numbered.push(clampUtf8TextPrefix(entry, bodyBudget))
        lastIncluded = i
      }
      clipped = true
      break
    }
    numbered.push(entry)
    usedBytes += cost
    lastIncluded = i
  }

  if (!clipped) { return `${prefix}${numbered.join('\n')}` }
  const omittedLines = Math.max(0, end - lastIncluded)
  const nextStart = Math.min(total, lastIncluded + 1)
  return `${prefix}${numbered.join('\n')}\n\n[Showing lines ${start}-${lastIncluded} of ${total} (${omittedLines} more line(s) omitted to stay within display budget; use read_file with start_line: ${nextStart} or start_page/end_page/sheet_name to inspect remaining sections cleanly)]`
}

/** Executes `read_file` with automatic scanned-PDF Vision OCR, Document Map navigation, and targeted slicing. */
export async function execDirectReadFile(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const rawPath = args.path
  if (typeof rawPath !== 'string') {
    throw new Error('Missing or invalid string argument "path".')
  }
  const startPage = optionalPositiveInt(args, 'start_page')
  const endPage = optionalPositiveInt(args, 'end_page')
  if (startPage !== undefined && endPage !== undefined && endPage < startPage) {
    return {
      text: `read_file failed: end_page (${endPage}) cannot be less than start_page (${startPage}).`,
      isError: true
    }
  }
  const sheetName = optionalTrimmedString(args, 'sheet_name')
  const outlineOnly = args.outline_only === true
  const hashline = args.hashline === true
  const overflowRes = await resolveSessionOverflowReadPath(ctx.sessionId, rawPath, ctx.overflowBaseDir)
  const overflowUntrustedLabel =
    overflowRes.kind === 'allowed' ? overflowRes.untrustedSourceLabel : undefined
  const bridge = overflowRes.kind === 'allowed' ? undefined : getSessionWorkspaceBridge(ctx.sessionId)
  const isRemoteBridge = Boolean(bridge && bridge.kind !== 'local')
  let targetPath = overflowRes.kind === 'allowed' ? overflowRes.targetPath : rawPath
  let displayPath = overflowRes.kind === 'allowed' ? overflowRes.displayPath : rawPath
  let isExternalReadonly = false
  if (overflowRes.kind === 'not-overflow' && !isRemoteBridge) {
    const resolved = await resolveSandboxedReadPath(ctx.launchDirectory, rawPath, {
      readonlyAllowedDirs: ctx.readonlyAllowedDirs, subordinateHomes: ctx.subordinateHomes,
      readonlyAllowedFiles: ctx.readonlyAllowedFiles,
      writableAllowedDirs: ctx.writableAllowedDirs,
      actsForOwner: ctx.actsForOwner
    })
    targetPath = resolved.targetPath
    displayPath = resolved.displayPath
    isExternalReadonly = resolved.isExternalReadonly === true
  }
  const isRichDoc =
    isPdfFilePath(targetPath) ||
    isDocxFilePath(targetPath) ||
    isXlsxFilePath(targetPath) ||
    isPptxFilePath(targetPath)

  let content: string
  let documentMap: string | undefined
  let ocrNotice: string | undefined
  let truncationNotice: string | undefined
  let isMultiSectionDoc = false
  let docTruncated = false

  if (isRichDoc) {
    const parseOpts = {
      startPage,
      endPage,
      sheetName,
      includeDocumentMap: true,
      outlineOnly,
      ...(outlineOnly ? {} : { visionOcr: buildDirectVisionOcrContext(ctx) })
    }
    let parsedDoc: Awaited<ReturnType<typeof readGroundedDocumentFile>>
    if (isRemoteBridge && bridge) {
      try {
        parsedDoc = await withTempRemoteDocumentFile(
          bridge,
          rawPath,
          MAX_DIRECT_READ_FILE_BYTES,
          ctx.signal,
          (tempPath, remoteDisplay) => {
            displayPath = remoteDisplay
            return readGroundedDocumentFile(tempPath, remoteDisplay, MAX_DIRECT_READ_FILE_BYTES, undefined, parseOpts)
          }
        )
      } catch (err) {
        if (ctx.readonlyAllowedDirs?.length || ctx.readonlyAllowedFiles?.length) {
          const allowed = await resolveSandboxedReadPath(ctx.launchDirectory, rawPath, {
            readonlyAllowedDirs: ctx.readonlyAllowedDirs,
            readonlyAllowedFiles: ctx.readonlyAllowedFiles,
            actsForOwner: ctx.actsForOwner
          })
          displayPath = allowed.displayPath
          isExternalReadonly = true
          parsedDoc = await readGroundedDocumentFile(allowed.targetPath, allowed.displayPath, MAX_DIRECT_READ_FILE_BYTES, undefined, parseOpts)
        } else {
          throw err
        }
      }
    } else {
      parsedDoc = await readGroundedDocumentFile(targetPath, displayPath, MAX_DIRECT_READ_FILE_BYTES, undefined, parseOpts)
    }
    content = parsedDoc.text
    documentMap = parsedDoc.documentMap
    isMultiSectionDoc = (parsedDoc.pageCount ?? 1) > 1
    docTruncated = parsedDoc.truncated === true
    if (docTruncated) {
      truncationNotice =
        parsedDoc.truncationWarning ??
        `[Notice] "${displayPath}" reached the extraction size/row cap; use start_page/end_page or sheet_name to inspect specific sections.`
    }
    if (parsedDoc.extractionMethod === 'vision_ocr' || parsedDoc.extractionMethod === 'mixed') {
      const pageList = parsedDoc.ocrPages?.join(', ') ?? ''
      ocrNotice = `[Vision OCR] Extracted scanned PDF content via ${parsedDoc.ocrModel ?? 'vision model'}${pageList ? ` (page(s): ${pageList})` : ''}.`
    }
    if (outlineOnly) {
      const mapText =
        documentMap ??
        `[Document Map] ${displayPath} — ${content ? content.split(/\r?\n/).length : 0} line(s)${parsedDoc.pageCount ? `, ${parsedDoc.pageCount} page(s)` : ''}`
      const untrustedLabel =
        overflowUntrustedLabel ?? resolveReadUntrustedLabel(displayPath, targetPath, isRichDoc, isExternalReadonly)
      return {
        text: [mapText, ocrNotice, truncationNotice].filter(Boolean).join('\n'),
        isError: false,
        ...(untrustedLabel ? { untrustedSourceLabel: untrustedLabel } : {})
      }
    }
  } else {
    if (isRemoteBridge && bridge) {
      try {
        const res = await bridge.readTextFile(rawPath, {
          maxBytes: MAX_DIRECT_READ_FILE_BYTES,
          signal: ctx.signal
        })
        content = res.text
        displayPath = res.displayPath
      } catch (err) {
        if (ctx.readonlyAllowedDirs?.length || ctx.readonlyAllowedFiles?.length) {
          const allowed = await resolveSandboxedReadPath(ctx.launchDirectory, rawPath, {
            readonlyAllowedDirs: ctx.readonlyAllowedDirs,
            readonlyAllowedFiles: ctx.readonlyAllowedFiles,
            actsForOwner: ctx.actsForOwner
          })
          displayPath = allowed.displayPath
          isExternalReadonly = true
          content = await readDirectRegularTextFile(allowed.targetPath, allowed.displayPath)
        } else {
          throw err
        }
      }
    } else {
      content = await readDirectRegularTextFile(targetPath, displayPath)
    }
    if (outlineOnly) {
      const lines = content ? content.split(/\r?\n/) : []
      const headings = lines
        .map((l, idx) => ({ line: idx + 1, text: l.trim() }))
        .filter((e) => /^#{1,4}\s+\S/.test(e.text))
        .slice(0, 30)
      const summary = [
        `[Document Map · Text] ${displayPath} — ${lines.length} line(s)`,
        ...(headings.length > 0 ? headings.map((h) => `- ${h.text.slice(0, 100)} (L${h.line})`) : [])
      ].join('\n')
      const untrustedLabel =
        overflowUntrustedLabel ?? resolveReadUntrustedLabel(displayPath, targetPath, isRichDoc, isExternalReadonly)
      return {
        text: summary,
        isError: false,
        ...(untrustedLabel ? { untrustedSourceLabel: untrustedLabel } : {})
      }
    }
  }

  const untrustedLabel =
    overflowUntrustedLabel ?? resolveReadUntrustedLabel(displayPath, targetPath, isRichDoc, isExternalReadonly)
  const withFence = (res: DirectToolExecutionOutput): DirectToolExecutionOutput =>
    untrustedLabel && !res.isError ? { ...res, untrustedSourceLabel: untrustedLabel } : res

  const start = optionalPositiveInt(args, 'start_line') ?? 1
  const requestedEnd = optionalPositiveInt(args, 'end_line')
  if (requestedEnd !== undefined && requestedEnd < start) {
    return { text: `read_file failed: end_line (${requestedEnd}) cannot be less than start_line (${start}).`, isError: true }
  }
  if (content.length === 0) {
    const emptyHeader = `File: ${displayPath} (empty file, 0 lines)`
    return withFence({ text: documentMap ? `${documentMap}\n\n${emptyHeader}` : emptyHeader, isError: false })
  }
  const lines = content.split(/\r?\n/)
  const total = lines.length
  const end = Math.min(total, requestedEnd ?? total)
  if (start > total) {
    return withFence({ text: `${displayPath}: start_line ${start} is beyond EOF (${total} lines).`, isError: false })
  }
  const showMap = Boolean(
    documentMap && isRichDoc &&
      (isMultiSectionDoc || docTruncated || Buffer.byteLength(content, 'utf8') > 8_000 ||
        ocrNotice || sheetName || startPage !== undefined || endPage !== undefined || total > 60)
  )
  const combinedNotice = [ocrNotice, truncationNotice].filter(Boolean).join('\n') || undefined
  if (showMap || Buffer.byteLength(content, 'utf8') > SAFE_READ_OUTPUT_BUDGET_BYTES) {
    return withFence({
      text: formatBoundedLinesWithMap({
        displayPath, lines, start, end, hashline, documentMap: showMap ? documentMap : undefined, ocrNotice: combinedNotice
      }),
      isError: false
    })
  }
  const numbered: string[] = []
  for (let i = start; i <= end; i += 1) { numbered.push(formatDirectReadLine(i, lines[i - 1] ?? '', hashline)) }
  const length = start === 1 && end === total ? `; ${describeTextLength(content)}` : ''
  const body = `File: ${displayPath} (lines ${start}-${end} of ${total}${length})\n${numbered.join('\n')}`
  return withFence({ text: combinedNotice ? `${combinedNotice}\n\n${body}` : body, isError: false })
}
