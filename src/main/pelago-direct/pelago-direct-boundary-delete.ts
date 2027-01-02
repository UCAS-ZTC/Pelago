// Pure destructive-delete destination parser with workspace-boundary and employee-identity guards.
import type { ShellCommand } from './pelago-direct-command-words'
import {
  hasDynamicShellToken,
  isPathInsideWorkspace,
  normalizeBoundaryPathKey,
  type ParsedCommandTarget
} from './pelago-direct-boundary-git-delete'

const DELETE_PROGS = new Set([
  'rm', 'rmdir', 'del', 'remove-item', 'rimraf', 'shred', 'unlink', 'rd', 'ri', 'erase', 'clear-content'
])

/** `-ErrorAction SilentlyContinue`: only these words are its value; whatever else stands there is taken for a file. */
const ON_ERROR_RE = /^-(?:erroraction|ea|warningaction|wa)$/i
const ON_ERROR_VALUE_RE = /^(?:silentlycontinue|ignore|continue|stop)$/i

/** `'a.txt','b.txt'` reaches the reader as one word: a list when it has folders in it or each part is a file name. */
export const isNameList = (word: string): boolean =>
  word.includes(',') &&
  (word.endsWith(',') || /[\\/]/.test(word) || word.split(',').every((part) => /^[^\s,][^,]*\.\w{1,8}$/.test(part)))

/** Parses concrete delete targets from shell commands; wildcards, dynamic vars, or identity files stay standalone. */
export function parseDeleteCommandTarget(
  cmd: ShellCommand,
  launchDirectory?: string,
  cwd?: string
): ParsedCommandTarget | null {
  if (cmd.program === 'git') {
    const sub = cmd.args.find((arg) => !arg.startsWith('-'))?.toLowerCase()
    if (sub === 'worktree' && cmd.args.includes('remove')) {
      const target = cmd.args.find((a) => !a.startsWith('-') && a !== 'worktree' && a !== 'remove')
      if (target && !hasDynamicShellToken(target)) {
        const norm = normalizeBoundaryPathKey(target, launchDirectory, cwd)
        const parts = norm.split('/')
        return {
          actionKind: 'lasting_delete',
          displayTarget: target,
          scopeDest: `path:${norm}`,
          aliases: [target],
          requiredDestinations: [
            {
              primary: norm,
              aliases: [target],
              insideWorkspace: isPathInsideWorkspace(norm, launchDirectory),
              fileName: parts.at(-1),
              parentDirName: parts.length >= 2 ? parts.at(-2) : undefined
            }
          ]
        }
      }
      return { actionKind: 'lasting_delete', scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
    }
    if (sub === 'branch' && cmd.args.some((a) => a === '-D' || a === '-d' || a === '--delete')) {
      const target = cmd.args.find((a) => !a.startsWith('-') && a !== 'branch')
      return {
        actionKind: 'lasting_delete',
        ...(target ? { displayTarget: target } : {}),
        scopeDest: target && !hasDynamicShellToken(target) ? `branch:${target}` : null,
        aliases: target ? [target] : [],
        ownerSaidSoAllowed: Boolean(target && !hasDynamicShellToken(target))
      }
    }
    if (
      sub === 'clean' ||
      (sub === 'reset' && cmd.args.includes('--hard')) ||
      (sub === 'checkout' && cmd.args.includes('--')) ||
      (sub === 'switch' && cmd.args.includes('--discard-changes'))
    ) {
      return { actionKind: 'lasting_delete', displayTarget: `git ${sub}`, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
    }
    return null
  }
  if (!DELETE_PROGS.has(cmd.program)) {
    return null
  }
  const pushPathValue = (rawVal: string): void => {
    const cleaned = rawVal.trim().replace(/,+$/, '')
    if (!cleaned) {
      return
    }
    // Split comma-joined paths (`'a','b'` -> `a,b`) when no spaces separate them.
    if (isNameList(cleaned)) {
      for (const piece of cleaned.split(',')) {
        const part = piece.trim()
        if (part) {
          paths.push(part)
        }
      }
      return
    }
    paths.push(cleaned)
  }
  const paths: string[] = []
  for (let i = 0; i < cmd.args.length; i += 1) {
    const arg = cmd.args[i]!
    if (ON_ERROR_RE.test(arg) && ON_ERROR_VALUE_RE.test(cmd.args[i + 1] ?? '')) {
      i += 1
      continue
    }
    if (/^-(?:path|literalpath)$/i.test(arg) && cmd.args[i + 1]) {
      let j = i + 1
      while (j < cmd.args.length) {
        const nextArg = cmd.args[j]!
        if (
          nextArg.startsWith('-') ||
          (/^(?:del|rd|rmdir|erase)$/i.test(cmd.program) && nextArg.startsWith('/'))
        ) {
          break
        }
        pushPathValue(nextArg)
        const hadTrailingComma = nextArg.trimEnd().endsWith(',')
        j += 1
        if (!hadTrailingComma) {
          break
        }
      }
      i = j - 1
      continue
    }
    if (arg === '--') {
      cmd.args.slice(i + 1).forEach(pushPathValue)
      break
    }
    if (arg.startsWith('-') || (/^(?:del|rd|rmdir|erase)$/i.test(cmd.program) && arg.startsWith('/'))) {
      continue
    }
    pushPathValue(arg)
  }
  if (paths.length === 0 || paths.some(hasDynamicShellToken)) {
    return { actionKind: 'lasting_delete', scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const entries = paths.map((raw) => {
    const norm = normalizeBoundaryPathKey(raw, launchDirectory, cwd)
    const parts = norm.split('/')
    return {
      raw,
      norm,
      insideWorkspace: isPathInsideWorkspace(norm, launchDirectory),
      fileName: parts.at(-1) ?? raw,
      parentDirName: parts.length >= 2 ? parts.at(-2) : undefined
    }
  })
  const normSorted = [...new Set(entries.map((e) => e.norm))].sort()
  const touchesIdentityOrMemory = normSorted.some((p) =>
    /(?:^|\/)(?:bot\.json|(?:soul|agents|claude|memory|user)\.md|memory)$/i.test(p)
  )
  return {
    actionKind: 'lasting_delete',
    displayTarget: paths.join(', '),
    scopeDest: touchesIdentityOrMemory ? null : `path:${normSorted.join('|')}`,
    aliases: entries.flatMap((e) => (e.insideWorkspace ? [e.raw, e.fileName] : [e.raw, e.norm])),
    requiredDestinations: entries.map((e) => ({
      primary: e.norm,
      aliases: [e.raw],
      insideWorkspace: e.insideWorkspace,
      fileName: e.fileName,
      parentDirName: e.parentDirName
    })),
    ownerSaidSoAllowed: !touchesIdentityOrMemory
  }
}
