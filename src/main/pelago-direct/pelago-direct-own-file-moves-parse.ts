// Pure syntax parser for a single move, rename, copy, or folder-creation shell command whose quoting
// and switches have the same unambiguous meaning in PowerShell and Bash.
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { hasUnsafeWindowsSegment } from './pelago-direct-plain-read'
import type { GovernedParsedToken } from './pelago-direct-worker-command'

export type OwnFileMoveKind = 'move' | 'copy' | 'mkdir'

export type ParsedOwnFileMove = {
  kind: OwnFileMoveKind
  from?: string
  to: string
  /** True for Rename-Item / ren / rni where `to` is a new filename in `dirname(from)`. */
  renameInPlace?: boolean
}

const MOVE_PS_CMDS = new Set(['move-item', 'move', 'mi'])
const RENAME_PS_CMDS = new Set(['rename-item', 'ren', 'rni'])
const COPY_PS_CMDS = new Set(['copy-item', 'copy', 'cpi'])

const UNSAFE_PATH_CHARS_RE = /[\0\p{Cc}*?[\]$\x60]/u
const DOTDOT_SEGMENT_RE = /(?:^|[\\/])\.\.(?:$|[\\/])/
export const WIN_DRIVE_PREFIX_RE = /^[a-z]:[\\/]/i

function isAbsoluteRawPath(raw: string): boolean {
  return raw.startsWith('/') || WIN_DRIVE_PREFIX_RE.test(raw)
}

export function isCleanPathText(raw: string): boolean {
  if (!raw || raw !== raw.trim()) {
    return false
  }
  if (/^[-~]|^[\\/]{2}/.test(raw)) {
    return false
  }
  if (UNSAFE_PATH_CHARS_RE.test(raw) || DOTDOT_SEGMENT_RE.test(raw)) {
    return false
  }
  const withoutDrive = raw.replace(WIN_DRIVE_PREFIX_RE, '')
  if (withoutDrive.includes(':')) {
    return false
  }
  return !hasUnsafeWindowsSegment(withoutDrive.replace(/[\\/]+$/, ''))
}

function isCleanPathToken(tok: GovernedParsedToken): boolean {
  if (!isCleanPathText(tok.text)) {
    return false
  }
  // Unquoted `,` builds an array in PowerShell; unquoted `@` triggers splatting; unquoted `+` concatenates in cmd.exe copy.
  return tok.wasQuoted || (!tok.text.startsWith('@') && !tok.text.includes(',') && !tok.text.includes('+'))
}

function parsePsTwoArg(
  rest: readonly GovernedParsedToken[],
  destFlag: '-destination' | '-newname'
): { from: string; to: string } | null {
  let namedFrom: string | null = null
  let namedTo: string | null = null
  const positional: string[] = []
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i]!
    if (!tok.wasQuoted && tok.text.startsWith('-')) {
      const flag = tok.text.toLowerCase()
      const next = rest[i + 1]
      if (!next || !isCleanPathToken(next)) {
        return null
      }
      if (flag === '-path' || flag === '-literalpath') {
        if (namedFrom !== null) {
          return null
        }
        namedFrom = next.text
      } else if (flag === destFlag) {
        if (namedTo !== null) {
          return null
        }
        namedTo = next.text
      } else {
        return null
      }
      i += 1
      continue
    }
    if (!isCleanPathToken(tok)) {
      return null
    }
    positional.push(tok.text)
  }
  let idx = 0
  const from = namedFrom ?? positional[idx++] ?? null
  const to = namedTo ?? positional[idx++] ?? null
  return from !== null && to !== null && idx === positional.length ? { from, to } : null
}

function parsePsNewItemDir(rest: readonly GovernedParsedToken[]): ParsedOwnFileMove | null {
  let sawDirType = false
  let sawForce = false
  let namedPath: string | null = null
  let namedName: string | null = null
  const positional: string[] = []
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i]!
    if (!tok.wasQuoted && tok.text.startsWith('-')) {
      const flag = tok.text.toLowerCase()
      if (flag === '-force') {
        if (sawForce) {
          return null
        }
        sawForce = true
        continue
      }
      const next = rest[i + 1]
      if (!next) {
        return null
      }
      if (flag === '-itemtype') {
        if (sawDirType || next.text.toLowerCase() !== 'directory') {
          return null
        }
        sawDirType = true
      } else if (flag === '-path') {
        if (namedPath !== null || !isCleanPathToken(next)) {
          return null
        }
        namedPath = next.text
      } else if (flag === '-name') {
        if (namedName !== null || !isCleanPathToken(next)) {
          return null
        }
        namedName = next.text
      } else {
        return null
      }
      i += 1
      continue
    }
    if (!isCleanPathToken(tok)) {
      return null
    }
    positional.push(tok.text)
  }
  if (!sawDirType || positional.length > 1 || (namedPath !== null && positional.length > 0)) {
    return null
  }
  const basePath = namedPath ?? positional[0] ?? null
  if (basePath === null && namedName === null) {
    return null
  }
  if (basePath !== null && namedName !== null) {
    if (isAbsoluteRawPath(namedName)) {
      return null
    }
    const sep = basePath.includes('\\') ? '\\' : '/'
    const joined =
      basePath === '.' ? namedName : `${basePath.replace(/[\\/]+$/, '')}${sep}${namedName}`
    return { kind: 'mkdir', to: joined }
  }
  return { kind: 'mkdir', to: (basePath ?? namedName)! }
}

/** Parses one strict single move/rename/copy/mkdir command whose quoting is unambiguous in PowerShell and Bash. */
export function parseOwnFileMoveCommand(command: string): ParsedOwnFileMove | null {
  // Keep allowDoubleQuoteEscapes=false so unquoted `\`, `\"`, `\\`, `\'`, and adjacent quotes all return null.
  const tokens = tokenizeStrictSingleCommand(command.trim())
  if (!tokens || tokens.length < 2 || tokens[0]!.wasQuoted) {
    return null
  }
  const cmd = tokens[0]!.text.toLowerCase()
  const rest = tokens.slice(1)
  if (cmd === 'mv' || cmd === 'cp') {
    if (rest.length !== 2 || !isCleanPathToken(rest[0]!) || !isCleanPathToken(rest[1]!)) {
      return null
    }
    return { kind: cmd === 'mv' ? 'move' : 'copy', from: rest[0]!.text, to: rest[1]!.text }
  }
  if (cmd === 'md') {
    return rest.length === 1 && isCleanPathToken(rest[0]!)
      ? { kind: 'mkdir', to: rest[0]!.text }
      : null
  }
  if (cmd === 'mkdir') {
    if (rest.length === 1 && isCleanPathToken(rest[0]!)) {
      return { kind: 'mkdir', to: rest[0]!.text }
    }
    return rest.length === 2 && !rest[0]!.wasQuoted && rest[0]!.text === '-p' && isCleanPathToken(rest[1]!)
      ? { kind: 'mkdir', to: rest[1]!.text }
      : null
  }
  if (MOVE_PS_CMDS.has(cmd) || COPY_PS_CMDS.has(cmd)) {
    const pair = parsePsTwoArg(rest, '-destination')
    return pair ? { kind: MOVE_PS_CMDS.has(cmd) ? 'move' : 'copy', ...pair } : null
  }
  if (RENAME_PS_CMDS.has(cmd)) {
    const pair = parsePsTwoArg(rest, '-newname')
    if (!pair || /[\\/]/.test(pair.to) || pair.to === '.' || pair.to === '..') {
      return null
    }
    return { kind: 'move', from: pair.from, to: pair.to, renameInPlace: true }
  }
  return cmd === 'new-item' ? parsePsNewItemDir(rest) : null
}
