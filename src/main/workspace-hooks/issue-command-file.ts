// `issue-command` in the project's Pelago folder is local; orca.yaml supplies the tracked project default.
import { readFileSync, existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { REMOTE_HOST_DATA_DIR_NAME } from '../../shared/app-lifecycle/pelago-data-places'
import { projectDataDirNames } from '../data-places/inner-data-dirs'
import { pelagoHomeDirName } from '../data-places/data-places-in-force'
import { loadHooks } from './hooks'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import {
  gitOptionsForWorktree,
  type GitRuntimeOptions
} from '../git/command-runner/git-runtime-options'
import { checkIgnoredPaths } from '../git/source-control/ignores/check-ignored-paths'
import {
  guardWslUncPathAccess,
  WslDistroStoppedError,
  WslDistroUnverifiableError
} from '../wsl/filesystem/wsl-unc-access-gate'

type IssueCommandGitOptions = GitRuntimeOptions | (() => GitRuntimeOptions)

const ISSUE_COMMAND_FILENAME = 'issue-command'

/** Where the command of a repo lies that is not read here; the name of the folder is that of its host. */
export const REMOTE_ISSUE_COMMAND_PATH = `${REMOTE_HOST_DATA_DIR_NAME}/${ISSUE_COMMAND_FILENAME}`

/** Under the name in force; `readIssueCommand` also finds one from before a move. */
export function getIssueCommandFilePath(repoPath: string): string {
  return join(repoPath, pelagoHomeDirName(), ISSUE_COMMAND_FILENAME)
}

/** The folder of the command that was read, so that its trust is judged on the same file. */
const folderNameOf = (filePath: string): string => basename(dirname(filePath))

export function getSharedIssueCommand(repoPath: string): string | null {
  return loadHooks(repoPath)?.issueCommand?.trim() || null
}

export type ResolvedIssueCommand = {
  localContent: string | null
  sharedContent: string | null
  effectiveContent: string | null
  localFilePath: string
  source: 'local' | 'shared' | 'none'
  /** Set only once Git confirms the local file is not committed; a committed file came from the repo. */
  localUntracked?: true
}

async function isContainedWithinRepo(repoPath: string, targetPath: string): Promise<boolean> {
  try {
    const [canonicalRepo, canonicalTarget] = await Promise.all([
      realpath(repoPath),
      realpath(targetPath)
    ])
    const rel = relative(canonicalRepo, canonicalTarget)
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
  } catch {
    return false
  }
}

async function hasIssueCommandSymlink(filePath: string): Promise<boolean> {
  try {
    const [dirStat, fileStat] = await Promise.all([lstat(dirname(filePath)), lstat(filePath)])
    return dirStat.isSymbolicLink() || fileStat.isSymbolicLink()
  } catch {
    return true
  }
}

/** A submodule or nested repo at this folder commits the file in an index the outer ls-files never lists. */
async function isOrcaDirNestedRepo(filePath: string): Promise<boolean> {
  try {
    await lstat(join(dirname(filePath), '.git'))
    return true
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ENOENT')
  }
}

export function readIssueCommand(repoPath: string): ResolvedIssueCommand {
  const found = projectDataDirNames()
    .map((name) => join(repoPath, name, ISSUE_COMMAND_FILENAME))
    .find((path) => existsSync(path))
  const filePath = found ?? getIssueCommandFilePath(repoPath)
  let localContent: string | null = null

  if (found) {
    try {
      const content = readFileSync(filePath, 'utf-8').trim()
      localContent = content || null
    } catch {
      localContent = null
    }
  }

  const sharedContent = getSharedIssueCommand(repoPath)
  const effectiveContent = localContent ?? sharedContent

  return {
    localContent,
    sharedContent,
    effectiveContent,
    localFilePath: filePath,
    source: localContent ? 'local' : sharedContent ? 'shared' : 'none'
  }
}

/**
 * `readIssueCommand` that never starts a stopped WSL distro for a background read (E9): its
 * `\\wsl.localhost` touch is refused with the unreachable result. `wakeWslDistro` is a launch, a
 * user act that may start it.
 */
export async function readIssueCommandUnlessWslStopped(
  repoPath: string,
  options: { wakeWslDistro?: boolean; gitOptions?: IssueCommandGitOptions } = {}
): Promise<ResolvedIssueCommand & { status?: 'error'; refusedWslDistro?: string }> {
  try {
    return await guardWslUncPathAccess(
      repoPath,
      async () => {
        const result = readIssueCommand(repoPath)
        // Only launches gate on trust, so Settings renders skip the Git spawn.
        if (
          result.source === 'local' &&
          options.wakeWslDistro &&
          (await isIssueCommandUntracked(repoPath, result.localFilePath, options.gitOptions))
        ) {
          return { ...result, localUntracked: true as const }
        }
        return result
      },
      { wake: options.wakeWslDistro === true }
    )
  } catch (error) {
    if (error instanceof WslDistroStoppedError || error instanceof WslDistroUnverifiableError) {
      return {
        status: 'error',
        localContent: null,
        sharedContent: null,
        effectiveContent: null,
        localFilePath: getIssueCommandFilePath(repoPath),
        source: 'none',
        // Names the distro so the editor can stay read-only and re-read once it runs.
        refusedWslDistro: error.distro
      }
    }
    throw error
  }
}

/**
 * `writeIssueCommand` that refuses a stopped WSL distro's repo unless the user is saving their own
 * edit (`wakeWslDistro`): a write the user never made must not start it or replace a hidden file.
 */
export async function writeIssueCommandUnlessWslStopped(
  repoPath: string,
  content: string,
  gitOptions: IssueCommandGitOptions,
  options: { wakeWslDistro?: boolean } = {}
): Promise<void> {
  await guardWslUncPathAccess(repoPath, () => writeIssueCommand(repoPath, content, gitOptions), {
    wake: options.wakeWslDistro === true,
    // A host-path repo whose Git runs in WSL starts the distro through the ignore check a save
    // runs; clearing runs no Git, so it leaves the options unresolved.
    wslDistro: content.trim() ? gitWslDistro(gitOptions) : undefined
  })
}

function gitWslDistro(gitOptions: IssueCommandGitOptions): string | undefined {
  try {
    return (typeof gitOptions === 'function' ? gitOptions() : gitOptions).wslDistro
  } catch {
    // A runtime awaiting repair resolves no Git distro; the path still gates UNC repos.
    return undefined
  }
}

/** Empty content removes the local override so the shared orca.yaml command applies. */
export async function writeIssueCommand(
  repoPath: string,
  content: string,
  options: IssueCommandGitOptions = {}
): Promise<void> {
  const dirName = pelagoHomeDirName()
  const filePath = join(repoPath, dirName, ISSUE_COMMAND_FILENAME)
  const trimmed = content.trim()

  try {
    if (!trimmed) {
      // One under the old name would count again as soon as the newer is gone.
      for (const name of projectDataDirNames()) {
        rmSync(join(repoPath, name, ISSUE_COMMAND_FILENAME), { force: true })
      }
      return
    }

    const orcaDir = join(repoPath, dirName)
    if (!existsSync(orcaDir)) {
      mkdirSync(orcaDir, { recursive: true })
    }
    if (!(await isIssueCommandIgnoredByGit(repoPath, dirName, options))) {
      ensureOrcaDirIgnored(repoPath, dirName)
    }
    writeFileSync(filePath, `${trimmed}\n`, 'utf-8')
  } catch (err) {
    console.error('[hooks] Failed to write issue command:', err)
    throw err
  }
}

async function isIssueCommandUntracked(
  repoPath: string,
  filePath: string,
  options: IssueCommandGitOptions = {}
): Promise<boolean> {
  // Never auto-trust a symlinked folder or issue-command file: a tracked symlink fools git ls-files.
  if (
    (await hasIssueCommandSymlink(filePath)) ||
    (await isOrcaDirNestedRepo(filePath)) ||
    !(await isContainedWithinRepo(repoPath, filePath))
  ) {
    return false
  }
  try {
    // icase: macOS/Windows check a committed `.Orca/issue-command` out as this very file.
    const { stdout } = await gitExecFileAsync(
      [
        'ls-files',
        '-z',
        '--',
        `:(icase,literal)${folderNameOf(filePath)}/${ISSUE_COMMAND_FILENAME}`
      ],
      gitOptionsForWorktree(repoPath, typeof options === 'function' ? options() : options)
    )
    return stdout.split('\0').every((trackedPath) => !trackedPath)
  } catch (error) {
    // Folder workspaces have no Git, so nothing can be committed; any other failure still asks.
    return error instanceof Error && /not a git repository/i.test(error.message)
  }
}

/** Consult Git before changing shared ignore rules for a private override. */
async function isIssueCommandIgnoredByGit(
  repoPath: string,
  dirName: string,
  options: IssueCommandGitOptions = {}
): Promise<boolean> {
  try {
    const issueCommandPath = `${dirName}/${ISSUE_COMMAND_FILENAME}`
    const ignored = await checkIgnoredPaths(
      repoPath,
      [issueCommandPath],
      // Runtime repair must not block saving or clearing the local override.
      typeof options === 'function' ? options() : options
    )
    return ignored.includes(issueCommandPath)
  } catch {
    // Preserve the existing ignore-file fallback if Git cannot inspect the rules.
    return false
  }
}

function ensureOrcaDirIgnored(repoPath: string, dirName: string): void {
  const gitignorePath = join(repoPath, '.gitignore')
  try {
    if (existsSync(gitignorePath)) {
      const content = readFileSync(gitignorePath, 'utf-8')
      if (content.split(/\r?\n/).some((line) => line === dirName || line === `${dirName}/`)) {
        return
      }
      const separator = content.endsWith('\n') ? '' : '\n'
      writeFileSync(gitignorePath, `${content}${separator}${dirName}\n`, 'utf-8')
    } else {
      writeFileSync(gitignorePath, `${dirName}\n`, 'utf-8')
    }
  } catch {
    console.warn(`[hooks] Could not update .gitignore to exclude ${dirName}`)
  }
}
