// Shared checks built on `pelago-cli-command-catalog`: short waits, CLI file-flag boundary checks,
// catalog-driven view matching, and Tier 1/2 Pelago command verification inside compound commands.
import { isChatRecordPath } from './chat-folding/chat-record-path'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { resolvePelagoCliCommand } from './pelago-cli-command-catalog'
import { parseGovernedTokens } from './pelago-direct-command-tokenizer'
import type { ShellCommand } from './pelago-direct-command-words'
import {
  type DirectReadScope,
  isPlainCommandFilePath,
  isPlainReadOnlyCommandPath
} from './pelago-direct-plain-read'
import { isUndoProtectedPath } from './pelago-direct-undo-tool-def'
import type { GovernedParsedToken } from './pelago-direct-worker-command'

export const MAX_SHORT_SLEEP_SECONDS = 600

const POSIX_SLEEP_RE = /^[ \t]*sleep[ \t]+(\d+(?:\.\d+)?)(s|m)?[ \t]*$/i
const PWSH_SLEEP_RE =
  /^[ \t]*start-sleep(?:[ \t]+-(?:(s|seconds)|(m|milliseconds)))?[ \t]+(\d+(?:\.\d+)?)[ \t]*$/i
const WAIT_SEP_RE = /^(.*?)[ \t]*(?:;|&&)[ \t]*(.+)$/
const TEXT_FILE_FLAG_RE = /^--[a-z][a-z-]*-file$/
const BARE_PELAGO_CLI_RE = /^(?:pelago|orca|orca-dev)$/i
const UNSAFE_COMPOUND_ARG_RE = /[\p{Cc}$\x60%]/u

/** Commands where `--from` names a local file path rather than a sender handle. */
const FILE_FROM_COMMANDS = new Set([
  'bot doc write',
  'bot web search',
  'bot web read',
  'bot browser open',
  'bot browser type',
  'bot vault request',
  'bot company-tool add',
  'bot server run',
  'bot server copy',
  'bot email draft',
  'bot a2a delegate'
])

/** Commands where `--file` attaches/uploads a file and still requires owner approval. */
const DISALLOWED_FILE_FLAG_COMMANDS = new Set(['bot item set', 'bot item comment', 'orchestration send'])

/** True for a standalone `sleep` or `Start-Sleep` command waiting at most 600 seconds. */
export function isShortSleepCommand(raw: string): boolean {
  if (!raw || /[\r\n]/.test(raw)) {
    return false
  }
  const posixMatch = POSIX_SLEEP_RE.exec(raw)
  if (posixMatch) {
    const value = Number(posixMatch[1])
    const seconds = posixMatch[2]?.toLowerCase() === 'm' ? value * 60 : value
    return Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_SHORT_SLEEP_SECONDS
  }
  const pwshMatch = PWSH_SLEEP_RE.exec(raw)
  if (pwshMatch) {
    const value = Number(pwshMatch[3])
    const seconds = pwshMatch[2] ? value / 1000 : value
    return Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_SHORT_SLEEP_SECONDS
  }
  return false
}

/** Strips a single leading short sleep (`sleep 20; ...` or `Start-Sleep -Seconds 30 && ...`). */
export function stripShortWaitPrefix(raw: string): string {
  if (/[\r\n]/.test(raw)) {
    return raw
  }
  const match = WAIT_SEP_RE.exec(raw.trim())
  if (match && isShortSleepCommand(match[1]!)) {
    return match[2]!
  }
  return raw
}

export type PelagoCommandFilePaths = {
  readPaths: string[]
  readOnlySourcePaths?: string[]
  writePaths: string[]
  hasDisallowedFileFlag: boolean
}

function splitFlagAndValue(
  args: readonly string[],
  index: number,
  tokens?: readonly GovernedParsedToken[],
  tokenOffset = 0
): { flag: string; value: string | null; consumedNext: boolean } | null {
  const raw = args[index]!
  const tok = tokens?.[tokenOffset + index]
  if (!raw.startsWith('--')) {
    return null
  }
  const eqIdx = raw.indexOf('=')
  if (eqIdx > 0) {
    if (tok && tok.wasQuoted && tok.firstQuoteOffset <= eqIdx) {
      return null
    }
    return { flag: raw.slice(0, eqIdx), value: raw.slice(eqIdx + 1), consumedNext: false }
  }
  if (tok?.wasQuoted) {
    return null
  }
  return { flag: raw, value: args[index + 1] ?? null, consumedNext: index + 1 < args.length }
}

/** Extracts every file-path flag value from arguments following a classified Pelago CLI command. */
export function extractPelagoCommandFilePaths(
  key: string,
  args: readonly string[],
  tokens?: readonly GovernedParsedToken[],
  tokenOffset = 0
): PelagoCommandFilePaths {
  const readPaths: string[] = []
  const readOnlySourcePaths: string[] = []
  const writePaths: string[] = []
  let hasDisallowedFileFlag = false
  const hasDownloadFlag = args.some((word) => word === '--download' || word.startsWith('--download='))
  const hasSaveAsFlag =
    key === 'bot doc edit' && args.some((word) => word === '--save-as' || word.startsWith('--save-as='))

  for (let i = 0; i < args.length; i += 1) {
    const parsed = splitFlagAndValue(args, i, tokens, tokenOffset)
    if (!parsed) {
      continue
    }
    const { flag, value, consumedNext } = parsed
    const isTextFileFlag = TEXT_FILE_FLAG_RE.test(flag)
    const isFileFlag = flag === '--file'
    const isFromFlag = flag === '--from' && FILE_FROM_COMMANDS.has(key)
    const isChangesFlag = flag === '--changes' && key === 'bot doc edit'
    const isSourcesFlag = flag === '--sources' && key === 'bot doc check'
    const isSaveToFlag = flag === '--save-to' || (flag === '--save-as' && key === 'bot doc edit')
    const isPictureFlag = flag === '--out' && key === 'bot browser screenshot'
    const isUploadFlag = flag === '--upload'
    const isDownloadToFlag = flag === '--to' && key === 'bot server copy' && hasDownloadFlag
    const isDispatchFilesFlag = flag === '--files' && key === 'bot dispatch'

    if (
      !isTextFileFlag &&
      !isFileFlag &&
      !isFromFlag &&
      !isChangesFlag &&
      !isSourcesFlag &&
      !isSaveToFlag &&
      !isPictureFlag &&
      !isUploadFlag &&
      !isDownloadToFlag &&
      !isDispatchFilesFlag
    ) {
      continue
    }
    if (consumedNext) {
      i += 1
    }
    if (isDispatchFilesFlag) {
      const entries = (value ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
      readOnlySourcePaths.push(...(entries.length > 0 ? entries : ['']))
      continue
    }
    if (isFileFlag && DISALLOWED_FILE_FLAG_COMMANDS.has(key)) {
      hasDisallowedFileFlag = true
      continue
    }
    const pathValue = value ?? ''
    // The record of an employee's own chats is no file.
    if (key === 'bot doc read' && isFileFlag && isChatRecordPath(pathValue)) { continue }
    if (isSourcesFlag) {
      const items = pathValue.split(',').map((item) => item.trim())
      readOnlySourcePaths.push(...(items.length > 0 ? items : ['']))
    } else if (
      (isFileFlag &&
        (key === 'bot doc write' ||
          key === 'bot doc undo' ||
          (key === 'bot doc edit' && !hasSaveAsFlag))) ||
      isSaveToFlag ||
      isPictureFlag ||
      isDownloadToFlag
    ) {
      writePaths.push(pathValue)
    } else if (isFileFlag && key === 'bot doc edit' && hasSaveAsFlag) {
      readOnlySourcePaths.push(pathValue)
    } else {
      readPaths.push(pathValue)
    }
  }
  return {
    readPaths,
    ...(readOnlySourcePaths.length > 0 ? { readOnlySourcePaths } : {}),
    writePaths,
    hasDisallowedFileFlag
  }
}

export type CheckedPelagoCommandPaths = {
  opens: string[]
  readPaths: string[]
  writePaths: string[]
}

/** Validates every file-path flag of a Pelago CLI command against the employee's allowed folders. */
export function checkPelagoCommandFilePaths(
  key: string,
  args: readonly string[],
  scope: DirectReadScope,
  tokens?: readonly GovernedParsedToken[],
  tokenOffset = 0
): CheckedPelagoCommandPaths | null {
  const extracted = extractPelagoCommandFilePaths(key, args, tokens, tokenOffset)
  if (extracted.hasDisallowedFileFlag) {
    return null
  }
  const { readPaths, readOnlySourcePaths = [], writePaths } = extracted
  if (readPaths.length > 0 || readOnlySourcePaths.length > 0 || writePaths.length > 0) {
    if (scope.actsForOwner !== true) {
      return null
    }
    const canRead = (path: string): boolean =>
      key === 'bot doc read'
        ? isPlainReadOnlyCommandPath(path, scope)
        : isPlainCommandFilePath(path, scope, 'read')
    if (
      !readPaths.every((path) => path.length > 0 && !/^[-~]/.test(path) && canRead(path)) ||
      !readOnlySourcePaths.every((path) => path.length > 0 && !/^[-~]/.test(path) && isPlainReadOnlyCommandPath(path, scope)) ||
      !writePaths.every(
        (path) =>
          path.length > 0 &&
          !/^[-~]/.test(path) &&
          isPlainCommandFilePath(path, scope, 'write') &&
          (key !== 'bot doc undo' || !isUndoProtectedPath(path, scope))
      )
    ) {
      return null
    }
  }
  return {
    opens: [...readPaths, ...readOnlySourcePaths, ...writePaths],
    readPaths: [...readPaths, ...readOnlySourcePaths],
    writePaths
  }
}

/** Matches any single Tier 1 (`view`), bare command-group help, or read-only probe Pelago CLI command. */
export function matchCatalogViewCommand(
  rawCommand: string,
  scope: DirectReadScope & { governancePolicy?: PelagoGovernancePolicy }
): { opens: string[] } | null {
  if (scope.actsForOwner !== true) {
    return null
  }
  const stripped = stripShortWaitPrefix(rawCommand.trim())
  const tokens = parseGovernedTokens(stripped)
  if (!tokens || tokens.length === 0) {
    return null
  }
  const bin = tokens[0]!
  if (bin.wasQuoted || !BARE_PELAGO_CLI_RE.test(bin.text)) {
    return null
  }
  const argWords = tokens.slice(1).map((tok) => tok.text)
  if (scope.governancePolicy === 'approval' && argWords[0] === 'pipeline') {
    return null
  }
  const resolved = resolvePelagoCliCommand(argWords)
  if (!resolved) {
    return null
  }
  if (resolved.kind === 'group-help' || resolved.kind === 'unknown-read-probe') {
    return { opens: [] }
  }
  if (resolved.tier !== 'view') {
    return null
  }
  const restOffset = 1 + resolved.matchedLength
  for (let i = restOffset; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (!tok.wasQuoted && (tok.text.startsWith('@') || tok.text === '--%')) {
      return null
    }
  }
  const checked = checkPelagoCommandFilePaths(
    resolved.key,
    argWords.slice(resolved.matchedLength),
    scope,
    tokens,
    restOffset
  )
  return checked ? { opens: checked.opens } : null
}

/** True when a Pelago CLI invocation inside a compound shell command is Tier 1/2 with safe paths. */
export function isCatalogFreePelagoInCompound(
  command: ShellCommand,
  scope: DirectReadScope
): boolean {
  if (scope.actsForOwner === false) {
    return false
  }
  const rawProgram = command.values.at(-1) ?? ''
  if (!BARE_PELAGO_CLI_RE.test(rawProgram)) {
    return false
  }
  if (command.args.some((arg) => UNSAFE_COMPOUND_ARG_RE.test(arg) || arg.startsWith('@') || arg === '--%')) {
    return false
  }
  const resolved = resolvePelagoCliCommand(command.args)
  if (!resolved) {
    return false
  }
  if (resolved.kind === 'group-help' || resolved.kind === 'unknown-read-probe') {
    return true
  }
  if (resolved.tier !== 'view' && resolved.tier !== 'routine') {
    return false
  }
  return (
    checkPelagoCommandFilePaths(
      resolved.key,
      command.args.slice(resolved.matchedLength),
      { ...scope, actsForOwner: true }
    ) !== null
  )
}
