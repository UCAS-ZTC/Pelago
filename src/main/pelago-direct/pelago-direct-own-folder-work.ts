// Plain commands that only touch the employee's own folder or its own copy of a project, and are ordinary work there:
// `git stash`, `git restore a.md`, `gh repo clone a/b`, `sqlite3 my.db "drop table x"`. They run without a question.
import { existsSync, lstatSync } from 'node:fs'
import { dirname, posix, resolve } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { programNeedsAnswer } from './pelago-direct-command-programs'
import { isRealPathInsideWritableFoldersSync } from './pelago-direct-git-push-dir'
import { filesFoundToDelete } from './pelago-direct-own-find-delete'
import { isPlainOwnHomeFile } from './pelago-direct-own-delete-parse'
import type { PlainCommand } from './pelago-direct-plain-command'
import { type DirectReadScope, isEmployeeHome } from './pelago-direct-plain-read'
import { classifyProgramForOrdinaryWork, isOwnOrdinarySqliteDbArg } from './pelago-direct-program-classes'
import { checkShellCommandsBoundary } from './pelago-direct-script-boundary'

type Place = { dir: string; scope: DirectReadScope; hasReadOutside: boolean }

/** Settings of one repository that neither start a program nor send its work elsewhere. */
const PLAIN_SETTING_RE =
  /^(?:user\.(?:name|email)|core\.(?:autocrlf|eol|quotepath|filemode|longpaths|ignorecase)|init\.defaultbranch|pull\.(?:rebase|ff)|color\.\w+|diff\.algorithm|merge\.conflictstyle)$/i
const ADDRESS_RE = /^(?:https:\/\/|ssh:\/\/git@|git@)[\w.:/@~-]+$/
const REPO_RE = /^(?:https:\/\/(?:github|gitlab)\.com\/)?[\w.-]+\/[\w./-]+$/
const PLAIN_NAME_RE = /^[\w.-]+$/

/** Whose repository a folder belongs to. A linked copy shares its tags, remotes and stashes with the project it is
 *  from, and a folder inside somebody else's repository is no copy at all. */
function repositoryOf(dir: string, home: string): 'own' | 'linked' | 'others' {
  for (let folder = resolve(dir); ; folder = dirname(folder)) {
    const mark = windowsFsPath(resolve(folder, '.git'))
    if (existsSync(mark)) {
      const isInHome = isRealPathInsideWritableFoldersSync(folder, { launchDirectory: home }).ok
      return !isInHome ? 'others' : lstatSync(mark).isDirectory() ? 'own' : 'linked'
    }
    if (dirname(folder) === folder) {
      // No repository at all: git says so itself.
      return 'own'
    }
  }
}

function splitGit(args: readonly string[], dir: string): { dir: string; sub: string; rest: string[] } | null {
  const isMoved = args[0] === '-C' && args[1] !== undefined
  const [sub = '', ...rest] = isMoved ? args.slice(2) : args
  return sub === '' || sub.startsWith('-')
    ? null
    : { dir: isMoved ? resolve(dir, args[1]!) : dir, sub: sub.toLowerCase(), rest }
}

function isOwnGitWork(args: readonly string[], { dir, scope, hasReadOutside }: Place): boolean {
  const git = splitGit(args, dir)
  const home = scope.launchDirectory!
  if (!git || !isRealPathInsideWritableFoldersSync(git.dir, { launchDirectory: home }).ok) {
    return false
  }
  const repository = repositoryOf(git.dir, home)
  const [first = '', second = '', third = ''] = git.rest
  switch (git.sub) {
    case 'restore':
    case 'checkout':
      return repository !== 'others' && !git.rest.some((arg) => /^(?:-f|--force|--orphan)$/.test(arg))
    case 'stash':
      return repository !== 'others' && !/^(?:drop|clear|store|create)$/.test(first)
    case 'tag':
      return repository === 'own'
    case 'submodule':
      return (
        repository === 'own' &&
        !hasReadOutside &&
        first === 'update' &&
        git.rest.slice(1).every((arg) => /^--(?:init|recursive|depth=\d+)$/.test(arg) || /^[\w./-]+$/.test(arg))
      )
    case 'remote':
      // A push goes where a remote leads, so its address must not come from a page read a moment ago.
      return (
        repository === 'own' && !hasReadOutside && first === 'add' && git.rest.length === 3 &&
        PLAIN_NAME_RE.test(second) && ADDRESS_RE.test(third)
      )
    case 'config': {
      const named = git.rest.filter((arg) => arg !== '--local')
      return repository === 'own' && named.length === 2 && PLAIN_SETTING_RE.test(named[0]!)
    }
    default:
      return false
  }
}

/** `gh repo clone a/b [folder] [-- --depth 1]` */
function isPlainClone(args: readonly string[], dir: string, scope: DirectReadScope): boolean {
  const end = args.indexOf('--')
  const [topic, verb, repo = '', folder = '.', ...more] = end === -1 ? args : args.slice(0, end)
  const forGit = end === -1 ? '' : args.slice(end + 1).join(' ')
  const parent = dirname(resolve(dir, folder === '.' ? 'x' : folder))
  return (
    topic === 'repo' && verb === 'clone' && more.length === 0 && REPO_RE.test(repo) && !folder.startsWith('-') &&
    /^(?:--depth[ =]\d+|--single-branch|\s)*$/.test(forGit) &&
    isRealPathInsideWritableFoldersSync(parent, { launchDirectory: scope.launchDirectory }).ok
  )
}

const ownFiles = (args: readonly string[], dir: string, scope: DirectReadScope): string[] =>
  args.filter((arg) => !arg.startsWith('-')).map((arg) => posix.join(dir.replaceAll('\\', '/'), arg))
    .filter((path) => isPlainOwnHomeFile(path, scope))

/** Own files whose content a command replaces or throws away; it is saved before the command runs. */
export function ownFilesReplacedBy(
  { program, args }: Pick<PlainCommand, 'program' | 'args'>,
  dir: string,
  scope: DirectReadScope
): string[] {
  const git = program === 'git' ? splitGit(args, dir) : null
  if (git && /^(?:restore|checkout)$/.test(git.sub)) {
    return ownFiles(git.rest, git.dir, scope)
  }
  if (program === 'find') {
    return filesFoundToDelete(args, dir, scope) ?? []
  }
  return program === 'sqlite3' || program === 'truncate' || /^(?:clear-content|clc)$/.test(program)
    ? ownFiles(args, dir, scope)
    : []
}

/** A word such as `terraform` or `curl` that is only the name of a file or folder: `ls terraform`, `mkdir curl`. */
function onlyNamesIt({ cmd }: PlainCommand, dir: string, scope: DirectReadScope): boolean {
  return (
    cmd.program !== 'find' &&
    cmd.program !== 'sqlite3' &&
    classifyProgramForOrdinaryWork(cmd, scope, dir) === 'pure' &&
    !programNeedsAnswer(cmd, scope, dir) &&
    !reachesProtectedPlace([cmd], scope, dir) &&
    checkShellCommandsBoundary([cmd], scope, dir) === null
  )
}

export function isOwnFolderWork(
  plain: PlainCommand,
  cwd: string | undefined,
  scope: DirectReadScope,
  hasReadOutside: boolean
): boolean {
  const home = scope.launchDirectory
  if (scope.actsForOwner !== true || !home || !isEmployeeHome(home)) {
    return false
  }
  const dir = resolve(home, cwd ?? '.')
  if (!isRealPathInsideWritableFoldersSync(dir, { launchDirectory: home }).ok) {
    return false
  }
  const { program, args } = plain
  if (program === 'git' && isOwnGitWork(args, { dir, scope, hasReadOutside })) {
    return true
  }
  if (program === 'gh' || program === 'glab') {
    return isPlainClone(args, dir, scope)
  }
  if (program === 'sqlite3') {
    const file = args.find((arg) => !arg.startsWith('-')) ?? ''
    return isOwnOrdinarySqliteDbArg(program, file, dir, scope) && !programNeedsAnswer(plain.cmd, scope, dir)
  }
  if (program === 'truncate' || program === 'clear-content' || program === 'clc') {
    const named = args.filter((arg, index) => !arg.startsWith('-') && args[index - 1] !== '-s')
    return named.length > 0 && ownFiles(named, dir, scope).length === named.length
  }
  return onlyNamesIt(plain, dir, scope)
}
