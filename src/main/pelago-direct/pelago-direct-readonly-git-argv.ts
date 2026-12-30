// Hardened direct `git` argv builder neutralizing repo-configured hooks, filters, pagers, and secret paths.
import { READONLY_GIT_NEGATIVE_PATHSPECS } from './pelago-direct-readonly-git-rules'

const HEX_OBJECT_ID_RE = /^[0-9a-f]{4,64}$/i
const SAFE_FILTER_NAME_RE = /^[A-Za-z0-9._-]+$/

/** Hardened `-c` overrides neutralizing repo-configured fsmonitor, hooks, pager, external diff, SSH, and submodule execution. */
export function safeReadOnlyGitConfigPrefix(
  platform: NodeJS.Platform = process.platform,
  disableFilters: readonly string[] = []
): string[] {
  const nullHooksPath = platform === 'win32' ? 'NUL' : '/dev/null'
  const base = [
    '--no-pager',
    '-c', 'core.fsmonitor=false',
    '-c', `core.hooksPath=${nullHooksPath}`,
    '-c', 'core.pager=cat',
    '-c', 'core.sshCommand=false',
    '-c', 'core.attributesFile=',
    '-c', 'diff.external=',
    '-c', 'protocol.ext.allow=never',
    '-c', 'submodule.recurse=false',
    '-c', 'status.submoduleSummary=false',
    '--no-optional-locks'
  ]
  for (const name of disableFilters) {
    if (SAFE_FILTER_NAME_RE.test(name)) {
      base.push(
        '-c', `filter.${name}.clean=`,
        '-c', `filter.${name}.smudge=`,
        '-c', `filter.${name}.process=`
      )
    }
  }
  return base
}

/** Builds hardened direct `git` argv from a vetted parsed read-only git command. */
export function buildSafeReadOnlyGitArgvFromParsed(
  parsed: { targetDir?: string; sub: string; rest: string[] },
  options?: {
    platform?: NodeJS.Platform
    resolvedTargetDir?: string
    disableFilters?: readonly string[]
    extraNegativePathspecs?: readonly string[]
  }
): string[] {
  const prefix = safeReadOnlyGitConfigPrefix(options?.platform ?? process.platform, options?.disableFilters)
  const targetDir = parsed.targetDir ? (options?.resolvedTargetDir ?? parsed.targetDir) : undefined
  const dirArgs = targetDir ? ['-C', targetDir] : []
  const { sub, rest } = parsed
  const negSpecs =
    options?.extraNegativePathspecs && options.extraNegativePathspecs.length > 0
      ? [...READONLY_GIT_NEGATIVE_PATHSPECS, ...options.extraNegativePathspecs]
      : READONLY_GIT_NEGATIVE_PATHSPECS

  if (sub !== 'diff' && sub !== 'log' && sub !== 'show') {
    return [...prefix, ...dirArgs, sub, ...rest]
  }
  const safeSubArgs = [sub, '--no-ext-diff', '--no-textconv', ...rest]
  if (sub === 'show') {
    if (rest.some((a) => a.includes(':'))) {
      // Single vetted non-sensitive `<rev>:<path>` blob spec (Git forbids pathspecs on blob specs).
      return [...prefix, ...dirArgs, ...safeSubArgs]
    }
    // Peel raw hex object IDs to `^{commit}` so a raw blob SHA (e.g. from `git ls-files -s`) cannot bypass negative pathspecs.
    const ddIdx = rest.indexOf('--')
    const peeled = rest.map((arg, idx) =>
      (ddIdx === -1 || idx < ddIdx) && !arg.startsWith('-') && HEX_OBJECT_ID_RE.test(arg)
        ? `${arg}^{commit}`
        : arg
    )
    const showBase = [...prefix, ...dirArgs, sub, '--no-ext-diff', '--no-textconv', ...peeled]
    if (ddIdx !== -1) {
      return [...showBase, ...negSpecs]
    }
    return [...showBase, '--', '.', ...negSpecs]
  }
  if (rest.includes('--')) {
    return [...prefix, ...dirArgs, ...safeSubArgs, ...negSpecs]
  }
  if (sub === 'log') {
    return [...prefix, ...dirArgs, ...safeSubArgs, '--', '.', ...negSpecs]
  }
  const hasExplicitPathArg = rest.some((a) => !a.startsWith('-'))
  if (hasExplicitPathArg) {
    return [...prefix, ...dirArgs, ...safeSubArgs, '--', ...negSpecs]
  }
  return [...prefix, ...dirArgs, ...safeSubArgs, '--', '.', ...negSpecs]
}
