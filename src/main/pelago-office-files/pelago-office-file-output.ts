// Puts a finished Office file on disk under the same path rules as write_file.
import { lstat } from 'node:fs/promises'
import { extname } from 'node:path'
import { writeFileDurable } from '../filesystem/durable-file-write'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { assertLocalWriteTargetIsRegularFile } from '../filesystem/local-file-io/local-regular-file-read'
import {
  buildDirectTmpWritePath,
  verifyDirectTargetBeforeMutate
} from '../pelago-direct/pelago-direct-file-io'
import {
  ensureSandboxedParentDir,
  resolveSandboxedWritePath
} from '../pelago-direct/pelago-direct-path-sandbox'
import type { DirectToolRunContext } from '../pelago-direct/pelago-direct-tool-runner'
import { getSessionWorkspaceBridge } from '../pelago-direct/workspace-bridge/direct-workspace-bridge'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { PELAGO_OOXML_MAX_COMPRESSED_BYTES } from '../pelago-grounding/pelago-ooxml-zip'
import { OfficeInputError } from './pelago-office-xml'

const LOCKED_FILE_CODES = new Set(['EBUSY', 'EPERM', 'EACCES'])

export function readOfficePath(
  args: Record<string, unknown>,
  extension: '.docx' | '.xlsx'
): string {
  const path = typeof args.path === 'string' ? args.path.trim() : ''
  if (extname(path).toLowerCase() !== extension) {
    throw new OfficeInputError(
      `"path" must be a file name that ends in "${extension}"${path ? `, not "${path}"` : ''}.`
    )
  }
  return path
}

export async function writeOfficeFile(
  ctx: DirectToolRunContext,
  rawPath: string,
  bytes: Buffer
): Promise<{ created: boolean; displayPath: string }> {
  const bridge = getSessionWorkspaceBridge(ctx.sessionId)
  if (bridge && bridge.kind !== 'local') {
    throw new OfficeInputError(
      'Word and Excel files can only be made in a workspace on this computer; this one is on another machine.'
    )
  }
  if (bytes.byteLength > PELAGO_OOXML_MAX_COMPRESSED_BYTES) {
    throw new OfficeInputError(
      `The file would have ${bytes.byteLength} bytes; the limit is ${PELAGO_OOXML_MAX_COMPRESSED_BYTES}. Split it into several files.`
    )
  }
  const { realRoot, targetPath, displayPath } = await resolveSandboxedWritePath(
    bridge?.rootPath ?? ctx.launchDirectory,
    rawPath,
    ctx.writableAllowedDirs?.length ? { writableAllowedDirs: ctx.writableAllowedDirs } : undefined
  )
  const fsTarget = windowsFsPath(targetPath)
  await ensureSandboxedParentDir(realRoot, fsTarget)
  try {
    await assertLocalWriteTargetIsRegularFile(fsTarget)
    const existing = await lstat(fsTarget).catch((error: unknown) => {
      if (isENOENT(error)) {
        return null
      }
      throw error
    })
    ctx.signal?.throwIfAborted()
    await verifyDirectTargetBeforeMutate(realRoot, fsTarget)
    await writeFileDurable(buildDirectTmpWritePath(fsTarget), fsTarget, bytes)
    return { created: existing === null, displayPath }
  } catch (error) {
    if (error instanceof Error && 'code' in error && LOCKED_FILE_CODES.has(String(error.code))) {
      throw new OfficeInputError(
        `"${displayPath}" could not be replaced; it is probably open in Word or Excel. Ask the user to close it, or save under another name.`
      )
    }
    throw error
  }
}
