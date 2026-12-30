// Strict cross-shell parser for read-only existence probes (`if exist`, `[ -e/-d/-f ]`, `test -e/-d/-f`).
import { isProtectedDirectRead, type DirectReadScope } from './pelago-direct-plain-read'
import { hasSensitiveExternalRelativePath } from './pelago-direct-readonly-allowlist'

export type ParsedExistenceCommand = {
  kind: 'cmd_if_exist' | 'posix_test'
  targetPath: string
}

// Echo body allows only plain literal words (zero shell operators, expansions, redirects, or quotes).
const SAFE_ECHO_BODY = String.raw`[A-Za-z0-9\u4e00-\u9fff _.:/-]{1,80}`
const SAFE_QUOTED_PATH = String.raw`(?:"([^"$\x60&|<>^!%\r\n*?{}]+)"|'([^'\x60&|<>^!%\r\n*?{}]+)')`
const SAFE_UNQUOTED_PATH = String.raw`([^\s"'$\x60&|;<>^!%()[\]{}*?~\r\n]+)`

const CMD_IF_EXIST_RE = new RegExp(
  String.raw`^if[ \t]+(?:not[ \t]+)?exist[ \t]+(?:${SAFE_QUOTED_PATH}|${SAFE_UNQUOTED_PATH})[ \t]+\([ \t]*echo[ \t]+${SAFE_ECHO_BODY}[ \t]*\)(?:[ \t]+else[ \t]+\([ \t]*echo[ \t]+${SAFE_ECHO_BODY}[ \t]*\))?$`,
  'i'
)

const POSIX_BRACKET_TEST_RE = new RegExp(
  String.raw`^\[[ \t]+-[edf][ \t]+(?:${SAFE_QUOTED_PATH}|${SAFE_UNQUOTED_PATH})[ \t]+\]$`
)

const POSIX_WORD_TEST_RE = new RegExp(
  String.raw`^test[ \t]+-[edf][ \t]+(?:${SAFE_QUOTED_PATH}|${SAFE_UNQUOTED_PATH})$`
)

const FORBIDDEN_EXISTENCE_CHARS_RE =
  /[\p{Cc}\u00a0\u200b-\u200f\u2018-\u201f\u2028\u2029\u202a-\u202e\u2032\u2033\u2060-\u206f\ufeff`]/u

/** Parses a strict single existence check command (no side effects, no injected commands, no expansions). */
export function parseStrictExistenceCommand(rawPart: string): ParsedExistenceCommand | null {
  const trimmed = rawPart.trim()
  if (!trimmed || trimmed.length > 1024 || FORBIDDEN_EXISTENCE_CHARS_RE.test(trimmed)) {
    return null
  }
  if (trimmed.includes('$(') || trimmed.includes('${')) {
    return null
  }
  const cmdMatch = CMD_IF_EXIST_RE.exec(trimmed)
  if (cmdMatch) {
    const targetPath = (cmdMatch[1] ?? cmdMatch[2] ?? cmdMatch[3] ?? '').trim()
    return targetPath ? { kind: 'cmd_if_exist', targetPath } : null
  }
  const bracketMatch = POSIX_BRACKET_TEST_RE.exec(trimmed)
  if (bracketMatch) {
    const targetPath = (bracketMatch[1] ?? bracketMatch[2] ?? bracketMatch[3] ?? '').trim()
    return targetPath ? { kind: 'posix_test', targetPath } : null
  }
  const wordMatch = POSIX_WORD_TEST_RE.exec(trimmed)
  if (wordMatch) {
    const targetPath = (wordMatch[1] ?? wordMatch[2] ?? wordMatch[3] ?? '').trim()
    return targetPath ? { kind: 'posix_test', targetPath } : null
  }
  return null
}

/** Validates an existence probe target against readable folders/files, refusing protected or secret paths. */
export function checkExistenceTargetInScope(
  parsed: ParsedExistenceCommand,
  resolvedPath: string | null,
  matchedRoot: string | null,
  scope: DirectReadScope
): string | null {
  if (!resolvedPath || !parsed.targetPath) {
    return null
  }
  if (isProtectedDirectRead(resolvedPath, scope)) {
    return null
  }
  if (matchedRoot) {
    const normRoot = matchedRoot.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
    const normTarget = resolvedPath.replaceAll('\\', '/').replace(/\/+$/, '')
    if (normTarget.toLowerCase().startsWith(`${normRoot}/`)) {
      const rel = normTarget.slice(normRoot.length + 1)
      if (hasSensitiveExternalRelativePath(rel)) {
        return null
      }
    }
  }
  return resolvedPath
}
