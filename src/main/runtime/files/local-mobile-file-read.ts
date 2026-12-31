// Bounded local file prefix reading and UTF-16/UTF-8/legacy text decoding for mobile file previews.
import { open, stat } from 'node:fs/promises'
import type { RuntimeStore } from '../construction/runtime-store-contract'
import { MOBILE_FILE_READ_MAX_BYTES } from './file-preview-budget'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { resolveRuntimeAuthorizedPath } from './chat-scratch-file-root'
import { isBinaryBuffer } from '../../../shared/file-preview/binary-buffer'
import type { PelagoTextEncodingId } from '../../../shared/rpc-contract/filesystem/files-target-params'
import {
  decodeLocalTextBufferWithMeta,
  hasUtf16Bom,
  hasUtf8Bom,
  trimIncompleteTrailingTextBytes,
  tryDecodeUtf16WithBomMeta
} from '../../filesystem/local-file-io/local-text-buffer-decoding'

export async function readLocalMobileFile(
  filePath: string,
  store: RuntimeStore,
  encoding?: PelagoTextEncodingId
): Promise<{
  content: string
  encoding: PelagoTextEncodingId
  hasBom: boolean
  size: number
}> {
  // Bound preview reads so large files cannot block the WebSocket.
  const { bytes: rawBytes, size } = await readLocalRuntimeFilePrefix(
    filePath,
    store,
    MOBILE_FILE_READ_MAX_BYTES + 1
  )
  const bytes = trimIncompleteTrailingTextBytes(rawBytes, size > MOBILE_FILE_READ_MAX_BYTES)
  if (encoding) {
    const forced = await decodeLocalTextBufferWithMeta(bytes, encoding)
    const hasBom =
      (forced.encoding === 'utf-8-bom' && hasUtf8Bom(bytes)) ||
      ((forced.encoding === 'utf-16le' || forced.encoding === 'utf-16be') && hasUtf16Bom(bytes))
    return { content: forced.content, encoding: forced.encoding, hasBom, size }
  }
  // Check UTF-16 BOM before binary NUL probing because UTF-16 text legitimately contains NUL bytes.
  const utf16 = tryDecodeUtf16WithBomMeta(bytes)
  if (utf16 !== null) {
    return { content: utf16.content, encoding: utf16.encoding, hasBom: true, size }
  }
  // An extension the list does not know can still be binary; as text, a save would corrupt it.
  if (isBinaryBuffer(bytes)) {
    throw new Error('binary_file')
  }
  const decoded = await decodeLocalTextBufferWithMeta(bytes)
  const hasBom =
    (decoded.encoding === 'utf-8-bom' && hasUtf8Bom(bytes)) ||
    ((decoded.encoding === 'utf-16le' || decoded.encoding === 'utf-16be') && hasUtf16Bom(bytes))
  return { content: decoded.content, encoding: decoded.encoding, hasBom, size }
}

export async function readLocalRuntimeFilePrefix(
  filePath: string,
  store: RuntimeStore,
  maxBytes: number
): Promise<{ bytes: Buffer; size: number }> {
  const authorizedPath = windowsFsPath(await resolveRuntimeAuthorizedPath(filePath, store))
  const fileStat = await stat(authorizedPath)
  const readLimit = Math.min(fileStat.size, maxBytes)
  const handle = await open(authorizedPath, 'r')
  try {
    const buffer = Buffer.alloc(readLimit)
    const { bytesRead } = await handle.read(buffer, 0, readLimit, 0)
    return { bytes: buffer.subarray(0, bytesRead), size: fileStat.size }
  } finally {
    await handle.close()
  }
}
