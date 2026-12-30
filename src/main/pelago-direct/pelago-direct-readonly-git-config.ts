// Fail-closed local `.git/config` and `.gitmodules` parser detecting execution-capable Git directives,
// plus strict read-only `git branch` listing flag validation.
import { isUnsafeGitArg } from './pelago-direct-readonly-git-rules'
import { gitUrlHasCredentials } from './pelago-direct-readonly-git-subcommands'

const BRANCH_OWNER_BOOL_FLAGS = new Set([
  '--show-current', '--list', '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose'
])
const BRANCH_EXTERNAL_BOOL_FLAGS = new Set(['--show-current', '--list', '-a', '--all'])
const BRANCH_FILTER_OPT_FLAGS = new Set(['--merged', '--no-merged', '--contains', '--no-contains'])
const SAFE_BRANCH_REF_RE = /^[A-Za-z0-9._/][A-Za-z0-9._/~^-]*$/

function isSafeBranchRef(val: string): boolean {
  return (
    val.length > 0 &&
    !val.startsWith('/') &&
    !val.includes('..') &&
    SAFE_BRANCH_REF_RE.test(val) &&
    !isUnsafeGitArg(val)
  )
}

/** Strict allowlist for read-only `git branch` listing queries (never creates, deletes, renames, or configures branches). */
export function isReadOnlyGitBranchArgs(rest: readonly string[], actsForOwner: boolean): boolean {
  if (!actsForOwner) {
    return rest.every((arg) => BRANCH_EXTERNAL_BOOL_FLAGS.has(arg))
  }
  const hasExplicitList = rest.includes('--list')
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    if (isUnsafeGitArg(arg)) { return false }
    if (BRANCH_OWNER_BOOL_FLAGS.has(arg)) { continue }
    if (BRANCH_FILTER_OPT_FLAGS.has(arg)) {
      const next = rest[i + 1]
      if (next && !next.startsWith('-')) {
        if (!isSafeBranchRef(next)) { return false }
        i += 1
      }
      continue
    }
    if (arg === '--points-at') {
      const next = rest[i + 1]
      if (!next || next.startsWith('-') || !isSafeBranchRef(next)) { return false }
      i += 1
      continue
    }
    const eqIdx = arg.indexOf('=')
    if (eqIdx > 0) {
      const flag = arg.slice(0, eqIdx)
      const val = arg.slice(eqIdx + 1)
      if ((BRANCH_FILTER_OPT_FLAGS.has(flag) || flag === '--points-at') && isSafeBranchRef(val)) {
        continue
      }
      return false
    }
    if (hasExplicitList && !arg.startsWith('-') && isSafeBranchRef(arg)) { continue }
    return false
  }
  return true
}

const SAFE_FALSE_VALUES = new Set(['', 'false', 'no', 'off', '0'])
/** What a look (status, log, diff, branch lists, ...) can really set off. An editor, a merge tool or a mail command is
 *  never started by one, and Husky, Git LFS, submodules and saved logins stand in the settings of ordinary projects. */
const DANGEROUS_CORE_KEYS = new Set(['pager', 'alternaterefscommand', 'attributesfile'])
/** Only a clone without all its files goes to the network when somebody looks, and then starts these. */
const NETWORK_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  core: new Set(['sshcommand', 'askpass', 'gitproxy']),
  credential: new Set(['helper', 'askpass']),
  remote: new Set(['uploadpack', 'receivepack', 'proxy']),
  http: new Set(['extraheader', 'cookiefile', 'sslkey', 'sslcert', 'proxy', 'proxyauthmethod']),
  protocol: new Set(['allow'])
}
const GIT_LFS: Readonly<Record<string, string>> = {
  clean: 'git-lfs clean -- %f',
  smudge: 'git-lfs smudge -- %f',
  process: 'git-lfs filter-process'
}
const DANGEROUS_DIFF_KEYS = new Set(['external', 'command', 'textconv', 'cachetextconv'])
const DANGEROUS_FILTER_KEYS = new Set(['clean', 'smudge', 'process'])

export type GitConfigSafetyResult = {
  safe: boolean
  hasInclude: boolean
  hasRemoteCredentials: boolean
  filterNames: string[]
  submodulePaths: string[]
  /** `core.hooksPath`; a look starts one hook only, `post-index-change`, so the folder is looked into. */
  hooksPath?: string
  /** `core.worktree`: every submodule has one. */
  worktree?: string
}

/** Strips comments outside quotes and joins `\` line continuations, matching Git's INI config syntax. */
function logicalConfigLines(raw: string): string[] | null {
  if (raw.includes('\0')) {
    return null
  }
  const physical = raw.split(/\r?\n/)
  const out: string[] = []
  let acc = ''
  let inQuotes = false
  for (const line of physical) {
    let cleaned = ''
    let continues = false
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!
      if (ch === '\\') {
        if (i + 1 === line.length) {
          continues = true
          break
        }
        cleaned += ch + line[i + 1]!
        i += 1
        continue
      }
      if (ch === '"') {
        inQuotes = !inQuotes
        cleaned += ch
        continue
      }
      if (!inQuotes && (ch === '#' || ch === ';')) {
        break
      }
      cleaned += ch
    }
    acc += cleaned
    if (continues) {
      continue
    }
    if (inQuotes) {
      return null
    }
    const trimmed = acc.trim()
    if (trimmed) {
      out.push(trimmed)
    }
    acc = ''
  }
  if (inQuotes) {
    return null
  }
  if (acc.trim()) {
    out.push(acc.trim())
  }
  return out
}

function unquoteConfigValue(raw: string): string {
  const trimmed = raw.trim()
  let out = ''
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!
    if (ch === '\\' && i + 1 < trimmed.length) {
      out += trimmed[i + 1]!
      i += 1
    } else if (ch !== '"') {
      out += ch
    }
  }
  return out.trim()
}

/** Fail-closed parser for local `.git/config` and `.gitmodules` detecting execution-capable directives. */
export function inspectGitConfigText(raw: string): GitConfigSafetyResult {
  const lines = logicalConfigLines(raw)
  if (!lines) {
    return { safe: false, hasInclude: false, hasRemoteCredentials: true, filterNames: [], submodulePaths: [] }
  }
  let safe = true
  let hasInclude = false
  let hasRemoteCredentials = false
  let hooksPath: string | undefined
  let worktree: string | undefined
  let fetchesOnDemand = false
  let hasNetworkCommand = false
  const filterNames = new Set<string>()
  const submodulePaths: string[] = []
  let section = ''
  let subsection = ''

  for (const line of lines) {
    if (line.startsWith('[')) {
      const m = /^\[([a-z0-9-]+)(?:(?:\s+"((?:[^"\\]|\\.)*)"|\.([a-z0-9._-]+)))?\]$/i.exec(line)
      if (!m) {
        return { safe: false, hasInclude, hasRemoteCredentials: true, filterNames: [...filterNames], submodulePaths }
      }
      section = m[1]!.toLowerCase()
      subsection = m[2] !== undefined ? m[2].replace(/\\(.)/g, '$1') : (m[3] ?? '')
      if (section === 'include' || section === 'includeif') {
        safe = false
        hasInclude = true
      } else if (section === 'pager') {
        safe = false
      } else if (section === 'url' && subsection && gitUrlHasCredentials(subsection)) {
        hasRemoteCredentials = true
      }
      continue
    }
    if (!section) {
      return { safe: false, hasInclude, hasRemoteCredentials: true, filterNames: [...filterNames], submodulePaths }
    }
    const eqIdx = line.indexOf('=')
    const key = (eqIdx === -1 ? line : line.slice(0, eqIdx)).trim().toLowerCase()
    if (!/^[a-z][a-z0-9-]*$/.test(key)) {
      return { safe: false, hasInclude, hasRemoteCredentials: true, filterNames: [...filterNames], submodulePaths }
    }
    const value = eqIdx === -1 ? 'true' : unquoteConfigValue(line.slice(eqIdx + 1))
    const lowVal = value.toLowerCase()
    if (NETWORK_KEYS[section]?.has(key)) {
      hasNetworkCommand = true
    }
    if (section === 'core') {
      if (key === 'fsmonitor' ? !SAFE_FALSE_VALUES.has(lowVal) : DANGEROUS_CORE_KEYS.has(key)) {
        safe = false
      } else if (key === 'hookspath') {
        hooksPath = value
      } else if (key === 'worktree') {
        worktree = value
      }
    } else if (section === 'diff' && DANGEROUS_DIFF_KEYS.has(key)) {
      safe = false
    } else if (section === 'filter' && DANGEROUS_FILTER_KEYS.has(key)) {
      if (subsection !== 'lfs' || value !== GIT_LFS[key]) {
        safe = false
        // Pelago Direct switches these off when it looks; Git LFS stays on, else every large file would look changed.
        filterNames.add(subsection)
      }
    } else if (section === 'gpg' && (key === 'program' || key === 'defaultkeycommand')) {
      safe = false
    } else if (
      section === 'remote' &&
      (key === 'url' || key === 'pushurl') &&
      gitUrlHasCredentials(value)
    ) {
      hasRemoteCredentials = true
    } else if (
      (section === 'remote' && (key === 'promisor' || key === 'partialclonefilter')) ||
      (section === 'extensions' && key === 'partialclone')
    ) {
      fetchesOnDemand = true
    } else if (section === 'submodule' && key === 'path' && value) {
      submodulePaths.push(value)
    }
  }
  return {
    safe: safe && !(fetchesOnDemand && hasNetworkCommand),
    hasInclude,
    hasRemoteCredentials,
    filterNames: [...filterNames],
    submodulePaths,
    ...(hooksPath === undefined ? {} : { hooksPath }),
    ...(worktree === undefined ? {} : { worktree })
  }
}
