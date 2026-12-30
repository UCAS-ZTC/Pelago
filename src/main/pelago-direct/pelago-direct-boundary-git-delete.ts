// Pure git-push and destructive-delete destination parsers for host boundary classification.
import { posix } from 'node:path'
import type {
  PelagoApprovalBoundary,
  PelagoBoundaryActionKind
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { OwnerSaidSoDestinationTarget } from '../bots/pelago-org/pelago-owner-said-so-rules'
import type { ShellCommand } from './pelago-direct-command-words'
import type { GitPushRepoContext } from './pelago-direct-git-push-context'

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
  scopeDest: string | null
  aliases: string[]
  requiredDestinations?: readonly OwnerSaidSoDestinationTarget[]
  isSingleDefaultDestination?: boolean
  ownerSaidSoAllowed?: boolean
  isPayment?: boolean
  gitPush?: ParsedGitPushInfo
}

const DYNAMIC_TOKEN_RE = /[$%`*?[\]{}()<>]/
const GIT_GLOBAL_OPTS_WITH_VAL = new Set([
  '-c', '-C', '--git-dir', '--work-tree', '--namespace', '--config-env', '--attr-source', '--super-prefix'
])
const GIT_CONTEXT_OVERRIDE_RE = /^(?:-[cC](?:.*)?|--(?:git-dir|work-tree|config-env)(?:=.*)?)$/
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

export function parseRepoUrlInfo(rawUrl: string): { host: string; slug: string; display: string } | null {
  const trimmed = rawUrl.trim().replace(/\.git$/i, '')
  const ssh = /^(?:git@|ssh:\/\/git@)([^:/]+)[:/](.+)$/i.exec(trimmed)
  if (ssh?.[1] && ssh[2]) {
    const host = ssh[1].toLowerCase()
    const slug = ssh[2].replace(/^\/+|\/+$/g, '')
    return { host, slug, display: host === 'github.com' ? `GitHub ${slug}` : `${host}/${slug}` }
  }
  try {
    const u = new URL(trimmed)
    const host = u.hostname.toLowerCase()
    const slug = u.pathname.replace(/^\/+|\/+$/g, '')
    if (!host || !slug) {
      return null
    }
    return { host, slug, display: host === 'github.com' ? `GitHub ${slug}` : `${host}/${slug}` }
  } catch {
    return null
  }
}

/** Parses `git push ...` with strict branch-scoped keys, context-override isolation, and single-default verification. */
export function parseGitPushCommand(
  cmd: ShellCommand,
  gitContext?: GitPushRepoContext | null,
  launchDirectory?: string,
  cwd?: string
): ParsedGitPushInfo | null {
  if (cmd.program !== 'git') {
    return null
  }
  let idx = 0
  let repoDir = cwd
  let hasContextOverride = false
  while (idx < cmd.args.length && cmd.args[idx]!.startsWith('-')) {
    const flag = cmd.args[idx]!
    if (GIT_CONTEXT_OVERRIDE_RE.test(flag)) {
      hasContextOverride = true
    }
    if (flag === '-C' && cmd.args[idx + 1]) {
      repoDir = cmd.args[idx + 1]
    }
    idx += GIT_GLOBAL_OPTS_WITH_VAL.has(flag) ? 2 : 1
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
  const displayTarget = urlInfo ? urlInfo.display : remote
  const repoKey = gitContext?.repoRoot
    ? normalizeBoundaryPathKey(gitContext.repoRoot)
    : normalizeBoundaryPathKey(repoDir ?? '.', launchDirectory)
  const canonicalRepo = urlInfo
    ? `git:${urlInfo.host}/${urlInfo.slug.toLowerCase()}`
    : `git:${repoKey}:${remote.toLowerCase()}`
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
