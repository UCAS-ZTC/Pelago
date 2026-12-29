// PowerShell raw-quote safety check and unquoted Windows path normalizer for governed Pelago CLI commands.
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

const PS_FORBIDDEN_UNQUOTED_RE =
  /[;|&$\x60><(){}[\]~*?!^%'\u1680\u2000-\u200a\u2013-\u2015\u202f\u205f\u3000]/

/** An unquoted Windows drive or relative path of plain names, whole word or right after `=`. */
const PLAIN_WINDOWS_PATH_RE =
  /^(?:[a-z]:(?:\\[\p{L}\p{N}._-]+)+|[\p{L}\p{N}_-]+(?:\\[\p{L}\p{N}._-]+)+)$/iu

/**
 * PowerShell treats `\` as literal rather than an escape, so `\"` inside POSIX double quotes toggles
 * PowerShell's quoting state. Allow `\"` only when raw quotes stay balanced per token and every
 * substring exposed outside PowerShell quotes inside a POSIX double-quoted token is plain text.
 */
export function isSafeUnderPowerShellRawQuotes(raw: string): boolean {
  let psQuote: "'" | '"' | null = null
  let posixQuote: "'" | '"' | null = null
  let exposed = ''
  const flushExposed = (): boolean => {
    if (!exposed) {
      return true
    }
    const trimmed = exposed.endsWith('\\') ? exposed.slice(0, -1) : exposed
    exposed = ''
    for (const word of trimmed.split(' ').filter(Boolean)) {
      if (
        /^[-@.~/]/.test(word) ||
        /[:/\\]|\.\./.test(word) ||
        isSensitiveWorkspaceSecretPath(word)
      ) {
        return false
      }
    }
    return true
  }

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    const prevPosix = posixQuote
    if (posixQuote === '"') {
      if (ch === '\\' && (raw[i + 1] === '"' || raw[i + 1] === '\\')) {
        if (psQuote === null && raw[i + 1] === '\\') {
          return false
        }
        if (raw[i + 1] === '"') {
          if (psQuote === '"') {
            psQuote = null
          } else if (psQuote === null) {
            exposed += '\\'
            if (!flushExposed()) {
              return false
            }
            psQuote = '"'
          }
          i += 1
          continue
        }
        i += 1
        continue
      }
      if (ch === '"') {
        // Every double-quoted token must close in both POSIX and PowerShell at the exact same quote.
        if (psQuote !== '"') {
          return false
        }
        posixQuote = null
        psQuote = null
        continue
      }
    } else if (posixQuote === "'") {
      if (ch === "'") {
        posixQuote = null
      }
    } else if (ch === '"' || ch === "'") {
      posixQuote = ch
    }

    if (psQuote !== null) {
      if (ch === psQuote) {
        psQuote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      if (prevPosix === '"' && ch === "'") {
        return false
      }
      if (!flushExposed()) {
        return false
      }
      psQuote = ch
      continue
    }
    if (PS_FORBIDDEN_UNQUOTED_RE.test(ch)) {
      return false
    }
    if (prevPosix === '"') {
      exposed += ch
    }
  }
  return psQuote === null && posixQuote === null && flushExposed()
}

function convertPlainWindowsPathWord(word: string): string {
  if (PLAIN_WINDOWS_PATH_RE.test(word)) {
    return word.replaceAll('\\', '/')
  }
  const eqIdx = word.indexOf('=')
  if (eqIdx > 0) {
    const value = word.slice(eqIdx + 1)
    if (PLAIN_WINDOWS_PATH_RE.test(value)) {
      return `${word.slice(0, eqIdx + 1)}${value.replaceAll('\\', '/')}`
    }
  }
  return word
}

export function withReadableDrivePaths(command: string): string {
  let out = ''
  let i = 0
  while (i < command.length) {
    const ch = command[i]!
    if (ch === ' ') {
      out += ch
      i += 1
      continue
    }
    if (ch === '"' || ch === "'") {
      const start = i
      const quote = ch
      i += 1
      while (i < command.length) {
        if (quote === '"' && command[i] === '\\' && (command[i + 1] === '"' || command[i + 1] === '\\')) {
          i += 2
          continue
        }
        if (command[i] === quote) {
          i += 1
          break
        }
        i += 1
      }
      out += command.slice(start, i)
      continue
    }
    const start = i
    while (i < command.length && command[i] !== ' ' && command[i] !== '"' && command[i] !== "'") {
      i += 1
    }
    const word = command.slice(start, i)
    // Only normalize whole unquoted words (not adjacent to an opening quote like `x"y`).
    const touchesQuote = i < command.length && (command[i] === '"' || command[i] === "'")
    out += touchesQuote ? word : convertPlainWindowsPathWord(word)
  }
  return out
}
