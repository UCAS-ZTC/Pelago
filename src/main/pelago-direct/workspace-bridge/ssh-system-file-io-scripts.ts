// Remote python3 / node / POSIX shell script builders for OpenSSH system-ssh file I/O fallback.
// SECURITY: User paths are NEVER interpolated into shell script bodies — passed strictly as quoted positional arguments.
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { PathSandboxError } from '../pelago-direct-path-primitives'

export const SYSTEM_SSH_ERR_NO_TOOL = 'PELAGO_ERR_NO_REMOTE_TOOL'
export const SYSTEM_SSH_ERR_SYMLINK = 'PELAGO_ERR_SYMLINK'
export const SYSTEM_SSH_ERR_ESCAPE = 'PELAGO_ERR_ESCAPE'
export const SYSTEM_SSH_ERR_NOT_FILE = 'PELAGO_ERR_NOT_FILE'
export const SYSTEM_SSH_ERR_NOT_DIR = 'PELAGO_ERR_NOT_DIR'
export const SYSTEM_SSH_ERR_SIZE_LIMIT = 'PELAGO_ERR_SIZE_LIMIT'
export const SYSTEM_SSH_ERR_NOT_FOUND = 'PELAGO_ERR_NOT_FOUND'

const CONTROL_CHAR_RE = /[\0\r\n]/

export function assertSafeSystemSshInt(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new PathSandboxError(`Invalid non-negative integer argument "${name}": ${String(value)}.`)
  }
  return value
}

export function assertSafeSystemSshRootPath(rootPosix: string): void {
  if (!rootPosix || CONTROL_CHAR_RE.test(rootPosix) || !rootPosix.startsWith('/')) {
    throw new PathSandboxError(`Invalid remote workspace root path.`)
  }
}

export function assertSafeSystemSshRelPath(displayPath: string): void {
  if (!displayPath || CONTROL_CHAR_RE.test(displayPath)) {
    throw new PathSandboxError('Remote file path contains a NUL or line-break control character.')
  }
  if (displayPath === '.' || displayPath.startsWith('/') || displayPath.endsWith('/')) {
    throw new PathSandboxError(`Invalid relative remote file path "${displayPath}".`)
  }
  const segs = displayPath.split('/')
  if (segs.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new PathSandboxError(`Path "${displayPath}" contains invalid traversal segments.`)
  }
}

export function buildPythonReadScript(): string {
  return [
    'import base64, os, sys',
    'root, rel, offset, length, max_bytes = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])',
    'real_root = os.path.realpath(root)',
    'segs = [s for s in rel.split("/") if s and s != "."]',
    'if not segs or any(s == ".." for s in segs): sys.stderr.write("PELAGO_ERR_ESCAPE\\n"); sys.exit(43)',
    'cur = real_root',
    'for i, seg in enumerate(segs):',
    '  cur = os.path.join(cur, seg)',
    '  if not os.path.lexists(cur): sys.stderr.write("PELAGO_ERR_NOT_FOUND\\n"); sys.exit(44)',
    '  if os.path.islink(cur): sys.stderr.write("PELAGO_ERR_SYMLINK\\n"); sys.exit(41)',
    '  if i < len(segs) - 1 and not os.path.isdir(cur): sys.stderr.write("PELAGO_ERR_NOT_DIR\\n"); sys.exit(42)',
    'real_leaf = os.path.realpath(cur)',
    'if os.path.commonpath([real_root, real_leaf]) != real_root: sys.stderr.write("PELAGO_ERR_ESCAPE\\n"); sys.exit(43)',
    'if not os.path.isfile(cur): sys.stderr.write("PELAGO_ERR_NOT_FILE\\n"); sys.exit(45)',
    'size = os.path.getsize(cur)',
    'if size > max_bytes: sys.stderr.write("PELAGO_ERR_SIZE_LIMIT\\n"); sys.exit(46)',
    'with open(cur, "rb") as f:',
    '  f.seek(offset)',
    '  chunk = f.read(length)',
    'sys.stdout.write(f"SIZE:{size}\\n" + base64.b64encode(chunk).decode("ascii"))'
  ].join('\n')
}

export function buildNodeReadScript(): string {
  return [
    'const fs = require("fs"), path = require("path");',
    'const [root, rel, offS, lenS, maxS] = process.argv.slice(1);',
    'const offset = Number(offS), length = Number(lenS), maxBytes = Number(maxS);',
    'const realRoot = fs.realpathSync(root);',
    'const segs = rel.split("/").filter((s) => s && s !== ".");',
    'if (!segs.length || segs.some((s) => s === "..")) { process.stderr.write("PELAGO_ERR_ESCAPE\\n"); process.exit(43); }',
    'let cur = realRoot;',
    'for (let i = 0; i < segs.length; i++) {',
    '  cur = path.posix.join(cur, segs[i]);',
    '  let st; try { st = fs.lstatSync(cur); } catch { process.stderr.write("PELAGO_ERR_NOT_FOUND\\n"); process.exit(44); }',
    '  if (st.isSymbolicLink()) { process.stderr.write("PELAGO_ERR_SYMLINK\\n"); process.exit(41); }',
    '  if (i < segs.length - 1 && !st.isDirectory()) { process.stderr.write("PELAGO_ERR_NOT_DIR\\n"); process.exit(42); }',
    '}',
    'const realLeaf = fs.realpathSync(cur);',
    'const r = path.posix.relative(realRoot, realLeaf);',
    'if (r === ".." || r.startsWith("../") || path.posix.isAbsolute(r)) { process.stderr.write("PELAGO_ERR_ESCAPE\\n"); process.exit(43); }',
    'const st = fs.lstatSync(cur);',
    'if (!st.isFile()) { process.stderr.write("PELAGO_ERR_NOT_FILE\\n"); process.exit(45); }',
    'if (st.size > maxBytes) { process.stderr.write("PELAGO_ERR_SIZE_LIMIT\\n"); process.exit(46); }',
    'const toRead = Math.max(0, Math.min(length, st.size - offset));',
    'const buf = Buffer.alloc(toRead);',
    'const fd = fs.openSync(cur, "r");',
    'try { if (toRead > 0) fs.readSync(fd, buf, 0, toRead, offset); } finally { fs.closeSync(fd); }',
    'process.stdout.write("SIZE:" + st.size + "\\n" + buf.toString("base64"));'
  ].join(' ')
}

/** Constant POSIX sh walk guard: walks $2 segment-by-segment beneath realpath($1) with globbing disabled and symlink checks at every hop. */
export function buildPosixWalkGuard(mode: 'read' | 'write' | 'delete'): string {
  const mkdirOrCheckParent =
    mode === 'write'
      ? [
          'if [ -L "$_cur" ]; then echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
          'if [ -e "$_cur" ]; then',
          '  if [ ! -d "$_cur" ]; then echo PELAGO_ERR_NOT_DIR >&2; exit 42; fi',
          'else',
          '  mkdir -- "$_cur" || exit 42',
          '  if [ -L "$_cur" ]; then echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
          'fi'
        ].join('\n    ')
      : [
          'if [ -L "$_cur" ]; then echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
          'if [ ! -e "$_cur" ]; then echo PELAGO_ERR_NOT_FOUND >&2; exit 44; fi',
          'if [ ! -d "$_cur" ]; then echo PELAGO_ERR_NOT_DIR >&2; exit 42; fi'
        ].join('\n    ')

  return [
    'set -f',
    '_r=$(cd -- "$1" 2>/dev/null && pwd -P) || { echo PELAGO_ERR_ESCAPE >&2; exit 43; }',
    '_rem="$2"',
    '[ -n "$_rem" ] || { echo PELAGO_ERR_ESCAPE >&2; exit 43; }',
    'case "$_rem" in /*|*/) echo PELAGO_ERR_ESCAPE >&2; exit 43 ;; esac',
    '_cur="$_r"',
    '_has_seg=0',
    'while [ -n "$_rem" ]; do',
    '  case "$_rem" in',
    '    */*) _seg=${_rem%%/*}; _rem=${_rem#*/}; _is_last=0 ;;',
    '    *) _seg=$_rem; _rem=""; _is_last=1 ;;',
    '  esac',
    '  case "$_seg" in ""|.|..) echo PELAGO_ERR_ESCAPE >&2; exit 43 ;; esac',
    '  _has_seg=1',
    '  if [ "$_cur" = "/" ]; then _cur="/$_seg"; else _cur="$_cur/$_seg"; fi',
    '  if [ "$_is_last" -eq 0 ]; then',
    `    ${mkdirOrCheckParent}`,
    '  fi',
    'done',
    '[ "$_has_seg" -eq 1 ] || { echo PELAGO_ERR_ESCAPE >&2; exit 43; }',
    '_parent=${_cur%/*}; [ -n "$_parent" ] || _parent="/"',
    '_pdir=$(cd -- "$_parent" 2>/dev/null && pwd -P) || { echo PELAGO_ERR_ESCAPE >&2; exit 43; }',
    'case "$_pdir" in',
    '  "$_r"|"$_r"/*) ;;',
    '  *) if [ "$_r" != "/" ]; then echo PELAGO_ERR_ESCAPE >&2; exit 43; fi ;;',
    'esac'
  ].join('\n')
}

export function buildPosixReadScript(): string {
  return [
    buildPosixWalkGuard('read'),
    'if [ -L "$_cur" ]; then echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
    'if [ ! -e "$_cur" ]; then echo PELAGO_ERR_NOT_FOUND >&2; exit 44; fi',
    'if [ ! -f "$_cur" ]; then echo PELAGO_ERR_NOT_FILE >&2; exit 45; fi',
    '_sz=$(wc -c < "$_cur" | tr -d \' \\t\\r\\n\')',
    'if [ "$_sz" -gt "$5" ]; then echo PELAGO_ERR_SIZE_LIMIT >&2; exit 46; fi',
    'printf \'SIZE:%s\\n\' "$_sz"',
    'if [ "$3" -eq 0 ]; then',
    '  head -c "$4" < "$_cur" | base64 | tr -d \'\\r\\n\'',
    'else',
    '  _skip=$(( $3 + 1 ))',
    '  tail -c "+$_skip" < "$_cur" | head -c "$4" | base64 | tr -d \'\\r\\n\'',
    'fi'
  ].join('\n')
}

export function buildPosixWriteScript(): string {
  return [
    buildPosixWalkGuard('write'),
    'if [ -L "$_cur" ]; then echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
    'if [ -d "$_cur" ]; then echo PELAGO_ERR_NOT_FILE >&2; exit 45; fi',
    '_ex=0; if [ -e "$_cur" ]; then _ex=1; fi',
    '_tmp="$_cur.pelago-tmp.$$"',
    'if [ -L "$_tmp" ]; then echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
    'if printf \'\' | base64 -d >/dev/null 2>&1; then base64 -d > "$_tmp"; else base64 -D > "$_tmp"; fi || { rm -f -- "$_tmp" 2>/dev/null || true; exit 48; }',
    'if [ -L "$_cur" ]; then rm -f -- "$_tmp" 2>/dev/null || true; echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
    'mv -f -- "$_tmp" "$_cur" || { rm -f -- "$_tmp" 2>/dev/null || true; exit 48; }',
    'if [ "$_ex" -eq 1 ]; then printf UPDATED; else printf CREATED; fi'
  ].join('\n')
}

export function buildPosixDeleteScript(): string {
  return [
    buildPosixWalkGuard('delete'),
    'if [ -L "$_cur" ]; then echo PELAGO_ERR_SYMLINK >&2; exit 41; fi',
    'if [ ! -e "$_cur" ]; then echo PELAGO_ERR_NOT_FOUND >&2; exit 44; fi',
    'if [ ! -f "$_cur" ]; then echo PELAGO_ERR_NOT_FILE >&2; exit 45; fi',
    'rm -f -- "$_cur"'
  ].join('\n')
}

export function buildPosixReadFallback(
  rootPosix: string,
  displayPath: string,
  offset: number,
  length: number,
  maxBytes: number
): string {
  assertSafeSystemSshRootPath(rootPosix)
  assertSafeSystemSshRelPath(displayPath)
  const safeOffset = assertSafeSystemSshInt('offset', offset)
  const safeLength = assertSafeSystemSshInt('length', length)
  const safeMax = assertSafeSystemSshInt('maxBytes', maxBytes)
  const qScript = quotePosixShell(buildPosixReadScript())
  return `sh -c ${qScript} _ ${quotePosixShell(rootPosix)} ${quotePosixShell(displayPath)} ${safeOffset} ${safeLength} ${safeMax}`
}

export function buildPythonWriteScript(): string {
  return [
    'import base64, os, sys',
    'root, rel = sys.argv[1], sys.argv[2]',
    'real_root = os.path.realpath(root)',
    'segs = [s for s in rel.split("/") if s and s != "."]',
    'if not segs or any(s == ".." for s in segs): sys.stderr.write("PELAGO_ERR_ESCAPE\\n"); sys.exit(43)',
    'cur = real_root',
    'for seg in segs[:-1]:',
    '  cur = os.path.join(cur, seg)',
    '  if os.path.lexists(cur):',
    '    if os.path.islink(cur): sys.stderr.write("PELAGO_ERR_SYMLINK\\n"); sys.exit(41)',
    '    if not os.path.isdir(cur): sys.stderr.write("PELAGO_ERR_NOT_DIR\\n"); sys.exit(42)',
    '  else: os.mkdir(cur)',
    'leaf = os.path.join(cur, segs[-1])',
    'existed = os.path.lexists(leaf)',
    'if existed:',
    '  if os.path.islink(leaf): sys.stderr.write("PELAGO_ERR_SYMLINK\\n"); sys.exit(41)',
    '  if os.path.isdir(leaf): sys.stderr.write("PELAGO_ERR_NOT_FILE\\n"); sys.exit(45)',
    'if os.path.commonpath([real_root, os.path.realpath(cur)]) != real_root: sys.stderr.write("PELAGO_ERR_ESCAPE\\n"); sys.exit(43)',
    'data = base64.b64decode(sys.stdin.read().strip().encode("ascii"))',
    'tmp = f"{leaf}.pelago-tmp.{os.getpid()}"',
    'with open(tmp, "wb") as f: f.write(data)',
    'os.replace(tmp, leaf)',
    'sys.stdout.write("UPDATED" if existed else "CREATED")'
  ].join('\n')
}

export function buildNodeWriteScript(): string {
  return [
    'const fs = require("fs"), path = require("path");',
    'const [root, rel] = process.argv.slice(1);',
    'const realRoot = fs.realpathSync(root);',
    'const segs = rel.split("/").filter((s) => s && s !== ".");',
    'if (!segs.length || segs.some((s) => s === "..")) { process.stderr.write("PELAGO_ERR_ESCAPE\\n"); process.exit(43); }',
    'let cur = realRoot;',
    'for (let i = 0; i < segs.length - 1; i++) {',
    '  cur = path.posix.join(cur, segs[i]);',
    '  let st = null; try { st = fs.lstatSync(cur); } catch {}',
    '  if (st) {',
    '    if (st.isSymbolicLink()) { process.stderr.write("PELAGO_ERR_SYMLINK\\n"); process.exit(41); }',
    '    if (!st.isDirectory()) { process.stderr.write("PELAGO_ERR_NOT_DIR\\n"); process.exit(42); }',
    '  } else { fs.mkdirSync(cur); }',
    '}',
    'const leaf = path.posix.join(cur, segs[segs.length - 1]);',
    'let existed = false;',
    'try {',
    '  const st = fs.lstatSync(leaf); existed = true;',
    '  if (st.isSymbolicLink()) { process.stderr.write("PELAGO_ERR_SYMLINK\\n"); process.exit(41); }',
    '  if (st.isDirectory()) { process.stderr.write("PELAGO_ERR_NOT_FILE\\n"); process.exit(45); }',
    '} catch {}',
    'const r = path.posix.relative(realRoot, fs.realpathSync(cur));',
    'if (r === ".." || r.startsWith("../") || path.posix.isAbsolute(r)) { process.stderr.write("PELAGO_ERR_ESCAPE\\n"); process.exit(43); }',
    'const b64 = fs.readFileSync(0, "utf8").replace(/\\s+/g, "");',
    'const tmp = leaf + ".pelago-tmp." + process.pid;',
    'fs.writeFileSync(tmp, Buffer.from(b64, "base64"));',
    'fs.renameSync(tmp, leaf);',
    'process.stdout.write(existed ? "UPDATED" : "CREATED");'
  ].join(' ')
}

export function buildPythonDeleteScript(): string {
  return [
    'import os, sys',
    'root, rel = sys.argv[1], sys.argv[2]',
    'real_root = os.path.realpath(root)',
    'segs = [s for s in rel.split("/") if s and s != "."]',
    'if not segs or any(s == ".." for s in segs): sys.stderr.write("PELAGO_ERR_ESCAPE\\n"); sys.exit(43)',
    'cur = real_root',
    'for i, seg in enumerate(segs):',
    '  cur = os.path.join(cur, seg)',
    '  if not os.path.lexists(cur): sys.stderr.write("PELAGO_ERR_NOT_FOUND\\n"); sys.exit(44)',
    '  if os.path.islink(cur): sys.stderr.write("PELAGO_ERR_SYMLINK\\n"); sys.exit(41)',
    '  if i < len(segs) - 1 and not os.path.isdir(cur): sys.stderr.write("PELAGO_ERR_NOT_DIR\\n"); sys.exit(42)',
    'if os.path.commonpath([real_root, os.path.realpath(cur)]) != real_root: sys.stderr.write("PELAGO_ERR_ESCAPE\\n"); sys.exit(43)',
    'if not os.path.isfile(cur): sys.stderr.write("PELAGO_ERR_NOT_FILE\\n"); sys.exit(45)',
    'os.unlink(cur)'
  ].join('\n')
}

export function buildNodeDeleteScript(): string {
  return [
    'const fs = require("fs"), path = require("path");',
    'const [root, rel] = process.argv.slice(1);',
    'const realRoot = fs.realpathSync(root);',
    'const segs = rel.split("/").filter((s) => s && s !== ".");',
    'if (!segs.length || segs.some((s) => s === "..")) { process.stderr.write("PELAGO_ERR_ESCAPE\\n"); process.exit(43); }',
    'let cur = realRoot;',
    'for (let i = 0; i < segs.length; i++) {',
    '  cur = path.posix.join(cur, segs[i]);',
    '  let st; try { st = fs.lstatSync(cur); } catch { process.stderr.write("PELAGO_ERR_NOT_FOUND\\n"); process.exit(44); }',
    '  if (st.isSymbolicLink()) { process.stderr.write("PELAGO_ERR_SYMLINK\\n"); process.exit(41); }',
    '  if (i < segs.length - 1 && !st.isDirectory()) { process.stderr.write("PELAGO_ERR_NOT_DIR\\n"); process.exit(42); }',
    '}',
    'const realLeaf = fs.realpathSync(cur);',
    'const r = path.posix.relative(realRoot, realLeaf);',
    'if (r === ".." || r.startsWith("../") || path.posix.isAbsolute(r)) { process.stderr.write("PELAGO_ERR_ESCAPE\\n"); process.exit(43); }',
    'const st = fs.lstatSync(cur);',
    'if (!st.isFile()) { process.stderr.write("PELAGO_ERR_NOT_FILE\\n"); process.exit(45); }',
    'fs.unlinkSync(cur);'
  ].join(' ')
}
