// Safe execCommand-based file I/O fallback for OpenSSH `system-ssh` connections (ProxyJump / ProxyCommand) where SFTP is unavailable.
import { Readable } from 'node:stream'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { PathSandboxError } from '../pelago-direct-path-primitives'
import {
  assertSafeSystemSshInt,
  assertSafeSystemSshRelPath,
  assertSafeSystemSshRootPath,
  buildNodeDeleteScript,
  buildNodeReadScript,
  buildNodeWriteScript,
  buildPosixDeleteScript,
  buildPosixReadFallback,
  buildPosixWriteScript,
  buildPythonDeleteScript,
  buildPythonReadScript,
  buildPythonWriteScript,
  SYSTEM_SSH_ERR_ESCAPE,
  SYSTEM_SSH_ERR_NO_TOOL,
  SYSTEM_SSH_ERR_NOT_DIR,
  SYSTEM_SSH_ERR_NOT_FILE,
  SYSTEM_SSH_ERR_NOT_FOUND,
  SYSTEM_SSH_ERR_SIZE_LIMIT,
  SYSTEM_SSH_ERR_SYMLINK
} from './ssh-system-file-io-scripts'

const SSH_SYSTEM_IO_TIMEOUT_MS = 25_000
// Stay safely under remote-exec-command's 1 MiB stdout cap after base64 expansion (~683 KiB).
const SYSTEM_SSH_READ_CHUNK_BYTES = 512 * 1024

function mapSystemSshError(err: unknown, displayPath: string, maxBytes?: number): never {
  const msg = isSshCommandExitError(err)
    ? `${err.stdout}\n${err.message}`
    : err instanceof Error
      ? err.message
      : String(err)
  if (msg.includes(SYSTEM_SSH_ERR_NO_TOOL)) {
    throw new Error(
      'Remote host lacks python3, node, and base64 required for system-ssh file I/O; install one of them or deploy Pelago remote server.'
    )
  }
  if (msg.includes(SYSTEM_SSH_ERR_SYMLINK)) {
    throw new PathSandboxError(`Refusing operation through symbolic link "${displayPath}".`)
  }
  if (msg.includes(SYSTEM_SSH_ERR_ESCAPE)) {
    throw new PathSandboxError(`Path "${displayPath}" escapes workspace root.`)
  }
  if (msg.includes(SYSTEM_SSH_ERR_NOT_DIR)) {
    throw new PathSandboxError(`Path segment in "${displayPath}" is not a directory.`)
  }
  if (msg.includes(SYSTEM_SSH_ERR_NOT_FILE)) {
    throw new PathSandboxError(`Path "${displayPath}" is not a regular file.`)
  }
  if (msg.includes(SYSTEM_SSH_ERR_SIZE_LIMIT)) {
    throw new Error(`File "${displayPath}" exceeds ${maxBytes ?? 0} bytes limit.`)
  }
  if (msg.includes(SYSTEM_SSH_ERR_NOT_FOUND)) {
    throw new Error(`File not found: ${displayPath}`)
  }
  throw err
}

/** Builds the complete remote shell command for chunked system-ssh reads (zero unescaped path interpolation). */
export function buildSystemSshReadCommand(
  rootPosix: string,
  displayPath: string,
  offset: number,
  chunkLen: number,
  maxBytes: number
): string {
  assertSafeSystemSshRootPath(rootPosix)
  assertSafeSystemSshRelPath(displayPath)
  const safeOffset = assertSafeSystemSshInt('offset', offset)
  const safeLen = assertSafeSystemSshInt('chunkLen', chunkLen)
  const safeMax = assertSafeSystemSshInt('maxBytes', maxBytes)
  const pyCode = quotePosixShell(buildPythonReadScript())
  const nodeCode = quotePosixShell(buildNodeReadScript())
  const qRoot = quotePosixShell(rootPosix)
  const qRel = quotePosixShell(displayPath)
  const posixCmd = buildPosixReadFallback(rootPosix, displayPath, safeOffset, safeLen, safeMax)
  return (
    `if command -v python3 >/dev/null 2>&1; then python3 -c ${pyCode} ${qRoot} ${qRel} ${safeOffset} ${safeLen} ${safeMax}; ` +
    `elif command -v node >/dev/null 2>&1; then node -e ${nodeCode} ${qRoot} ${qRel} ${safeOffset} ${safeLen} ${safeMax}; ` +
    `elif command -v base64 >/dev/null 2>&1; then ${posixCmd}; ` +
    `else echo ${SYSTEM_SSH_ERR_NO_TOOL} >&2; exit 49; fi`
  )
}

/** Builds the complete remote shell command for system-ssh atomic writes (parent-symlink safe across all 3 branches). */
export function buildSystemSshWriteCommand(rootPosix: string, displayPath: string): string {
  assertSafeSystemSshRootPath(rootPosix)
  assertSafeSystemSshRelPath(displayPath)
  const pyCode = quotePosixShell(buildPythonWriteScript())
  const nodeCode = quotePosixShell(buildNodeWriteScript())
  const posixCode = quotePosixShell(buildPosixWriteScript())
  const qRoot = quotePosixShell(rootPosix)
  const qRel = quotePosixShell(displayPath)
  return (
    `if command -v python3 >/dev/null 2>&1; then python3 -c ${pyCode} ${qRoot} ${qRel}; ` +
    `elif command -v node >/dev/null 2>&1; then node -e ${nodeCode} ${qRoot} ${qRel}; ` +
    `elif command -v base64 >/dev/null 2>&1; then sh -c ${posixCode} _ ${qRoot} ${qRel}; ` +
    `else echo ${SYSTEM_SSH_ERR_NO_TOOL} >&2; exit 49; fi`
  )
}

/** Builds the complete remote shell command for system-ssh deletes (parent-symlink safe across python3, node, and POSIX sh). */
export function buildSystemSshDeleteCommand(rootPosix: string, displayPath: string): string {
  assertSafeSystemSshRootPath(rootPosix)
  assertSafeSystemSshRelPath(displayPath)
  const pyDel = quotePosixShell(buildPythonDeleteScript())
  const nodeDel = quotePosixShell(buildNodeDeleteScript())
  const posixDel = quotePosixShell(buildPosixDeleteScript())
  const qRoot = quotePosixShell(rootPosix)
  const qRel = quotePosixShell(displayPath)
  return (
    `if command -v python3 >/dev/null 2>&1; then python3 -c ${pyDel} ${qRoot} ${qRel}; ` +
    `elif command -v node >/dev/null 2>&1; then node -e ${nodeDel} ${qRoot} ${qRel}; ` +
    `else sh -c ${posixDel} _ ${qRoot} ${qRel}; fi`
  )
}

export async function systemSshReadBinaryFile(
  conn: SshConnection,
  rootPosix: string,
  displayPath: string,
  maxBytes: number,
  signal?: AbortSignal
): Promise<Buffer> {
  assertSafeSystemSshRootPath(rootPosix)
  assertSafeSystemSshRelPath(displayPath)
  const safeMax = assertSafeSystemSshInt('maxBytes', maxBytes)
  const chunks: Buffer[] = []
  let offset = 0
  let totalSize = -1

  while (totalSize < 0 || offset < totalSize) {
    const chunkLen = Math.min(SYSTEM_SSH_READ_CHUNK_BYTES, safeMax - offset + 1)
    const script = buildSystemSshReadCommand(rootPosix, displayPath, offset, chunkLen, safeMax)
    let raw: string
    try {
      raw = await execCommand(conn, script, { timeoutMs: SSH_SYSTEM_IO_TIMEOUT_MS, signal })
    } catch (err) {
      mapSystemSshError(err, displayPath, safeMax)
    }
    const nl = raw.indexOf('\n')
    const header = (nl !== -1 ? raw.slice(0, nl) : raw).trim()
    const b64 = (nl !== -1 ? raw.slice(nl + 1) : '').replace(/\s+/g, '')
    if (!header.startsWith('SIZE:')) {
      throw new Error(`Unexpected system-ssh read response for "${displayPath}".`)
    }
    const parsedSize = Number.parseInt(header.slice(5), 10)
    if (!Number.isFinite(parsedSize) || parsedSize < 0) {
      throw new Error(`Invalid file size header for "${displayPath}".`)
    }
    if (parsedSize > safeMax) {
      throw new Error(`File "${displayPath}" exceeds ${safeMax} bytes limit.`)
    }
    totalSize = parsedSize
    const buf = b64 ? Buffer.from(b64, 'base64') : Buffer.alloc(0)
    chunks.push(buf)
    offset += buf.byteLength
    if (buf.byteLength === 0) {
      break
    }
  }
  const merged = Buffer.concat(chunks)
  if (merged.byteLength > safeMax) {
    throw new Error(`File "${displayPath}" exceeds ${safeMax} bytes limit.`)
  }
  return merged
}

export async function systemSshWriteTextFile(
  conn: SshConnection,
  rootPosix: string,
  displayPath: string,
  content: string,
  signal?: AbortSignal
): Promise<{ created: boolean }> {
  const script = buildSystemSshWriteCommand(rootPosix, displayPath)
  const b64Payload = Buffer.from(content, 'utf8').toString('base64')
  try {
    const out = await execCommand(conn, script, {
      timeoutMs: SSH_SYSTEM_IO_TIMEOUT_MS,
      signal,
      stdin: Readable.from([b64Payload])
    })
    return { created: out.trim() === 'CREATED' }
  } catch (err) {
    mapSystemSshError(err, displayPath)
  }
}

export {
  buildSystemSshDirContainmentCommand,
  systemSshAssertDirContained
} from './ssh-system-dir-containment'

export async function systemSshDeleteFile(
  conn: SshConnection,
  rootPosix: string,
  displayPath: string,
  signal?: AbortSignal
): Promise<void> {
  const script = buildSystemSshDeleteCommand(rootPosix, displayPath)
  try {
    await execCommand(conn, script, { timeoutMs: SSH_SYSTEM_IO_TIMEOUT_MS, signal })
  } catch (err) {
    mapSystemSshError(err, displayPath)
  }
}
