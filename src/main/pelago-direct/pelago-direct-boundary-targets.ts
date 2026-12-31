// Pure package-install, outward-network/publish/deploy/mail, and system target parsers for boundary classification.
import { installsNamedPackage, JS_OPTIONS } from './pelago-direct-command-installers'
import { isCodeProgram, isShell, programName } from './pelago-direct-command-nesting'
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'
import type { GitPushRepoContext } from './pelago-direct-git-push-context'
import {
  parseDeployProgramTarget,
  parseGhGlabTarget,
  parsePackageRegistryPublishTarget
} from './pelago-direct-boundary-deploy'
import {
  hasDynamicShellToken,
  parseGitPushCommand,
  type GitPushParseOptions,
  type ParsedCommandTarget
} from './pelago-direct-boundary-git-delete'
import { extractUrlHost, parseHttpNetworkTarget } from './pelago-direct-boundary-http'

export { parseDeleteCommandTarget } from './pelago-direct-boundary-delete'
export {
  hasDynamicShellToken,
  normalizeBoundaryPathKey,
  parseGitPushCommand,
  type ParsedCommandTarget,
  type ParsedGitPushInfo
} from './pelago-direct-boundary-git-delete'

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/
const MAIL_PROGS = new Set(['sendmail', 'mail', 'mailx', 'mutt', 'msmtp', 'send-mailmessage'])
const SYSTEM_UNSCOPED_PROGS = new Set([
  'sudo', 'doas', 'runas', 'su', 'mkfs', 'diskpart', 'format', 'shutdown', 'reboot',
  'restart-computer', 'stop-computer', 'regedit', 'reg', 'set-executionpolicy', 'crontab',
  'schtasks', 'new-service', 'register-scheduledtask', 'icacls', 'takeown', 'chown', 'setx',
  'netsh', 'dd', 'msiexec', 'at', 'install-module', 'install-package', 'install-script'
])
const SYSTEM_PROC_PROGS = new Set([
  // ast-grep-ignore: no-bare-taskkill -- a name to recognise in an employee's command, never started here
  'taskkill',
  'pkill', 'killall', 'kill', 'stop-process', 'systemctl', 'launchctl', 'service',
  'sc', 'start-service', 'stop-service', 'restart-service', 'set-service'
])
const SYSTEM_INSTALLER_VERBS = new Set([
  'install', 'reinstall', 'add', 'upgrade', 'remove', 'uninstall', 'purge', 'tap'
])

const DEFAULT_PACKAGE_REGISTRIES = new Set([
  'https://registry.npmjs.org',
  'https://registry.npmjs.org/',
  'https://pypi.org/simple',
  'https://pypi.org/simple/'
])
const PACKAGE_SOURCE_FLAGS = new Set([
  '--registry',
  '--index-url',
  '--extra-index-url',
  '--find-links',
  '--default-index',
  '--index',
  '--source',
  '--repository',
  '-i'
])
const PACKAGE_OPAQUE_FLAGS = new Set([
  '-r',
  '--requirement',
  '-c',
  '--constraint',
  '-e',
  '--editable',
  '--path',
  '--git',
  '--url'
])
const SCOPED_NPM_PKG_RE = /^(@[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)(?:@([A-Za-z0-9.^~*<>=|+-]+))?$/
const UNSCOPED_AT_PKG_RE = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:@([A-Za-z0-9.^~*<>=|+-]+))?$/
const PEP508_VER_PKG_RE =
  /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[A-Za-z0-9._,-]+\])?(?:(?:===|==|!=|<=|>=|~=|<(?!<)|>(?!>))[A-Za-z0-9._*+-]+(?:,(?:===|==|!=|<=|>=|~=|<(?!<)|>(?!>))[A-Za-z0-9._*+-]+)*)?$/

function hasNonDefaultPackageSource(args: readonly string[], prog: string): boolean {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!
    const lower = arg.toLowerCase()
    if (PACKAGE_OPAQUE_FLAGS.has(lower) || /^--(?:requirement|constraint|editable|path|git|url)=/i.test(arg)) {
      return true
    }
    const eqIdx = arg.indexOf('=')
    const flagName = eqIdx !== -1 ? arg.slice(0, eqIdx).toLowerCase() : lower
    const isPipFindLinks = (prog === 'pip' || prog === 'uv') && flagName === '-f'
    if (PACKAGE_SOURCE_FLAGS.has(flagName) || isPipFindLinks) {
      const value = eqIdx !== -1 ? arg.slice(eqIdx + 1).trim().toLowerCase() : (args[i + 1] ?? '').trim().toLowerCase()
      if (!value || !DEFAULT_PACKAGE_REGISTRIES.has(value)) {
        return true
      }
    }
  }
  return false
}

const PKG_SHELL_META_RE = /[$%`(){};|&\\]/

/** Accepts only plain package names with normal version chars; rejects npm:/github:/file:/URL/direct-ref aliases. */
function normalizePackageName(raw: string): string | null {
  const trimmed = raw.trim()
  if (
    !trimmed ||
    trimmed === '@' ||
    PKG_SHELL_META_RE.test(trimmed) ||
    trimmed.includes('://') ||
    trimmed.includes(':') ||
    /\s/.test(trimmed) ||
    /^(?:\.|\/|~)/.test(trimmed)
  ) {
    return null
  }
  if (trimmed.startsWith('@')) {
    const scoped = SCOPED_NPM_PKG_RE.exec(trimmed)
    return scoped?.[1]?.toLowerCase() ?? null
  }
  if (trimmed.includes('/')) {
    return null
  }
  const atPkg = UNSCOPED_AT_PKG_RE.exec(trimmed)
  if (atPkg?.[1]) {
    return atPkg[1].toLowerCase()
  }
  const pepPkg = PEP508_VER_PKG_RE.exec(trimmed)
  return pepPkg?.[1]?.toLowerCase() ?? null
}

/** Parses package names for package installer commands; every package must be named for owner-said-so. */
export function parsePackageInstallTarget(cmd: ShellCommand): ParsedCommandTarget | null {
  if (!installsNamedPackage(cmd)) {
    return null
  }
  const prog = /^pip[\d.]*$/.test(cmd.program) ? 'pip' : cmd.program
  const args = prog === 'uv' && cmd.args[0] === 'pip' ? cmd.args.slice(1) : cmd.args
  if (hasNonDefaultPackageSource(args, prog) || args.some((a) => a.includes('://'))) {
    return { actionKind: 'install_package', scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const optsWithVal = new Set([
    ...JS_OPTIONS, '-r', '--requirement', '-c', '--constraint', '-e', '--editable', '-t', '--target',
    '-i', '--index-url', '--extra-index-url', '--find-links', '--default-index', '--index',
    '--source', '--repository', '-G', '--group', '--path', '-p', '--package', '-w', '--with'
  ])
  const named = namedArguments(args, optsWithVal)
  let rawPkgs: string[] = []
  if (prog === 'playwright') {
    rawPkgs = ['playwright']
  } else if (prog === 'npx' || prog === 'pnpx' || prog === 'bunx' || prog === 'uvx' || prog === 'pipx') {
    rawPkgs = named[0] ? [named[0]] : []
  } else if (
    SYSTEM_INSTALLER_VERBS.has(named[0] ?? '') ||
    (prog === 'pacman' && args.some((a) => /^-[A-Za-z]*S/.test(a)))
  ) {
    rawPkgs = SYSTEM_INSTALLER_VERBS.has(named[0] ?? '') ? named.slice(1) : named
  } else {
    const verbIdx = named.findIndex((w) =>
      /^(?:install|i|add|create|dlx|require|get|binstall|update|tool|package)$/.test(w)
    )
    rawPkgs = verbIdx !== -1 ? named.slice(verbIdx + 1) : named.slice(1)
  }
  if (rawPkgs.length === 0) {
    return { actionKind: 'install_package', scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const pkgs: string[] = []
  for (const raw of rawPkgs) {
    if (raw === 'package' || raw === 'tool') {
      continue
    }
    const norm = normalizePackageName(raw)
    if (!norm) {
      return { actionKind: 'install_package', scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
    }
    pkgs.push(norm)
  }
  if (pkgs.length === 0) {
    return { actionKind: 'install_package', scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  const sorted = [...new Set(pkgs)].sort()
  return {
    actionKind: 'install_package',
    displayTarget: sorted.join(', '),
    scopeDest: `pkg:${sorted.join(',')}`,
    aliases: sorted,
    requiredDestinations: sorted.map((pkg) => ({ primary: pkg }))
  }
}

/** Parses outward destinations (git push, gh/glab, deploy, publish, mail, pay, HTTP/network). */
export function parseOutwardCommandTarget(
  cmd: ShellCommand,
  gitContext?: GitPushRepoContext | null,
  launchDirectory?: string,
  cwd?: string,
  gitOptions?: GitPushParseOptions
): ParsedCommandTarget | null {
  const push = parseGitPushCommand(cmd, gitContext, launchDirectory, cwd, gitOptions)
  if (push) {
    return {
      actionKind: 'git_push',
      displayTarget: push.displayTarget,
      scopeDest: push.scopeDest,
      aliases: push.aliases,
      ...(push.requiredDestinations ? { requiredDestinations: push.requiredDestinations } : {}),
      isSingleDefaultDestination: push.isSingleDefaultDestination,
      ownerSaidSoAllowed: push.ownerSaidSoAllowed,
      gitPush: push
    }
  }
  if (cmd.program === 'git') {
    const sub = cmd.args.find((a) => !a.startsWith('-'))?.toLowerCase()
    if (sub === 'clone' || sub === 'fetch' || sub === 'ls-remote' || sub === 'send-email') {
      const urlArg = cmd.args.find((a) => a.includes('://') || a.startsWith('git@'))
      const host = urlArg ? extractUrlHost(urlArg) : null
      return {
        actionKind: sub === 'send-email' ? 'send_mail' : 'web_send',
        ...(host ? { displayTarget: host } : {}),
        scopeDest: host ? `domain:${sub === 'send-email' ? 'send' : 'get'}:${host}` : null,
        aliases: host ? [host] : [],
        ownerSaidSoAllowed: false
      }
    }
  }
  if (cmd.program === 'stripe') {
    const sub = cmd.args.find((a) => !a.startsWith('-'))
    return {
      actionKind: 'pay',
      displayTarget: sub ? `Stripe (${sub})` : 'Stripe',
      scopeDest: sub && !hasDynamicShellToken(sub) ? `pay:stripe:${sub.toLowerCase()}` : null,
      aliases: ['stripe', ...(sub ? [sub] : [])],
      isPayment: true
    }
  }
  if (MAIL_PROGS.has(cmd.program)) {
    const emails = [
      ...new Set(
        cmd.args
          .flatMap((a) => a.split(/[,;]/))
          .map((a) => a.trim().toLowerCase())
          .filter((a) => EMAIL_RE.test(a))
      )
    ].sort()
    return {
      actionKind: 'send_mail',
      ...(emails.length > 0 ? { displayTarget: emails.join(', ') } : {}),
      scopeDest: emails.length > 0 ? `mail:${emails.join(',')}` : null,
      aliases: emails,
      requiredDestinations: emails.map((e) => ({ primary: e })),
      ownerSaidSoAllowed: emails.length > 0
    }
  }
  const gh = parseGhGlabTarget(cmd, gitContext)
  if (gh) {
    return gh
  }
  const dep = parseDeployProgramTarget(cmd)
  if (dep) {
    return dep
  }
  const pub = parsePackageRegistryPublishTarget(cmd)
  if (pub) {
    return pub
  }
  if ((isCodeProgram(cmd.program) || isShell(cmd.program)) && /(?:deploy|publish|release)/i.test(cmd.args[0] ?? '')) {
    const script = programName(cmd.args[0] ?? '')
    return {
      actionKind: /publish/i.test(script) ? 'publish' : 'deploy',
      displayTarget: script,
      scopeDest: `deploy:${script.toLowerCase()}`,
      aliases: [script]
    }
  }
  return parseHttpNetworkTarget(cmd)
}

/** Parses system/process commands (non-package installs). High-risk system commands always stay single-ask. */
export function parseSystemCommandTarget(cmd: ShellCommand): ParsedCommandTarget | null {
  // These show what is there and change nothing; what they show may still be nobody's business.
  if (/^\/?(?:query|status|list|queryex|is-active)$/i.test(cmd.args[0] ?? '') && /^(?:reg|sc|schtasks|systemctl|launchctl|service)$/.test(cmd.program)) {
    return { boundaryOverride: 'unclear', actionKind: 'unclear', displayTarget: cmd.program, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  if (SYSTEM_UNSCOPED_PROGS.has(cmd.program) || cmd.program.startsWith('mkfs')) {
    return { actionKind: 'system_change', displayTarget: cmd.program, scopeDest: null, aliases: [], ownerSaidSoAllowed: false }
  }
  if (SYSTEM_PROC_PROGS.has(cmd.program)) {
    const imIdx = cmd.args.findIndex((a) => /^\/im$/i.test(a))
    const rawTarget =
      imIdx !== -1
        ? cmd.args[imIdx + 1]
        : namedArguments(cmd.args, new Set(['-s', '-u', '-n'])).find(
            (a) => !/^(?:start|stop|restart|reload|enable|disable|status)$/.test(a)
          )
    const clean = rawTarget && !hasDynamicShellToken(rawTarget) ? rawTarget : undefined
    return {
      actionKind: 'system_change',
      displayTarget: clean ? `${cmd.program} (${clean})` : cmd.program,
      scopeDest: clean ? `system:${cmd.program}:${clean.toLowerCase()}` : null,
      aliases: clean ? [clean] : []
    }
  }
  return null
}
