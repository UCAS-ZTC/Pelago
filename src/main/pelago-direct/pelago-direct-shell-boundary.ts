// Host-only shell command boundary classifier (fail-closed on secret access, piped execution, or mixed/risky segments).
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so-rules'
import {
  parseDeleteCommandTarget,
  parseOutwardCommandTarget,
  parsePackageInstallTarget,
  parseSystemCommandTarget
} from './pelago-direct-boundary-targets'
import { isCodeProgram, isShell, programName } from './pelago-direct-command-nesting'
import { programNeedsAnswer } from './pelago-direct-command-programs'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { commandReadings, namedArguments, type ShellCommand } from './pelago-direct-command-words'
import type { GitPushRepoContext } from './pelago-direct-git-push-context'
import {
  needsSingleApproval,
  SINGLE_APPROVAL_WORDS,
  type MatterScope
} from './pelago-direct-matter-scope'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { isWebPageRead } from './pelago-direct-web-page-read'

export type ShellBoundaryResult = {
  boundary: PelagoApprovalBoundary | null
  boundaryTarget?: string
  boundaryDetail: PelagoApprovalBoundaryDetail
  matterScope: MatterScope | null
  ownerSaidSoRequest: OwnerSaidSoActionRequest | null
}

type ShellFinding = {
  boundary: PelagoApprovalBoundary
  detail: PelagoApprovalBoundaryDetail
  scopeKey: string | null
  target?: string
  ownerRequest?: OwnerSaidSoActionRequest | null
}

const MAX_MATTER_COMMAND_LENGTH = 1200
const SECRET_CMD_RE =
  /(?:^|[\s;&|("'`/\\{=])(?:printenv|cmdkey|get-credential|convertfrom-securestring|security|vault|op|pass|gpg|env)(?:\.(?:exe|cmd|bat|ps1))?(?=$|[\s;&|)"'`}])|(?:^|\s)env:(?=$|[\s;|)\\*])|\/proc\/[^\s/]+\/environ\b|\$env:\w*(?:api_?key|token|secret|passw(?:or)?d|credential)|\$\{?[A-Z0-9_]*(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?![A-Za-z])/i
const HIDDEN_EXEC_RE =
  /(?:^|[\s;&|("'`/\\{=])(?:eval|iex|invoke-expression|mshta|rundll32|regsvr32)(?:\.(?:exe|cmd|bat|ps1))?(?=$|[\s;&|)"'`}])|\b(?:powershell|pwsh)\b[^;&|\n]*\s[-/]e(?:c|n\w*)?\s|\bfrombase64string\b|\bbase64\b[^|\n]*\s(?:-d|--decode)\b/i
const PELAGO_CLI_PROGS = new Set(['pelago', 'orca', 'orca-dev', 'orcad'])
const INLINE_DELETE_RE =
  /\brmtree\b|\brmsync\b|\brmdirsync\b|\bunlinksync\b|\bos\.(?:remove|unlink|rmdir)|\bfs\.(?:promises\.)?rm|\.unlink\s*\(|\.delete\s*\(\s*\)|::delete\s*\(|\s-delete\b|\brobocopy\b[^;&|\n]*\s\/(?:mir|purge|mov|move)\b|\bdrop\s+(?:table|database|schema)\b|\bdelete\s+from\b/i
const INLINE_NET_RE =
  /\bnet\.webclient\b|\bhttpclient\b|\bdownload(?:file|string|data)\s*\(|\burlopen\b|\burlretrieve\b|\bfetch\s*\(|\b(?:requests|httpx)\.(?:get|post|put|patch|delete|request|stream|session|client)\b|\bhttps?['"]?\)?\.(?:get|request)\s*\(|\b(?:smtplib|paramiko|ftplib|imaplib|poplib|aiohttp|pycurl|nodemailer|ssh2|websockets|urllib3|urllib\.request|http\.client|xmlrpc\.client)\b|\bnew\s+WebSocket\s*\(|\bwebbrowser\.open\b/i

function runsPipedCode(cmd: ShellCommand): boolean {
  if (!/(?:^|[^|])\|&?$/.test(cmd.before)) {
    return false
  }
  return (
    isShell(cmd.program) ||
    (isCodeProgram(cmd.program) &&
      cmd.program !== 'awk' &&
      !cmd.receivesText &&
      cmd.args.every((arg) => arg === '-' || (arg.startsWith('-') && !/^-[mcep]$|^--eval$/.test(arg))))
  )
}

function unwrapPythonModule(cmd: ShellCommand): ShellCommand | null {
  if (!/^(?:python[\d.]*|py)$/.test(cmd.program)) {
    return null
  }
  const modIdx = cmd.args.findIndex((arg) => arg === '-m' || /^-m\S+/.test(arg))
  if (modIdx === -1 || namedArguments(cmd.args.slice(0, modIdx), new Set(['-X', '-W'])).length > 0) {
    return null
  }
  const raw = cmd.args[modIdx]!
  const rest = raw === '-m' ? cmd.args.slice(modIdx + 1) : [raw.slice(2), ...cmd.args.slice(modIdx + 1)]
  return rest[0] ? { ...cmd, program: programName(rest[0]), args: rest.slice(1) } : null
}

/** True when an unclassified segment in a compound command is NOT ordinary work on its own. */
function isUnclassifiedSegmentRisky(
  cmd: ShellCommand,
  scope: DirectReadScope,
  cwd: string | undefined
): boolean {
  if (programNeedsAnswer(cmd, scope) || reachesProtectedPlace([cmd], scope, cwd)) {
    return true
  }
  const text = [cmd.program, ...cmd.args, ...cmd.values, ...cmd.code, ...cmd.targets].join(' ')
  const plain = text.replace(/["'`^\\]/g, '')
  return SINGLE_APPROVAL_WORDS.some((pattern) => pattern.test(text) || pattern.test(plain))
}

function classifySingleShellCommand(
  rawCmd: ShellCommand,
  gitContext: GitPushRepoContext | null | undefined,
  launchDirectory: string | undefined,
  cwd: string | undefined
): ShellFinding | null {
  const candidates = [rawCmd, unwrapPythonModule(rawCmd)].filter((c): c is ShellCommand => c !== null)
  for (const cmd of candidates) {
    const pkg = parsePackageInstallTarget(cmd)
    if (pkg) {
      return {
        boundary: pkg.boundaryOverride ?? 'system',
        detail: { actionKind: pkg.actionKind, ...(pkg.displayTarget ? { target: pkg.displayTarget } : {}) },
        scopeKey: pkg.scopeDest ? `system:${pkg.scopeDest}` : null,
        target: pkg.displayTarget,
        ownerRequest:
          pkg.scopeDest && pkg.ownerSaidSoAllowed !== false
            ? {
                boundary: 'system',
                actionKind: 'install_package',
                destination: pkg.displayTarget,
                destinationAliases: pkg.aliases,
                ...(pkg.requiredDestinations ? { requiredDestinations: pkg.requiredDestinations } : {})
              }
            : null
      }
    }
    const del = parseDeleteCommandTarget(cmd, launchDirectory, cwd)
    if (del) {
      return {
        boundary: del.boundaryOverride ?? 'lasting_delete',
        detail: { actionKind: 'lasting_delete', ...(del.displayTarget ? { target: del.displayTarget } : {}) },
        scopeKey: del.scopeDest ? `lasting_delete:${del.scopeDest}` : null,
        target: del.displayTarget,
        ownerRequest:
          del.scopeDest && del.ownerSaidSoAllowed !== false
            ? {
                boundary: 'lasting_delete',
                actionKind: 'lasting_delete',
                destination: del.displayTarget,
                destinationAliases: del.aliases,
                ...(del.requiredDestinations ? { requiredDestinations: del.requiredDestinations } : {}),
                isLastingDelete: true
              }
            : null
      }
    }
    const outward = parseOutwardCommandTarget(cmd, gitContext, launchDirectory, cwd)
    if (outward) {
      const boundary = outward.boundaryOverride ?? 'outward'
      const allowed = outward.ownerSaidSoAllowed !== false && boundary !== 'secret' && boundary !== 'unclear'
      return {
        boundary,
        detail: {
          actionKind: outward.actionKind,
          ...(outward.displayTarget ? { target: outward.displayTarget } : {}),
          ...(outward.gitPush?.branch ? { branch: outward.gitPush.branch } : {}),
          ...(outward.gitPush?.fileCount ? { fileCount: outward.gitPush.fileCount } : {})
        },
        scopeKey: outward.scopeDest ? `${boundary}:${outward.scopeDest}` : null,
        target: outward.displayTarget,
        ownerRequest: allowed
          ? {
              boundary,
              actionKind: outward.actionKind,
              ...(outward.displayTarget ? { destination: outward.displayTarget } : {}),
              destinationAliases: outward.aliases,
              ...(outward.requiredDestinations ? { requiredDestinations: outward.requiredDestinations } : {}),
              ...(outward.isSingleDefaultDestination ? { isSingleDefaultDestination: true } : {}),
              ...(outward.isPayment ? { isPayment: true } : {}),
              ...(outward.gitPush
                ? {
                    gitPush: {
                      remote: outward.gitPush.remote,
                      branch: outward.gitPush.branch,
                      isForce: outward.gitPush.isForce,
                      isDeleteRemoteBranch: outward.gitPush.isDeleteRemoteBranch,
                      isMainBranch: outward.gitPush.isMainBranch,
                      differsFromCurrentBranch: outward.gitPush.differsFromCurrentBranch
                    }
                  }
                : {})
            }
          : null
      }
    }
    const sys = parseSystemCommandTarget(cmd)
    if (sys) {
      return {
        boundary: sys.boundaryOverride ?? 'system',
        detail: { actionKind: 'system_change', ...(sys.displayTarget ? { target: sys.displayTarget } : {}) },
        scopeKey: sys.scopeDest,
        target: sys.displayTarget,
        ownerRequest:
          sys.scopeDest && sys.ownerSaidSoAllowed !== false
            ? { boundary: 'system', actionKind: 'system_change', destination: sys.displayTarget, destinationAliases: sys.aliases }
            : null
      }
    }
    if (PELAGO_CLI_PROGS.has(cmd.program)) {
      const label = [cmd.program, ...cmd.args.slice(0, 2)].join(' ').trim()
      return {
        boundary: 'outside_tool',
        detail: { actionKind: 'outside_tool', target: label },
        scopeKey: null,
        target: label,
        ownerRequest: null
      }
    }
  }
  return null
}

/** Classifies a `run_shell` command into boundary, plain-language detail, matterScope, and owner-said-so spec. */
export function classifyShellBoundary(input: {
  command: string
  cwd?: string
  scope: DirectReadScope
  governancePolicy: PelagoGovernancePolicy
  gitContext?: GitPushRepoContext | null
}): ShellBoundaryResult {
  const { command, cwd, scope, governancePolicy, gitContext } = input
  const trimmed = command.trim()
  const balanced = governancePolicy === 'balanced' && scope.actsForOwner === true
  if (!needsSingleApproval(trimmed, scope, cwd)) {
    const shortProg = commandReadings(trimmed)[0]?.commands[0]?.program
    return {
      boundary: null,
      boundaryDetail: { actionKind: 'workspace_work', ...(shortProg ? { target: shortProg } : {}) },
      matterScope: scope.actsForOwner === true ? { kind: 'work', key: 'work' } : null,
      ownerSaidSoRequest: null
    }
  }
  if (trimmed === '' || trimmed.length > MAX_MATTER_COMMAND_LENGTH) {
    return { boundary: 'unclear', boundaryDetail: { actionKind: 'unclear' }, matterScope: null, ownerSaidSoRequest: null }
  }
  const readings = commandReadings(trimmed)
  if (readings.length === 0) {
    return { boundary: 'unclear', boundaryDetail: { actionKind: 'unclear' }, matterScope: null, ownerSaidSoRequest: null }
  }
  for (const reading of readings) {
    const plain = reading.text.replace(/["'`^\\]/g, '')
    if (SECRET_CMD_RE.test(reading.text) || SECRET_CMD_RE.test(plain) || reachesProtectedPlace(reading.commands, scope, cwd)) {
      return { boundary: 'secret', boundaryDetail: { actionKind: 'secret_read' }, matterScope: null, ownerSaidSoRequest: null }
    }
    if (
      HIDDEN_EXEC_RE.test(reading.text) ||
      HIDDEN_EXEC_RE.test(plain) ||
      reading.commands.some(runsPipedCode)
    ) {
      return { boundary: 'unclear', boundaryDetail: { actionKind: 'unclear' }, matterScope: null, ownerSaidSoRequest: null }
    }
  }
  if (isWebPageRead(trimmed)) {
    const first = readings[0]!.commands
      .map((cmd) => classifySingleShellCommand(cmd, gitContext, scope.launchDirectory, cwd))
      .find((f) => f !== null)
    return {
      boundary: 'outward',
      ...(first?.target ? { boundaryTarget: first.target } : {}),
      boundaryDetail: first?.detail ?? { actionKind: 'web_send' },
      matterScope: scope.actsForOwner === true ? { kind: 'pages', key: 'pages' } : null,
      ownerSaidSoRequest: null
    }
  }
  const findings: ShellFinding[] = []
  let hasUnclassifiedRiskySegment = false
  for (const reading of readings) {
    for (const cmd of reading.commands) {
      const found = classifySingleShellCommand(cmd, gitContext, scope.launchDirectory, cwd)
      if (found) {
        findings.push(found)
      } else if (isUnclassifiedSegmentRisky(cmd, scope, cwd)) {
        hasUnclassifiedRiskySegment = true
      }
    }
    const plain = reading.text.replace(/["'`^\\]/g, '')
    if (findings.length === 0 && (INLINE_DELETE_RE.test(reading.text) || INLINE_DELETE_RE.test(plain))) {
      return { boundary: 'lasting_delete', boundaryDetail: { actionKind: 'lasting_delete' }, matterScope: null, ownerSaidSoRequest: null }
    }
    if (findings.length === 0 && (INLINE_NET_RE.test(reading.text) || INLINE_NET_RE.test(plain))) {
      return { boundary: 'outward', boundaryDetail: { actionKind: 'web_send' }, matterScope: null, ownerSaidSoRequest: null }
    }
  }
  if (findings.length === 0 || hasUnclassifiedRiskySegment) {
    return { boundary: 'unclear', boundaryDetail: { actionKind: 'unclear' }, matterScope: null, ownerSaidSoRequest: null }
  }
  const uniqueKeys = new Set(findings.map((f) => f.scopeKey ?? '__single__'))
  const uniqueBoundaries = new Set(findings.map((f) => f.boundary))
  const primary = findings[0]!
  const uniform = uniqueBoundaries.size === 1 && uniqueKeys.size === 1 && primary.scopeKey !== null
  const scopeKind =
    primary.boundary === 'outward' ||
    primary.boundary === 'lasting_delete' ||
    primary.boundary === 'system' ||
    primary.boundary === 'outside_folder' ||
    primary.boundary === 'outside_tool'
      ? primary.boundary
      : null
  return {
    boundary: uniqueBoundaries.size === 1 ? primary.boundary : 'unclear',
    ...(uniform && primary.target ? { boundaryTarget: primary.target } : {}),
    boundaryDetail: uniqueBoundaries.size === 1 ? primary.detail : { actionKind: 'unclear' },
    matterScope: balanced && uniform && scopeKind ? { kind: scopeKind, key: primary.scopeKey! } : null,
    ownerSaidSoRequest: balanced && uniform ? (primary.ownerRequest ?? null) : null
  }
}
