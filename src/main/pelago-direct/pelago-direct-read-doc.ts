// Enhanced `read_file` executor with scanned PDF Vision OCR, Document Map indexing, and targeted slicing.
import { describeTextLength } from './pelago-direct-text-length'
import {
  formatBoundedLinesWithMap,
  SAFE_READ_OUTPUT_BUDGET_BYTES
} from './pelago-direct-read-doc-format'
import {
  EXACT_PAGES_DOCX_ONLY_NOTE,
  resolveExactDocxPagesForRead
} from '../pelago-office-files/pelago-docx-exact-pages-read'
import {
  isDocxFilePath,
  isPdfFilePath,
  isPptxFilePath,
  isXlsxFilePath,
  PELAGO_ARTIFACT_MAX_PDF_BYTES,
  readGroundedDocumentFile
} from '../pelago-grounding/pelago-document-source-parser'
import { PELAGO_OOXML_MAX_COMPRESSED_BYTES } from '../pelago-grounding/pelago-ooxml-zip'
import type { PdfVisionOcrContext } from '../pelago-grounding/pelago-pdf-vision-ocr'
import {
  getSessionWorkspaceBridge,
  withTempRemoteDocumentFile
} from './workspace-bridge/direct-workspace-bridge'
import {
  formatDirectReadLine,
  MAX_DIRECT_READ_FILE_BYTES
} from './pelago-direct-file-io'
import { readDirectPlainOrImageFile } from './pelago-direct-read-image'
import { isChatRecordPath } from './chat-folding/chat-record-path'
import { execReadChatRecord } from './chat-folding/chat-record-tool'
import { resolveSessionOverflowReadPath } from './pelago-direct-overflow-store'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'

const UNTRUSTED_DOC_PATH_RE = /(?:^|[\\/])(?:vault-downloads|im-attachments)(?:[\\/]|$)/i

/** The line end after the last line begins no further line: a file of 31 rows has 31, as every editor and `wc -l` say. */
function textFileLines(content: string): string[] {
  const lines = content === '' ? [] : content.split(/\r?\n/)
  return lines.length > 1 && lines.at(-1) === '' ? lines.slice(0, -1) : lines
}

export function resolveReadUntrustedLabel(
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
  if (isChatRecordPath(rawPath)) {
    return execReadChatRecord(rawPath, ctx, {
      start: optionalPositiveInt(args, 'start_line') ?? 1,
      end: optionalPositiveInt(args, 'end_line')
    })
  }
  const sheetName = optionalTrimmedString(args, 'sheet_name')
  const outlineOnly = args.outline_only === true
  const exactPages = args.exact_pages === true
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
      externalWriteScope: ctx.externalWriteScope,
      actsForOwner: ctx.actsForOwner
    })
    targetPath = resolved.targetPath
    displayPath = resolved.displayPath
    isExternalReadonly = resolved.isExternalReadonly === true
  }
  const isDocx = isDocxFilePath(targetPath)
  const isRichDoc =
    isPdfFilePath(targetPath) ||
    isDocx ||
    isXlsxFilePath(targetPath) ||
    isPptxFilePath(targetPath)
  const exactPagesNonDocxNotice = exactPages && !isDocx ? EXACT_PAGES_DOCX_ONLY_NOTE : undefined

  let content: string
  let documentMap: string | undefined
  let ocrNotice: string | undefined
  let truncationNotice: string | undefined
  let docTruncated = false

  if (isRichDoc) {
    const parseOpts = {
      startPage,
      endPage,
      sheetName,
      includeDocumentMap: true,
      outlineOnly,
      includeRawDocxBytes: exactPages && isDocx,
      ...(outlineOnly ? {} : { visionOcr: buildDirectVisionOcrContext(ctx) })
    }
    let parsedDoc: Awaited<ReturnType<typeof readGroundedDocumentFile>>
    if (isRemoteBridge && bridge) {
      const remoteMaxBytes = isPdfFilePath(targetPath)
        ? PELAGO_ARTIFACT_MAX_PDF_BYTES
        : PELAGO_OOXML_MAX_COMPRESSED_BYTES
      try {
        parsedDoc = await withTempRemoteDocumentFile(
          bridge,
          rawPath,
          remoteMaxBytes,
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
    documentMap =
      exactPages && isDocx
        ? await resolveExactDocxPagesForRead({
            documentMap: parsedDoc.documentMap,
            rawDocxBytes: parsedDoc.rawDocxBytes,
            sha256: parsedDoc.rawFileSha256,
            displayPath,
            actsForOwner: ctx.actsForOwner,
            readOnlyMode: ctx.readOnlyMode,
            signal: ctx.signal
          })
        : parsedDoc.documentMap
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
        `[Document Map] ${displayPath} — ${textFileLines(content).length} line(s)${parsedDoc.pageCount ? `, ${parsedDoc.pageCount} page(s)` : ''}`
      const untrustedLabel =
        overflowUntrustedLabel ?? resolveReadUntrustedLabel(displayPath, targetPath, isRichDoc, isExternalReadonly)
      return {
        text: [mapText, ocrNotice, truncationNotice, exactPagesNonDocxNotice].filter(Boolean).join('\n'),
        isError: false,
        ...(untrustedLabel ? { untrustedSourceLabel: untrustedLabel } : {})
      }
    }
  } else {
    const plainOrImage = await readDirectPlainOrImageFile({
      rawPath,
      targetPath,
      displayPath,
      isRemoteBridge,
      bridge,
      isExternalReadonly,
      overflowUntrustedLabel,
      outlineOnly,
      ctx,
      resolveUntrustedLabel: (dp, tp, ext) => resolveReadUntrustedLabel(dp, tp, false, ext)
    })
    if (plainOrImage.kind === 'image') {
      return exactPagesNonDocxNotice && !plainOrImage.output.isError
        ? { ...plainOrImage.output, text: `${plainOrImage.output.text}\n${exactPagesNonDocxNotice}` }
        : plainOrImage.output
    }
    content = plainOrImage.content
    displayPath = plainOrImage.displayPath
    isExternalReadonly = plainOrImage.isExternalReadonly
    if (outlineOnly) {
      const lines = textFileLines(content)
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
        text: exactPagesNonDocxNotice ? `${summary}\n${exactPagesNonDocxNotice}` : summary,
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
    return withFence({
      text: [documentMap, exactPagesNonDocxNotice, emptyHeader].filter(Boolean).join('\n\n'),
      isError: false
    })
  }
  const lines = textFileLines(content)
  const total = lines.length
  const end = Math.min(total, requestedEnd ?? total)
  if (start > total) {
    return withFence({ text: `${displayPath}: start_line ${start} is beyond EOF (${total} lines).`, isError: false })
  }
  const showMap = Boolean(documentMap && isRichDoc)
  const combinedNotice = [ocrNotice, truncationNotice, exactPagesNonDocxNotice].filter(Boolean).join('\n') || undefined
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
