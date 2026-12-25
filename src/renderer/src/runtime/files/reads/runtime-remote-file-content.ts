import type { RuntimeFileReadResult } from '../../../../../shared/file-content/runtime-file-read'
import { BINARY_PROBE_BYTES } from '../../../../../shared/file-preview/binary-buffer'
import { remoteFileRequest } from '../../../../../shared/file-access/remote-file-locator'
import type { PelagoTextEncodingId } from '../../../../../shared/rpc-contract/filesystem/files-target-params'
import type { RuntimeReadableFileContent } from '../runtime-file-client-types'
import type { RuntimeRemoteFileAddress } from './runtime-file-range-client'
import { readRemoteRangePreview } from './runtime-file-range-preview'
import {
  REMOTE_FILE_PAGED_READ_UNSUPPORTED_MESSAGE,
  pagedTextFileResult,
  pinRemoteFileAddress,
  readRemoteBinaryFile,
  readRemoteFileInChunks
} from './runtime-paged-file-read'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../../rpc/calls/runtime-rpc-result'

type RemoteFileReadWithEncodingResult = RuntimeFileReadResult & {
  encoding?: PelagoTextEncodingId
  hasBom?: boolean
}

const REMOTE_ENCODING_ALIASES: Readonly<Partial<Record<string, PelagoTextEncodingId>>> = {
  utf8: 'utf-8',
  utf8bom: 'utf-8-bom',
  utf8withbom: 'utf-8-bom',
  utf16le: 'utf-16le',
  utf16be: 'utf-16be',
  gb2312: 'gb18030',
  gbk: 'gbk',
  gb18030: 'gb18030',
  big5: 'big5',
  cp950: 'big5',
  shiftjis: 'shift_jis',
  sjis: 'shift_jis',
  eucjp: 'euc-jp',
  euckr: 'euc-kr',
  windows1252: 'windows-1252',
  cp1252: 'windows-1252',
  iso88591: 'iso-8859-1',
  latin1: 'iso-8859-1',
  cp866: 'cp866',
  ibm866: 'cp866'
}

export function normalizeRemoteTextEncoding(
  raw: string | null | undefined
): PelagoTextEncodingId | undefined {
  if (!raw) {
    return undefined
  }
  const key = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  return REMOTE_ENCODING_ALIASES[key]
}

// Tracks whether a paired orcad host (per environment + pairing revision) honors encoding metadata.
const remoteHostEncodingSupport = new Map<string, boolean>()

function remoteHostEncodingKey(
  environmentId: string,
  pairingRevision: number | undefined
): string {
  return `${environmentId}::${pairingRevision ?? ''}`
}

export function recordRemoteHostEncodingSupport(
  environmentId: string,
  pairingRevision: number | undefined,
  supported: boolean
): void {
  remoteHostEncodingSupport.set(remoteHostEncodingKey(environmentId, pairingRevision), supported)
}

export function getObservedRemoteHostEncodingSupport(
  environmentId: string,
  pairingRevision: number | undefined
): boolean | undefined {
  return remoteHostEncodingSupport.get(remoteHostEncodingKey(environmentId, pairingRevision))
}

export function clearObservedRemoteHostEncodingSupportForTesting(): void {
  remoteHostEncodingSupport.clear()
}

function webTextDecoderLabel(encoding: PelagoTextEncodingId): string {
  if (encoding === 'utf-8-bom') {
    return 'utf-8'
  }
  if (encoding === 'cp866') {
    return 'ibm866'
  }
  return encoding
}

function decodePagedRemoteBytes(
  bytes: Uint8Array,
  preferredEncoding?: PelagoTextEncodingId
): RuntimeReadableFileContent {
  if (preferredEncoding === 'utf-8-bom') {
    const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    const payload = hasBom ? bytes.subarray(3) : bytes
    return {
      content: new TextDecoder('utf-8', { ignoreBOM: true }).decode(payload),
      isBinary: false,
      encoding: 'utf-8-bom'
    }
  }
  if (preferredEncoding === 'utf-16le' || preferredEncoding === 'utf-16be') {
    const hasBom =
      bytes.length >= 2 &&
      ((preferredEncoding === 'utf-16le' && bytes[0] === 0xff && bytes[1] === 0xfe) ||
        (preferredEncoding === 'utf-16be' && bytes[0] === 0xfe && bytes[1] === 0xff))
    const payload = hasBom ? bytes.subarray(2) : bytes
    return {
      content: new TextDecoder(preferredEncoding).decode(payload),
      isBinary: false,
      encoding: preferredEncoding
    }
  }
  if (preferredEncoding && preferredEncoding !== 'utf-8') {
    try {
      return {
        content: new TextDecoder(webTextDecoderLabel(preferredEncoding)).decode(bytes),
        isBinary: false,
        encoding: preferredEncoding
      }
    } catch {
      // Fall back to default UTF-8 decoding when the runtime environment lacks the requested codec.
    }
  }
  // Auto-detect UTF-16 BOM before binary NUL probing for paged remote files.
  if (bytes.length >= 2) {
    const isUtf16LeBom =
      bytes[0] === 0xff && bytes[1] === 0xfe && !(bytes.length >= 4 && bytes[2] === 0 && bytes[3] === 0)
    const isUtf16BeBom = bytes[0] === 0xfe && bytes[1] === 0xff
    if ((isUtf16LeBom || isUtf16BeBom) && (bytes.length - 2) % 2 === 0) {
      const detected: PelagoTextEncodingId = isUtf16LeBom ? 'utf-16le' : 'utf-16be'
      return {
        content: new TextDecoder(detected).decode(bytes.subarray(2)),
        isBinary: false,
        encoding: detected
      }
    }
  }
  const paged = pagedTextFileResult(bytes)
  if (paged.isBinary) {
    return paged
  }
  const hasUtf8BomBytes =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
  if (hasUtf8BomBytes) {
    return {
      content: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(3)),
      isBinary: false,
      encoding: 'utf-8-bom'
    }
  }
  return { ...paged, ...(preferredEncoding ? { encoding: preferredEncoding } : {}) }
}

function isRpcRefusal(error: unknown, message: string): boolean {
  return error instanceof RuntimeRpcCallError && error.message === message
}

/** A paired runtime's file for the editor: streamed to a viewer by URL, previewed, or paged past one reply. */
export async function readRemoteFileContent(
  address: RuntimeRemoteFileAddress,
  { pageOversizedBinary, encoding }: { pageOversizedBinary: boolean; encoding?: string }
): Promise<RuntimeReadableFileContent> {
  const remote = pinRemoteFileAddress(address)
  // Baseline checks discard binary content, so only readers that render bytes mint a stream.
  const rangePreview = pageOversizedBinary ? await readRemoteRangePreview(remote) : null
  if (rangePreview) {
    return rangePreview
  }
  const normalizedEncoding = normalizeRemoteTextEncoding(encoding)
  const { method, params: baseParams } = remoteFileRequest(remote.worktree, remote, 'read')
  const params =
    normalizedEncoding && remote.grantId === undefined
      ? { ...baseParams, encoding: normalizedEncoding }
      : baseParams
  let result: RemoteFileReadWithEncodingResult | null
  try {
    result = await callRuntimeRpc<RemoteFileReadWithEncodingResult>(remote.target, method, params, {
      timeoutMs: 15_000,
      expectedEnvironmentPairingRevision: remote.expectedEnvironmentPairingRevision
    })
  } catch (err) {
    // Typed binary_file refusal permits base64 preview for PDFs/images; unrelated errors cannot spoof this fallback.
    if (isRpcRefusal(err, 'binary_file')) {
      // Why: baseline checks call this too and discard binary content, so paging is opt-in.
      return readRemoteBinaryFile(remote, { pageOversized: pageOversizedBinary })
    }
    // Why: a granted file past one reply is refused whole rather than cut short.
    if (remote.grantId === undefined || !isRpcRefusal(err, 'file_too_large')) {
      throw err
    }
    result = null
  }
  const reportedEncoding =
    result && typeof result.encoding === 'string'
      ? normalizeRemoteTextEncoding(result.encoding)
      : undefined
  if (result && remote.grantId === undefined) {
    recordRemoteHostEncodingSupport(
      remote.target.environmentId,
      remote.expectedEnvironmentPairingRevision,
      reportedEncoding !== undefined
    )
  }
  // Hosts before content sniffing send an unlisted binary as text; NUL is git's binary signal.
  if (result?.content.slice(0, BINARY_PROBE_BYTES).includes('\0')) {
    return { content: '', isBinary: true }
  }
  if (!result || result.truncated) {
    // Replies stop at 512KiB; page the whole file or later editable saves truncate it.
    const paged = await readRemoteFileInChunks(remote)
    if (paged.kind === 'ok') {
      return decodePagedRemoteBytes(paged.bytes, normalizedEncoding ?? reportedEncoding)
    }
    throw new Error(
      paged.kind === 'unsupported'
        ? REMOTE_FILE_PAGED_READ_UNSUPPORTED_MESSAGE
        : `Remote file is too large to open in the editor (${paged.size} bytes)`
    )
  }
  return {
    content: result.content,
    isBinary: false,
    ...(reportedEncoding ? { encoding: reportedEncoding } : {})
  }
}
