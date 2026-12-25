// Multi-runtime (python3 / node / POSIX sh) symlink & realpath directory containment check for OpenSSH `system-ssh` transport.
// SECURITY: User paths are NEVER interpolated into shell bodies -- passed strictly as single-quoted positional arguments.
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import type { SshConnection } from '../../ssh/connection/ssh-connection'
import { execCommand, isSshCommandExitError } from '../../ssh/remote-exec/remote-exec-command'
import { PathSandboxError } from '../pelago-direct-path-primitives'
import {
  assertSafeSystemSshRelPath,
  assertSafeSystemSshRootPath,
  buildPosixWalkGuard,
  SYSTEM_SSH_ERR_ESCAPE,
  SYSTEM_SSH_ERR_NOT_DIR,
  SYSTEM_SSH_ERR_NOT_FOUND,
  SYSTEM_SSH_ERR_SYMLINK
} from './ssh-system-file-io-scripts'

const SSH_SYSTEM_DIR_CHECK_TIMEOUT_MS = 20_000

export function buildPythonDirContainmentScript(): string {
  return [
    'import os, sys',
    'root, rel = sys.argv[1], sys.argv[2]',
    'real_root = os.path.realpath(root)',
    'segs = [s for s in rel.split("/") if s and s != "."]',
    'if not segs or any(s == ".." for s in segs): sys.stderr.write("PELAGO_ERR_ESCAPE\\n"); sys.exit(43)',
    'cur = real_root',
    'for seg in segs:',
    '  cur = os.path.join(cur, seg)',
    '  if not os.path.lexists(cur): sys.stderr.write("PELAGO_ERR_NOT_FOUND\\n"); sys.exit(44)',
    '  if os.path.islink(cur): sys.stderr.write("PELAGO_ERR_SYMLINK\\n"); sys.exit(41)',
    '  if not os.path.isdir(cur): sys.stderr.write("PELAGO_ERR_NOT_DIR\\n"); sys.exit(42)',
    'if os.path.commonpath([real_root, os.path.realpath(cur)]) != real_root: sys.stderr.write("PELAGO_ERR_ESCAPE\\n"); sys.exit(43)'
  ].join('\n')
}

export function buildNodeDirContainmentScript(): string {
  return [
    'const fs = require("fs"), path = require("path");',
    'const [root, rel] = process.argv.slice(1);',
    'const realRoot = fs.realpathSync(root);',
    'const segs = rel.split("/").filter((s) => s && s !== ".");',
    'if (!segs.length || segs.some((s) => s === "..")) { process.stderr.write("PELAGO_ERR_ESCAPE\\n"); process.exit(43); }',
    'let cur = realRoot;',
    'for (let i = 0; i < segs.length; i++) {',
    '  cur = path.join(cur, segs[i]);',
    '  let st; try { st = fs.lstatSync(cur); } catch { process.stderr.write("PELAGO_ERR_NOT_FOUND\\n"); process.exit(44); }',
    '  if (st.isSymbolicLink()) { process.stderr.write("PELAGO_ERR_SYMLINK\\n"); process.exit(41); }',
    '  if (!st.isDirectory()) { process.stderr.write("PELAGO_ERR_NOT_DIR\\n"); process.exit(42); }',
    '}',
    'const realLeaf = fs.realpathSync(cur);',
    'const r = path.relative(realRoot, realLeaf);',
    'if (r === ".." || r.startsWith(".." + path.sep) || r.startsWith("../") || path.isAbsolute(r)) { process.stderr.write("PELAGO_ERR_ESCAPE\\n"); process.exit(43); }'
  ].join(' ')
}

export function buildPosixDirContainmentScript(): string {
  return [
    buildPosixWalkGuard('read'),
    'if [ -L "$_cur" ]; then echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
    'if [ ! -e "$_cur" ]; then echo PELAGO_ERR_NOT_FOUND >&2; exit 44; fi',
    'if [ ! -d "$_cur" ]; then echo PELAGO_ERR_NOT_DIR >&2; exit 42; fi',
    '_ldir=$(cd -- "$_cur" 2>/dev/null && pwd -P) || { echo PELAGO_ERR_ESCAPE >&2; exit 43; }',
    'case "$_ldir" in',
    '  "$_r"|"$_r"/*) ;;',
    '  *) if [ "$_r" != "/" ]; then echo PELAGO_ERR_ESCAPE >&2; exit 43; fi ;;',
    'esac'
  ].join('\n')
}

/** Builds the complete remote shell command verifying a relative directory path contains no symlinks and stays inside `rootPosix`. */
export function buildSystemSshDirContainmentCommand(rootPosix: string, displayPath: string): string {
  assertSafeSystemSshRootPath(rootPosix)
  assertSafeSystemSshRelPath(displayPath)
  const pyCode = quotePosixShell(buildPythonDirContainmentScript())
  const nodeCode = quotePosixShell(buildNodeDirContainmentScript())
  const posixCode = quotePosixShell(buildPosixDirContainmentScript())
  const qRoot = quotePosixShell(rootPosix)
  const qRel = quotePosixShell(displayPath)
  return (
    `if command -v python3 >/dev/null 2>&1; then python3 -c ${pyCode} ${qRoot} ${qRel}; ` +
    `elif command -v node >/dev/null 2>&1; then node -e ${nodeCode} ${qRoot} ${qRel}; ` +
    `else sh -c ${posixCode} _ ${qRoot} ${qRel}; fi`
  )
}

function mapSystemSshDirError(err: unknown, displayPath: string): never {
  const msg = isSshCommandExitError(err)
    ? `${err.stdout}\n${err.message}`
    : err instanceof Error
      ? err.message
      : String(err)
  if (msg.includes(SYSTEM_SSH_ERR_SYMLINK)) {
    throw new PathSandboxError(`Refusing operation through symbolic link "${displayPath}".`)
  }
  if (msg.includes(SYSTEM_SSH_ERR_ESCAPE)) {
    throw new PathSandboxError(`Path "${displayPath}" escapes workspace root.`)
  }
  if (msg.includes(SYSTEM_SSH_ERR_NOT_DIR)) {
    throw new PathSandboxError(`Path "${displayPath}" is not a directory.`)
  }
  if (msg.includes(SYSTEM_SSH_ERR_NOT_FOUND)) {
    throw new Error(`Directory not found: ${displayPath}`)
  }
  throw err
}

export async function systemSshAssertDirContained(
  conn: SshConnection,
  rootPosix: string,
  displayPath: string,
  signal?: AbortSignal
): Promise<void> {
  const script = buildSystemSshDirContainmentCommand(rootPosix, displayPath)
  try {
    await execCommand(conn, script, { timeoutMs: SSH_SYSTEM_DIR_CHECK_TIMEOUT_MS, signal })
  } catch (err) {
    mapSystemSshDirError(err, displayPath)
  }
}
