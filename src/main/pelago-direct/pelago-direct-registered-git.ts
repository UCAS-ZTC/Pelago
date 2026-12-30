// Pure parser for read-only Git chains (`cd <registered> && git ...`, `;`, `&&`) in owner-registered projects.
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  isPathWithinFolderCaseAware,
  registeredProjectFolders,
  type RegisteredProjectScope
} from '../bots/pelago-registered-project-filter'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { withReadableDrivePaths } from './pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import {
  hasNoSymlinkBetweenSync,
  lstatSafe,
  resolveReadOnlyGitTargetDir
} from './pelago-direct-readonly-git-target'
import {
  parseStrictReadOnlyGitCommand,
  type ParsedReadOnlyGitCommand
} from './pelago-direct-readonly-shell'

export type StrictGitChainSep = null | ';' | '&&'

export type ParsedRegisteredGitStep = {
  part: string
  sepBefore: StrictGitChainSep
  parsed: ParsedReadOnlyGitCommand
  effectiveTarget: string
}

export type ParsedRegisteredGitChain = {
  steps: ParsedRegisteredGitStep[]
  opens: string[]
}

const CD_PROGS = new Set(['cd', 'chdir', 'set-location', 'sl', 'pushd', 'push-location'])
const FORBIDDEN_CHAIN_CHARS_RE =
  /(?:(?![\t])\p{Cc}|[\u00A0\u200B-\u200F\u2013-\u201F\u2028\u2029\u202A-\u202E\u2032\u2033\u2060-\u206F\uFEFF`])/u

/** Parses a single strict directory-change step (`cd`, `cd /d`, `Set-Location -LiteralPath`, `pushd`). */
export function parseSafeCdStep(part: string): { dir: string } | null {
  const trimmed = part.trim()
  if (!trimmed) { return null }
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(trimmed))
  if (!tokens || tokens.length < 2 || tokens[0]!.wasQuoted) { return null }
  const prog = tokens[0]!.text.toLowerCase().replace(/\.exe$/, '')
  if (!CD_PROGS.has(prog)) { return null }
  const rest = tokens.slice(1)
  let rawDir: string | null = null
  if (rest.length === 1) {
    rawDir = rest[0]!.text
  } else if (
    rest.length === 2 &&
    !rest[0]!.wasQuoted &&
    (((prog === 'cd' || prog === 'chdir') && /^\/d$/i.test(rest[0]!.text)) ||
      /^-(?:literal)?path$/i.test(rest[0]!.text))
  ) {
    rawDir = rest[1]!.text
  }
  if (!rawDir || rawDir.startsWith('-') || /^~|^[\\/]{2}|[*?[\]]/.test(rawDir)) {
    return null
  }
  return { dir: rawDir }
}

/** Splits a command strictly at unquoted `;` and `&&` (no pipes, redirects except trailing `2>&1`, `||`, or newlines). */
export function splitStrictGitChain(
  command: string
): { part: string; sepBefore: StrictGitChainSep }[] | null {
  if (!command || command.length > 8_192 || FORBIDDEN_CHAIN_CHARS_RE.test(command)) {
    return null
  }
  if (command.includes('$(') || command.includes('${')) { return null }
  const out: { part: string; sepBefore: StrictGitChainSep }[] = []
  let start = 0
  let sepBefore: StrictGitChainSep = null
  let quote: "'" | '"' | null = null
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    const next = command[i + 1] ?? ''
    if (quote !== null) {
      if (ch === quote) { quote = null; continue }
      if (ch === '\\' && (next === quote || next === '\\')) { return null }
      if (quote === "'" && ch === '"') { return null }
      continue
    }
    if (ch === "'" || ch === '"') { quote = ch; continue }
    if (ch === '|') { return null }
    if (ch === ';') {
      if (next === ';') { return null }
      out.push({ part: command.slice(start, i).trim(), sepBefore })
      sepBefore = ';'
      start = i + 1
      continue
    }
    if (ch === '&') {
      if (i >= 2 && command[i - 1] === '>' && command[i - 2] === '2' && next === '1') { continue }
      if (next === '&' && command[i + 2] !== '&') {
        out.push({ part: command.slice(start, i).trim(), sepBefore })
        sepBefore = '&&'
        i += 1
        start = i + 1
        continue
      }
      return null
    }
  }
  if (quote !== null) { return null }
  out.push({ part: command.slice(start).trim(), sepBefore })
  return out.length > 0 && out.every((item) => item.part.length > 0) ? out : null
}

/** Verifies synchronously that `targetDir` stays symlink-free inside `matchedRoot` when present on disk. */
export function isDirSafeOnDisk(targetDir: string, matchedRoot: string): boolean {
  const rootInfo = lstatSafe(matchedRoot)
  if (rootInfo.status === 'missing') { return true }
  if (rootInfo.status !== 'exists' || rootInfo.stat.isSymbolicLink() || !rootInfo.stat.isDirectory()) {
    return false
  }
  if (!hasNoSymlinkBetweenSync(matchedRoot, targetDir)) { return false }
  const targetInfo = lstatSafe(targetDir)
  if (targetInfo.status === 'missing') { return true }
  if (targetInfo.status !== 'exists' || targetInfo.stat.isSymbolicLink() || !targetInfo.stat.isDirectory()) {
    return false
  }
  try {
    const realRoot = resolve(realpathSync(windowsFsPath(matchedRoot)))
    const realTarget = resolve(realpathSync(windowsFsPath(targetDir)))
    return isDescendantOrEqual(realTarget, realRoot)
  } catch {
    return false
  }
}

/**
 * Parses a read-only Git command or `;`/`&&` chain (with optional `cd <registeredDir>`) touching at least
 * one owner-registered local project folder. Enforces all strict read-only Git and repo-config guards.
 */
export function parseRegisteredProjectReadOnlyGitChain(
  command: string,
  scope: RegisteredProjectScope & { cwd?: string },
  options?: { skipRepoConfigCheck?: boolean }
): ParsedRegisteredGitChain | null {
  const regDirs = registeredProjectFolders(scope)
  if (regDirs.length === 0 || !scope.launchDirectory) { return null }
  const segments = splitStrictGitChain(command.trim())
  if (!segments) { return null }
  const isReg = (dir: string): boolean =>
    regDirs.some((reg) => isPathWithinFolderCaseAware(dir, reg, scope.platform))
  let curDir = scope.launchDirectory
  let touchedRegistered = false
  if (scope.cwd) {
    const init = resolveReadOnlyGitTargetDir(undefined, scope, scope.cwd)
    if (!init || !isDirSafeOnDisk(init.targetDir, init.matchedRoot)) { return null }
    curDir = init.targetDir
    touchedRegistered ||= isReg(init.matchedRoot)
  }
  const steps: ParsedRegisteredGitStep[] = []
  const opens: string[] = []
  let pendingSep: StrictGitChainSep = null
  for (const seg of segments) {
    const cd = parseSafeCdStep(seg.part)
    if (cd) {
      const resolved = resolveReadOnlyGitTargetDir(cd.dir, scope, curDir)
      if (!resolved || !isDirSafeOnDisk(resolved.targetDir, resolved.matchedRoot)) { return null }
      curDir = resolved.targetDir
      touchedRegistered ||= isReg(resolved.matchedRoot)
      opens.push(resolved.targetDir)
      if (steps.length > 0 && pendingSep === null) { pendingSep = seg.sepBefore }
      continue
    }
    const parsed = parseStrictReadOnlyGitCommand(seg.part, {
      ...scope,
      cwd: curDir,
      skipRepoConfigCheck: options?.skipRepoConfigCheck
    })
    if (!parsed) { return null }
    const effectiveTarget = parsed.targetDir ?? curDir
    touchedRegistered ||= isReg(parsed.matchedRoot ?? effectiveTarget)
    opens.push(effectiveTarget)
    steps.push({
      part: seg.part,
      sepBefore: steps.length === 0 ? null : (pendingSep ?? seg.sepBefore),
      parsed,
      effectiveTarget
    })
    pendingSep = null
  }
  if (steps.length === 0 || !touchedRegistered) { return null }
  return { steps, opens: [...new Set(opens)] }
}

/** True when `command` is a pure read-only Git command/chain targeting an owner-registered local project. */
export function isRegisteredProjectReadOnlyGitCommand(
  command: string,
  scope: RegisteredProjectScope & { cwd?: string }
): boolean {
  return parseRegisteredProjectReadOnlyGitChain(command, scope) !== null
}
