// Pure git-push and destructive-delete destination parsers for host boundary classification.
import { basename, posix, resolve } from 'node:path'
import type {
  PelagoApprovalBoundary,
  PelagoBoundaryActionKind
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { OwnerSaidSoDestinationTarget } from '../bots/pelago-org/pelago-owner-said-so-rules'
import type { ShellCommand } from './pelago-direct-command-words'
import type { GitPushRepoContext } from './pelago-direct-git-push-context'
import {
  applyChainedDirs,
  extractGitDashCDirs,
  isRealPathInsideWritableFoldersSync,
  parseLocalRemoteInfo,
  parseRepoUrlInfo
} from './pelago-direct-git-push-dir'
import type { DirectReadScope } from './pelago-direct-plain-read'

export { parseRepoUrlInfo }

export type ParsedGitPushInfo = {
  remote: string
  explicitRemote: boolean
  branch?: string
  isForce: boolean
  isDeleteRemoteBranch: boolean
  isMainBranch: boolean
  differsFromCurrentBranch: boolean
  hasContextOverride: boolean
  repoDir?: string
  displayTarget?: string
  scopeDest: string | null
  aliases: string[]
  requiredDestinations?: readonly OwnerSaidSoDestinationTarget[]
  isSingleDefaultDestination: boolean
  ownerSaidSoAllowed: boolean
  fileCount?: number
}

export type ParsedCommandTarget = {
  /** Overrides default boundary for this parser when a subcommand is destructive, secret, or unrecognized. */
  boundaryOverride?: PelagoApprovalBoundary
  actionKind: PelagoBoundaryActionKind
  /** Distinguishes `gh`/`glab` PR, issue, and release actions from `git push` for owner-said-so matching. */
  ghSubAction?: 'pr' | 'issue' | 'release'
  displayTarget?: string
  /** What goes there, such as a file by its name. */
  detail?: string
  scopeDest: string | null
  aliases: string[]
  requiredDestinations?: readonly OwnerSaidSoDestinationTarget[]
  isSingleDefaultDestination?: boolean
  ownerSaidSoAllowed?: boolean
  isPayment?: boolean
  gitPush?: ParsedGitPushInfo
}

const DYNAMIC_TOKEN_RE = /[$%`*?[\]{}()<>]/
const GIT_PUSH_OPTS_WITH_VAL = new Set(['--repo', '--receive-pack', '--exec', '-o', '--push-option'])

export function hasDynamicShellToken(value: string): boolean {
  return !value.trim() || DYNAMIC_TOKEN_RE.test(value)
}

function toPosix(raw: string): string {
  return raw.trim().replaceAll('\\', '/')
}

export function normalizeBoundaryPathKey(raw: string, launchDirectory?: string, cwd?: string): string {
  const cleaned = toPosix(raw)
  const isAbs = cleaned.startsWith('/') || /^[A-Za-z]:\//.test(cleaned)
  const base = launchDirectory ? toPosix(launchDirectory) : ''
  const sub = cwd ? toPosix(cwd) : ''
  const joined = isAbs
    ? cleaned
    : base
      ? posix.join(base, sub && !sub.startsWith('/') && !/^[A-Za-z]:\//.test(sub) ? sub : '', cleaned)
      : sub
        ? posix.join(sub, cleaned)
        : cleaned
  const norm = posix.normalize(joined).replace(/\/+$/, '')
  return process.platform === 'win32' ? norm.toLowerCase() : norm
}

export function isPathInsideWorkspace(normPath: string, launchDirectory?: string): boolean {
  if (!launchDirectory) {
    return false
  }
  const base = normalizeBoundaryPathKey(launchDirectory)
  return normPath === base || normPath.startsWith(`${base}/`)
}

export type GitPushParseOptions = {
  scope?: DirectReadScope
  cdUsed?: boolean
  cdAmbiguous?: boolean
}

/** Parses `git push ...` with strict branch-scoped keys, context-override isolation, and single-default verification. */
export function parseGitPushCommand(
  cmd: ShellCommand,
  gitContext?: GitPushRepoContext | null,
  launchDirectory?: string,
  cwd?: string,
  options?: GitPushParseOptions
): ParsedGitPushInfo | null {
  if (cmd.program !== 'git') {
    return null
  }
  const globalFlags = extractGitDashCDirs(cmd.args)
  const idx = globalFlags.subIndex
  let repoDir = cwd
  let hasContextOverride = globalFlags.hasDisallowedOverride || globalFlags.hasDynamicDashC || Boolean(options?.cdAmbiguous)
  if (globalFlags.dirs.length > 0 || options?.cdUsed) {
    const baseDir = launchDirectory
      ? (cwd?.trim() ? resolve(launchDirectory, cwd.trim()) : resolve(launchDirectory))
      : (cwd?.trim() ? resolve(cwd.trim()) : '')
    const resolvedTarget = baseDir ? applyChainedDirs(baseDir, globalFlags.dirs) : ''
    const scope = options?.scope ?? (launchDirectory ? { launchDirectory } : undefined)
    const dirCheck = resolvedTarget ? isRealPathInsideWritableFoldersSync(resolvedTarget, scope) : { ok: false as const }
    const rootOk = !gitContext?.repoRoot || isRealPathInsideWritableFoldersSync(gitContext.repoRoot, scope).ok
    if (dirCheck.ok && rootOk) {
      repoDir = dirCheck.realDir
    } else {
      hasContextOverride = true
      repoDir = resolvedTarget || globalFlags.dirs.at(-1) || cwd
    }
  }
  const sub = (cmd.args[idx] ?? '').toLowerCase()
  let rest = cmd.args.slice(idx + 1)
  if (sub === 'subtree' || sub === 'lfs') {
    const pushPos = rest.indexOf('push')
    if (pushPos === -1) {
      return null
    }
    rest = rest.slice(pushPos + 1)
  } else if (sub !== 'push') {
    return null
  }
  let isForce = false
  let isDeleteRemoteBranch = false
  let isStandaloneFlag = false
  const positionals: string[] = []
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]!
    if (arg === '--') {
      positionals.push(...rest.slice(i + 1))
      break
    }
    if (/^(?:-f|--force(?:$|[-=]))/i.test(arg)) {
      isForce = true
      continue
    }
    if (arg === '-d' || arg === '--delete') {
      isDeleteRemoteBranch = true
      continue
    }
    if (/^(?:--all|--mirror|--tags|--follow-tags|--prune)$/i.test(arg)) {
      isStandaloneFlag = true
      continue
    }
    if (GIT_PUSH_OPTS_WITH_VAL.has(arg)) {
      i += 1
      continue
    }
    if (arg.startsWith('-')) {
      continue
    }
    positionals.push(arg)
  }
  const explicitRemote = positionals.length > 0
  const refspecs = positionals.slice(1)
  const hasMultipleRefspecs = refspecs.length > 1
  const strictSingleDefault = Boolean(
    gitContext &&
      !gitContext.hasPushUrl &&
      !gitContext.hasInsteadOf &&
      !gitContext.hasPushDefault &&
      gitContext.remotes.size === 1 &&
      gitContext.currentBranchUpstreamRemote &&
      gitContext.remotes.has(gitContext.currentBranchUpstreamRemote)
  )
  const remote = explicitRemote
    ? positionals[0]!
    : strictSingleDefault
      ? gitContext!.currentBranchUpstreamRemote!
      : 'origin'
  let branch: string | undefined
  let isMainBranch = false
  for (const spec of refspecs) {
    if (spec.startsWith('+')) {
      isForce = true
    }
    if (spec.startsWith(':')) {
      isDeleteRemoteBranch = true
      continue
    }
    if (spec.includes('*')) {
      isStandaloneFlag = true
    }
    const clean = spec.replace(/^\+/, '')
    const targetRef = clean.includes(':') ? clean.split(':').at(-1) ?? '' : clean
    const short = targetRef.replace(/^refs\/heads\//i, '').trim()
    if (short && short.toUpperCase() !== 'HEAD') {
      branch ??= short
      if (/^(?:main|master)$/i.test(short)) {
        isMainBranch = true
      }
    }
  }
  if (!branch && refspecs.length === 0) {
    branch = gitContext?.currentBranchUpstreamBranch ?? gitContext?.currentBranch
    if (branch && /^(?:main|master)$/i.test(branch)) {
      isMainBranch = true
    }
  }
  if (!branch && refspecs.length === 1 && refspecs[0]!.toUpperCase() === 'HEAD' && gitContext?.currentBranch) {
    branch = gitContext.currentBranch
    isMainBranch = /^(?:main|master)$/i.test(branch)
  }
  const standalone =
    isForce ||
    isDeleteRemoteBranch ||
    isStandaloneFlag ||
    hasMultipleRefspecs ||
    hasContextOverride ||
    hasDynamicShellToken(remote) ||
    !branch ||
    (!explicitRemote && !strictSingleDefault)
  const directUrlInfo = parseRepoUrlInfo(remote)
  const configuredUrl = !directUrlInfo ? gitContext?.remotes.get(remote) : undefined
  const configuredUrlInfo = configuredUrl ? parseRepoUrlInfo(configuredUrl) : null
  const urlInfo = directUrlInfo ?? configuredUrlInfo
  const localRemoteInfo = !urlInfo ? parseLocalRemoteInfo(configuredUrl ?? remote, gitContext?.repoRoot) : null
  const displayTarget = urlInfo ? urlInfo.display : localRemoteInfo ? localRemoteInfo.display : remote
  const repoKey = gitContext?.repoRoot
    ? normalizeBoundaryPathKey(gitContext.repoRoot)
    : normalizeBoundaryPathKey(repoDir ?? '.', launchDirectory)
  const canonicalRepo = urlInfo
    ? `git:${urlInfo.host}/${urlInfo.slug.toLowerCase()}`
    : localRemoteInfo
      ? `git:${localRemoteInfo.canonicalKey}`
      : `git:${repoKey}:${remote.toLowerCase()}`
  const localRepoName = gitContext?.repoRoot ? basename(gitContext.repoRoot) : ''
  // Direct URLs require full owner/repo or URL; short repo names and host aliases apply only to configured remotes.
  const hostShort =
    configuredUrlInfo?.host === 'github.com'
      ? 'github'
      : configuredUrlInfo?.host === 'gitlab.com'
        ? 'gitlab'
        : ''
  const aliases = directUrlInfo
    ? [remote, directUrlInfo.slug, `${directUrlInfo.host}/${directUrlInfo.slug}`]
    : [
        remote,
        ...(configuredUrlInfo
          ? [
              configuredUrlInfo.slug,
              configuredUrlInfo.slug.split('/').at(-1) ?? '',
              configuredUrlInfo.host,
              hostShort,
              configuredUrlInfo.display
            ]
          : localRemoteInfo
            ? [localRemoteInfo.folderName, localRepoName]
            : localRepoName
              ? [localRepoName]
              : [])
      ].filter(Boolean)
  const requiredDestinations: readonly OwnerSaidSoDestinationTarget[] | undefined = directUrlInfo
    ? [{ primary: directUrlInfo.slug, aliases: [remote, `${directUrlInfo.host}/${directUrlInfo.slug}`] }]
    : undefined
  const isSingleDefaultDestination =
    !standalone &&
    strictSingleDefault &&
    !directUrlInfo &&
    remote === gitContext!.currentBranchUpstreamRemote
  const differsFromCurrentBranch = Boolean(
    branch &&
      (!gitContext?.currentBranch || branch.toLowerCase() !== gitContext.currentBranch.toLowerCase())
  )
  return {
    remote,
    explicitRemote,
    ...(branch ? { branch } : {}),
    isForce,
    isDeleteRemoteBranch,
    isMainBranch,
    differsFromCurrentBranch,
    hasContextOverride,
    ...(repoDir ? { repoDir } : {}),
    displayTarget,
    scopeDest: standalone ? null : `${canonicalRepo}@${branch!.toLowerCase()}`,
    aliases,
    ...(requiredDestinations ? { requiredDestinations } : {}),
    isSingleDefaultDestination,
    ownerSaidSoAllowed: !standalone,
    ...(gitContext?.unpushedFileCount ? { fileCount: gitContext.unpushedFileCount } : {})
  }
}
