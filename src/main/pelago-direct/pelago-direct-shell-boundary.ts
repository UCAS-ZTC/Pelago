// Host-only shell command boundary classifier (fail-closed on secret access, piped execution, or mixed/risky segments).
import { resolve } from 'node:path'
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so-rules'
import type { GitPushParseOptions } from './pelago-direct-boundary-git-delete'
import {
  parseDeleteCommandTarget,
  parseOutwardCommandTarget,
  parsePackageInstallTarget,
  parseSystemCommandTarget
} from './pelago-direct-boundary-targets'
import { meantPelagoCommands, showsWhatIsPrivate } from './pelago-cli-command-catalog'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import type { GitPushRepoContext } from './pelago-direct-git-push-context'
import { extractCdTargetDir, isCdCommand } from './pelago-direct-git-push-dir'
import { onlyTells } from './pelago-direct-program-classes'
import { needsSingleApproval, type MatterScope } from './pelago-direct-matter-scope'
import type { DirectReadScope } from './pelago-direct-plain-read'
import {
  allDeletes,
  classifySensitiveScriptBoundary,
  isUnclassifiedSegmentRisky,
  runsPipedCode,
  unwrapPythonModule,
  type InspectCommandScriptsFn,
  type InspectedCommandScript,
  type ShellFinding
} from './pelago-direct-shell-script-boundary'
import { INLINE_DELETE_RE, INLINE_NET_RE } from './pelago-direct-shell-boundary-words'
import { isWebPageRead } from './pelago-direct-web-page-read'

export type { InspectCommandScriptsFn, InspectedCommandScript }

export type ShellBoundaryResult = {
  boundary: PelagoApprovalBoundary | null
  boundaryTarget?: string
  boundaryDetail: PelagoApprovalBoundaryDetail
  matterScope: MatterScope | null
  ownerSaidSoRequest: OwnerSaidSoActionRequest | null
}

const MAX_MATTER_COMMAND_LENGTH = 1200
const SECRET_CMD_RE =
  /(?:^|[\s;&|("'`/\\{=])(?:printenv|cmdkey|get-credential|convertfrom-securestring|security|vault|op|pass|gpg|env)(?:\.(?:exe|cmd|bat|ps1))?(?=$|[\s;&|)"'`}])|(?:^|\s)env:(?=$|[\s;|)\\*])|\/proc\/[^\s/]+\/environ\b|\$env:\w*(?:api_?key|token|secret|passw(?:or)?d|credential)|\$\{?[A-Z0-9_]*(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?![A-Za-z])/i
const HIDDEN_EXEC_RE =
  /(?:^|[\s;&|("'`/\\{=])(?:eval|iex|invoke-expression|mshta|rundll32|regsvr32)(?:\.(?:exe|cmd|bat|ps1))?(?=$|[\s;&|)"'`}])|\b(?:powershell|pwsh)\b[^;&|\n]*\s[-/]e(?:c|n\w*)?\s|\bfrombase64string\b|\bbase64\b[^|\n]*\s(?:-d|--decode)\b/i
const PELAGO_CLI_PROGS = new Set(['pelago', 'orca', 'orca-dev', 'orcad'])

function classifySingleShellCommand(
  rawCmd: ShellCommand,
  gitContext: GitPushRepoContext | null | undefined,
  launchDirectory: string | undefined,
  cwd: string | undefined,
  gitOptions?: GitPushParseOptions
): ShellFinding | null {
  const candidates = [rawCmd, unwrapPythonModule(rawCmd)].filter((c): c is ShellCommand => c !== null)
  for (const cmd of onlyTells(rawCmd) ? [] : candidates) {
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
    const outward = parseOutwardCommandTarget(cmd, gitContext, launchDirectory, cwd, gitOptions)
    if (outward) {
      const boundary = outward.boundaryOverride ?? 'outward'
      const allowed = outward.ownerSaidSoAllowed !== false && boundary !== 'secret' && boundary !== 'unclear'
      return {
        boundary,
        detail: {
          actionKind: outward.actionKind,
          ...(outward.displayTarget ? { target: outward.displayTarget } : {}),
          ...(outward.detail ? { detail: outward.detail } : {}),
          ...(outward.gitPush?.branch ? { branch: outward.gitPush.branch } : {}),
          ...(outward.gitPush?.fileCount ? { fileCount: outward.gitPush.fileCount } : {})
        },
        scopeKey: outward.scopeDest ? `${boundary}:${outward.scopeDest}` : null,
        target: outward.displayTarget,
        ownerRequest: allowed
          ? {
              boundary,
              actionKind: outward.actionKind,
              ...(outward.ghSubAction ? { ghSubAction: outward.ghSubAction } : {}),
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
    if (PELAGO_CLI_PROGS.has(cmd.program) && showsWhatIsPrivate(cmd.args)) {
      return { boundary: 'unclear', detail: { actionKind: 'unclear' }, scopeKey: null, ownerRequest: null }
    }
    if (PELAGO_CLI_PROGS.has(cmd.program) && meantPelagoCommands(cmd.args) === null) {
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
  inspectCommandScripts?: InspectCommandScriptsFn
}): ShellBoundaryResult {
  const { command, cwd, scope, governancePolicy, gitContext, inspectCommandScripts } = input
  const trimmed = command.trim()
  const balanced = governancePolicy === 'balanced' && scope.actsForOwner === true
  const inspectedScripts = inspectCommandScripts?.(trimmed, { scope, cwd }) ?? []
  const hasSensitiveScript = inspectedScripts.some((entry) => entry.sensitive)
  if (!hasSensitiveScript && !needsSingleApproval(trimmed, scope, cwd)) {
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
  if (hasSensitiveScript) {
    const scriptResult = classifySensitiveScriptBoundary({ inspected: inspectedScripts, readings, balanced })
    if (scriptResult) {
      return scriptResult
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
    let effectiveCwd = cwd
    let cdUsed = false
    let cdAmbiguous = false
    for (let i = 0; i < reading.commands.length; i += 1) {
      const cmd = reading.commands[i]!
      if (isCdCommand(cmd)) {
        const nextBefore = reading.commands[i + 1]?.before ?? ''
        const cdTarget = extractCdTargetDir(cmd)
        if (cdTarget && nextBefore.endsWith('&&')) {
          const base = effectiveCwd?.trim()
            ? (scope.launchDirectory ? resolve(scope.launchDirectory, effectiveCwd.trim()) : effectiveCwd.trim())
            : (scope.launchDirectory ?? '.')
          effectiveCwd = resolve(base, cdTarget)
          cdUsed = true
        } else {
          cdAmbiguous = true
        }
        continue
      }
      const found = classifySingleShellCommand(cmd, gitContext, scope.launchDirectory, effectiveCwd, {
        scope,
        cdUsed,
        cdAmbiguous
      })
      if (found) {
        findings.push(found)
      } else if (isUnclassifiedSegmentRisky(cmd, scope, effectiveCwd)) {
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
  const uniqueBoundaries = new Set(findings.map((f) => f.boundary))
  // One question for the whole command, about everything it deletes.
  const primary = uniqueBoundaries.size === 1 && findings[0]!.boundary === 'lasting_delete' ? allDeletes(findings) : findings[0]!
  const uniqueKeys = new Set(primary === findings[0] ? findings.map((f) => f.scopeKey ?? '__single__') : [primary.scopeKey ?? '__single__'])
  const uniform = uniqueBoundaries.size === 1 && uniqueKeys.size === 1 && primary.scopeKey !== null
  const scopeKind =
    primary.boundary === 'outward' ||
    primary.boundary === 'lasting_delete' ||
    primary.boundary === 'system' ||
    primary.boundary === 'outside_folder' ||
    primary.boundary === 'outside_tool'
      ? primary.boundary
      : null
  const uniqueTargets = new Set(primary === findings[0] ? findings.map((f) => f.target ?? '') : [primary.target])
  const target =
    (uniform || (uniqueBoundaries.size === 1 && uniqueTargets.size === 1)) && primary.target
      ? primary.target
      : undefined
  return {
    boundary: uniqueBoundaries.size === 1 ? primary.boundary : 'unclear',
    ...(target ? { boundaryTarget: target } : {}),
    boundaryDetail: uniqueBoundaries.size === 1 ? primary.detail : { actionKind: 'unclear' },
    matterScope: balanced && uniform && scopeKind ? { kind: scopeKind, key: primary.scopeKey! } : null,
    ownerSaidSoRequest: balanced && uniform ? (primary.ownerRequest ?? null) : null
  }
}
