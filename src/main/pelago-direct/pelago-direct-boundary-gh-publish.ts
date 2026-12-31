// Public-publishing target parser for `gh` / `glab` subcommands (gist, public repo, visibility, release, PR).
import { basename } from 'node:path'
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'
import { hasDynamicShellToken, type ParsedCommandTarget } from './pelago-direct-boundary-git-delete'

const GIST_VAL_FLAGS = new Set(['-d', '--desc', '-f', '--filename'])
const REPO_CREATE_VAL_FLAGS = new Set([
  '-d', '--description', '-h', '--homepage', '-g', '--gitignore', '-l', '--license',
  '-p', '--template', '-r', '--remote', '-s', '--source', '-t', '--team'
])

function readFlagValue(args: readonly string[], short: string, long: string): string | undefined {
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    if (a === short || a === long) {
      return args[i + 1]
    }
    if (a.startsWith(`${long}=`)) {
      return a.slice(long.length + 1)
    }
  }
  return undefined
}

/** Recognizes public-publishing `gh`/`glab` commands so they classify as `outward` / `publish` instead of `unclear`. */
export function parseGhPublicPublishTarget(input: {
  cmd: ShellCommand
  sub1: string
  sub2: string
  displayBase: string
  display: string
}): ParsedCommandTarget | null {
  const { cmd, sub1, sub2, displayBase, display } = input
  const platformName = cmd.program === 'gh' ? 'GitHub' : 'GitLab'

  if (sub1 === 'gist' && sub2 === 'create') {
    const isPublic = cmd.args.some((a) => a === '--public' || a === '-p')
    const fileArgs = namedArguments(cmd.args, GIST_VAL_FLAGS)
      .slice(2)
      .filter((a) => a !== '-' && !hasDynamicShellToken(a))
      .map((a) => basename(a.replaceAll('\\', '/')))
      .filter(Boolean)
    const desc = readFlagValue(cmd.args, '-d', '--desc')
    const what = fileArgs.length > 0 ? fileArgs.join(', ') : desc && !hasDynamicShellToken(desc) ? desc : ''
    const where = `${platformName} Gist`
    // The owner may already have asked for just this; a listing for everybody is another matter.
    const isNamed = !isPublic && fileArgs.length > 0 && !cmd.args.some(hasDynamicShellToken)
    return {
      actionKind: 'publish',
      displayTarget: where,
      ...(what ? { detail: what } : {}),
      scopeDest: isNamed ? `gist:${fileArgs.join('|').toLowerCase()}` : null,
      aliases: [where, 'gist'],
      requiredDestinations: [
        ...fileArgs.map((primary) => ({ primary })),
        { primary: where, aliases: ['gist', platformName] }
      ],
      ownerSaidSoAllowed: isNamed
    }
  }

  if (sub1 === 'repo' && sub2 === 'create') {
    const isPublic = cmd.args.includes('--public')
    const nameArg = namedArguments(cmd.args, REPO_CREATE_VAL_FLAGS)[2]
    const cleanName = nameArg && !hasDynamicShellToken(nameArg) ? nameArg : ''
    const where = isPublic ? `${platformName} public repo` : `${platformName} repo`
    return {
      actionKind: 'publish',
      displayTarget: cleanName ? `${where} ${cleanName}` : where,
      scopeDest: null,
      aliases: [],
      ownerSaidSoAllowed: false
    }
  }

  if (sub1 === 'repo' && sub2 === 'edit') {
    const vis = readFlagValue(cmd.args, '', '--visibility')?.trim().toLowerCase()
    if (vis === 'public') {
      const targetArg = namedArguments(cmd.args, new Set(['--visibility', '-d', '--description', '-h', '--homepage']))[2]
      const repoLabel = targetArg && !hasDynamicShellToken(targetArg) ? `${platformName} ${targetArg}` : displayBase
      return {
        actionKind: 'publish',
        displayTarget: `${repoLabel} (make public)`,
        scopeDest: null,
        aliases: [],
        ownerSaidSoAllowed: false
      }
    }
    if (cmd.args.some((a) => /^--visibility(?:=|$)/i.test(a))) {
      return { actionKind: 'web_send', displayTarget: display, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
    }
  }

  return null
}

/** Builds a clear display label for `gh release create` and `gh pr create` / `glab mr create`. */
export function formatGhPublishDisplay(
  cmd: ShellCommand,
  sub1: string,
  sub2: string,
  displayBase: string,
  fallbackDisplay: string
): string {
  if (sub1 === 'release' && sub2 === 'create') {
    const tag = namedArguments(cmd.args, new Set(['-R', '--repo', '-t', '--title', '-n', '--notes', '-F', '--notes-file', '--target']))[2]
    if (tag && !hasDynamicShellToken(tag)) {
      return `${displayBase} release ${tag}`
    }
  }
  return fallbackDisplay
}
