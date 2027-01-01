// Shell command segment helpers and Task A `inspectCommandScripts` boundary adapter.
// Sensitive scripts never reuse `work` or owner-said-so; a single-script command scopes its matter approval by content SHA-256.
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail,
  PelagoBoundaryActionKind
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so-rules'
import { isCodeProgram, isShell, programName } from './pelago-direct-command-nesting'
import { programNeedsAnswer } from './pelago-direct-command-programs'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'
import { SINGLE_APPROVAL_WORDS, type MatterScope } from './pelago-direct-matter-scope'
import type { DirectReadScope } from './pelago-direct-plain-read'

export type InspectedCommandScript = {
  /** Script path or short display label for this command segment. */
  path?: string
  /** True when content inspection judged this script sensitive or unreadable. */
  sensitive: boolean
  /** Hex SHA-256 of script contents at inspection time; null/undefined when unreadable. */
  sha256?: string | null
  /** Optional boundary inferred from script contents (defaults to 'unclear'). */
  boundary?: PelagoApprovalBoundary
}

export type InspectCommandScriptsFn = (
  command: string,
  context: { scope: DirectReadScope; cwd?: string }
) => readonly InspectedCommandScript[] | null | undefined

export type ShellFinding = {
  boundary: PelagoApprovalBoundary
  detail: PelagoApprovalBoundaryDetail
  scopeKey: string | null
  target?: string
  ownerRequest?: OwnerSaidSoActionRequest | null
}

/** Several deletes in one command as one; the first of them alone when one does not say what it deletes. */
export function allDeletes(findings: readonly ShellFinding[]): ShellFinding {
  const parts = [...new Map(findings.map((f) => [f.scopeKey ?? '', f])).values()]
  const named = parts.flatMap((f) => (f.scopeKey && f.target && f.ownerRequest?.requiredDestinations ? [f.ownerRequest] : []))
  if (parts.length === 1 || named.length < parts.length) {
    return findings[0]!
  }
  const target = parts.map((f) => f.target).join(', ')
  return {
    boundary: 'lasting_delete',
    detail: { actionKind: 'lasting_delete', target },
    scopeKey: parts.map((f) => f.scopeKey).sort().join('|'),
    target,
    ownerRequest: {
      ...named[0]!,
      destination: target,
      destinationAliases: named.flatMap((request) => request.destinationAliases ?? []),
      requiredDestinations: named.flatMap((request) => request.requiredDestinations ?? [])
    }
  }
}

const SHA256_HEX_RE = /^[a-f0-9]{16,128}$/i

export function runsPipedCode(cmd: ShellCommand): boolean {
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

export function unwrapPythonModule(cmd: ShellCommand): ShellCommand | null {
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
export function isUnclassifiedSegmentRisky(
  cmd: ShellCommand,
  scope: DirectReadScope,
  cwd: string | undefined
): boolean {
  if (programNeedsAnswer(cmd, scope, cwd) || reachesProtectedPlace([cmd], scope, cwd)) {
    return true
  }
  const text = [cmd.program, ...cmd.args, ...cmd.values, ...cmd.code, ...cmd.targets].join(' ')
  const plain = text.replace(/["'`^\\]/g, '')
  return SINGLE_APPROVAL_WORDS.some((pattern) => pattern.test(text) || pattern.test(plain))
}

function actionKindForScriptBoundary(boundary: PelagoApprovalBoundary): PelagoBoundaryActionKind {
  switch (boundary) {
    case 'outward':
      return 'web_send'
    case 'lasting_delete':
      return 'lasting_delete'
    case 'outside_folder':
      return 'outside_folder_write'
    case 'outside_tool':
      return 'outside_tool'
    case 'system':
      return 'system_change'
    case 'secret':
      return 'secret_read'
    case 'skip_step':
      return 'skip_step'
    case 'unclear':
      return 'unclear'
  }
}

export function classifySensitiveScriptBoundary(input: {
  inspected: readonly InspectedCommandScript[]
  readings: readonly { commands: readonly ShellCommand[] }[]
  balanced: boolean
}): {
  boundary: PelagoApprovalBoundary
  boundaryTarget?: string
  boundaryDetail: PelagoApprovalBoundaryDetail
  matterScope: MatterScope | null
  ownerSaidSoRequest: null
} | null {
  const sensitive = input.inspected.filter((entry) => entry.sensitive)
  if (sensitive.length === 0) {
    return null
  }
  const isSingleScriptCommand =
    input.readings.length > 0 &&
    input.readings.every((reading) => reading.commands.length === 1) &&
    input.inspected.length === 1 &&
    sensitive.length === 1

  const only = isSingleScriptCommand ? sensitive[0]! : null
  const boundary: PelagoApprovalBoundary =
    only?.boundary ?? (sensitive.some((s) => s.boundary === 'secret') ? 'secret' : 'unclear')
  const rawSha = only?.sha256?.trim() ?? ''
  const validSha = SHA256_HEX_RE.test(rawSha) ? rawSha.toLowerCase() : null
  const target = only?.path?.trim() || undefined

  return {
    boundary,
    ...(target ? { boundaryTarget: target } : {}),
    boundaryDetail: {
      actionKind: actionKindForScriptBoundary(boundary),
      ...(target ? { target } : {})
    },
    matterScope:
      input.balanced && isSingleScriptCommand && validSha && boundary !== 'secret'
        ? { kind: 'script', key: `script:sha256:${validSha}` }
        : null,
    ownerSaidSoRequest: null
  }
}
