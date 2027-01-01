// Single shared classifier for ordinary work commands across Pelago Direct, Antigravity, and Codex.
import { existsSync } from 'node:fs'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { commandReadings, type CommandReading } from './pelago-direct-command-words'
import { onlyLooksWhereItIs } from './pelago-direct-where-am-i'
import { needsSingleApprovalForReadings } from './pelago-direct-matter-scope'
import { type PageServerVerdict, pageServerVerdict, projectOf } from './pelago-direct-page-server-verdict'
import { pathInFolders } from './pelago-direct-path-in-folders'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { findMatchedRoot } from './pelago-direct-python-fs-check'
import { isSymlinkFreeInsideRootSync } from './pelago-direct-python-zip-check'
import {
  inspectCommandScripts,
  verifyOrdinaryWorkScriptPins,
  writableScopeFolders,
  type OrdinaryWorkScriptPin
} from './pelago-direct-script-inspect'
import { hasTurnReadExternalContent } from './pelago-direct-turn-external-reads'

export { verifyOrdinaryWorkScriptPins, type OrdinaryWorkScriptPin }

export type OrdinaryWorkShellScope = DirectReadScope & {
  governancePolicy?: PelagoGovernancePolicy
  isCompanyEmployee: boolean
  isStructuredWorkerSession?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  sessionId?: string
  turnId?: string
  cwd?: string
  /** Optional per-call cache shared across policy/gate/pin lookup within one judgement (never cross-call). */
  ordinaryWorkCache?: Map<string, OrdinaryWorkShellAssessment>
}

export type OrdinaryWorkShellAssessment =
  | { status: 'ordinary'; pins: readonly OrdinaryWorkScriptPin[] }
  | { status: 'opaque'; reason: string; pins: readonly OrdinaryWorkScriptPin[] }
  | { status: 'sensitive'; reason: string }
  | { status: 'not_eligible' }

/** True when `cwd` (or `launchDirectory` when omitted) resolves inside an employee writable folder without symlinks. */
export function isWritableShellWorkingDir(
  cwd: string | undefined,
  scope: DirectReadScope
): boolean {
  if (!scope.launchDirectory) {
    return false
  }
  const writable = writableScopeFolders(scope)
  if (writable.length === 0) {
    return false
  }
  const resolved = pathInFolders(cwd ?? '.', scope.launchDirectory, writable)
  if (resolved === null) {
    return false
  }
  const matchedRoot = findMatchedRoot(resolved, writable)
  if (matchedRoot && existsSync(windowsFsPath(matchedRoot))) {
    const check = isSymlinkFreeInsideRootSync(matchedRoot, resolved)
    if (!check.ok || (check.stat != null && !check.stat.isDirectory())) {
      return false
    }
  }
  return true
}

const MAX_ORDINARY_COMMAND_LENGTH = 1200
const PELAGO_CLI_PROGS = new Set(['pelago', 'orca', 'orca-dev', 'orcad'])

function invokesPelagoCli(readings: readonly CommandReading[]): boolean {
  return readings.some(({ commands }) =>
    commands.some((cmd) => PELAGO_CLI_PROGS.has(cmd.program))
  )
}

/** A web server is judged by who can open its page and whose work it shows; null when other rules decide. */
function assessPageServer(server: PageServerVerdict | null, command: string): OrdinaryWorkShellAssessment | null {
  switch (server?.kind) {
    case 'own':
      return { status: 'ordinary', pins: [] }
    case 'ask':
    case 'write-again':
      return { status: 'sensitive', reason: 'page_server' }
    case 'runs-code':
      // PHP runs the pages themselves, which are the employee's own work.
      return /^php\b/i.test(command) ? { status: 'opaque', reason: 'page_server', pins: [] } : null
    default:
      return null
  }
}

/**
 * Classifies a `run_shell` command for ordinary-work execution in `balanced` mode.
 * Parses `commandReadings` once and inspects every referenced script/package.json/Makefile at most once.
 * Never relaxes strict (`approval`) mode, autonomous mode, non-owner turns, look-around mode,
 * or isolated workflow workers (`isStructuredWorkerSession`).
 */
export function assessOrdinaryWorkShellCommand(
  command: string,
  given: OrdinaryWorkShellScope
): OrdinaryWorkShellAssessment {
  let scope = given
  if (
    scope.governancePolicy !== 'balanced' ||
    scope.actsForOwner !== true ||
    scope.isCompanyEmployee !== true ||
    scope.isStructuredWorkerSession === true ||
    scope.readOnlyMode != null ||
    !scope.launchDirectory
  ) {
    return { status: 'not_eligible' }
  }
  const server = pageServerVerdict(command, scope.cwd, scope)
  const serverAnswer = assessPageServer(server, command.trim())
  if (serverAnswer) {
    return serverAnswer
  }
  const project = server?.kind === 'runs-code' ? projectOf(server.start, scope) : null
  if (project !== null) {
    // Its page is shown from the project it belongs to.
    scope = { ...scope, writableAllowedDirs: [...(scope.writableAllowedDirs ?? []), project] }
  }
  if (!isWritableShellWorkingDir(scope.cwd, scope)) {
    return { status: 'not_eligible' }
  }
  const trimmed = command.trim()
  if (!trimmed || trimmed.length > MAX_ORDINARY_COMMAND_LENGTH) {
    return { status: 'sensitive', reason: 'single_approval' }
  }
  const cacheKey = scope.ordinaryWorkCache ? `${trimmed}\0${scope.cwd ?? ''}` : null
  if (cacheKey) {
    const cached = scope.ordinaryWorkCache!.get(cacheKey)
    if (cached) {
      return cached
    }
  }
  const readings = commandReadings(trimmed)
  let assessment: OrdinaryWorkShellAssessment
  if (onlyLooksWhereItIs(trimmed)) {
    assessment = { status: 'ordinary', pins: [] }
  } else if (needsSingleApprovalForReadings(readings, scope, scope.cwd)) {
    assessment = { status: 'sensitive', reason: 'single_approval' }
  } else if (invokesPelagoCli(readings)) {
    assessment = { status: 'not_eligible' }
  } else {
    const inspected = inspectCommandScripts(trimmed, scope, scope.cwd, readings)
    assessment =
      inspected.status === 'sensitive'
        ? { status: 'sensitive', reason: inspected.reason }
        : inspected.status === 'opaque'
          ? { status: 'opaque', reason: inspected.reason, pins: inspected.pins }
          : { status: 'ordinary', pins: inspected.pins }
  }
  if (cacheKey) {
    scope.ordinaryWorkCache!.set(cacheKey, assessment)
  }
  return assessment
}

/**
 * Evaluates whether `command` passes directly without a sheet or chat prompt AND returns its SHA-256 script pins
 * in a single pass (avoiding duplicate disk reads within one judgement).
 */
export function evaluateOrdinaryWorkShellPass(
  command: string,
  scope: OrdinaryWorkShellScope
): { allowed: true; pins: readonly OrdinaryWorkScriptPin[] } | { allowed: false } {
  const result = assessOrdinaryWorkShellCommand(command, scope)
  if (result.status === 'ordinary') {
    return { allowed: true, pins: result.pins }
  }
  if (result.status === 'opaque' && !hasTurnReadExternalContent(scope.sessionId ?? '', scope.turnId)) {
    return { allowed: true, pins: result.pins }
  }
  return { allowed: false }
}

/** True when `command` may run directly without an approval sheet or chat prompt. */
export function isOrdinaryWorkShellCommand(
  command: string,
  scope: OrdinaryWorkShellScope
): boolean {
  return evaluateOrdinaryWorkShellPass(command, scope).allowed
}

/** Returns SHA-256 pins for every inspected script file that `command` would run without asking. */
export function ordinaryWorkScriptPinsForCommand(
  command: string,
  scope: OrdinaryWorkShellScope
): readonly OrdinaryWorkScriptPin[] {
  const res = evaluateOrdinaryWorkShellPass(command, scope)
  return res.allowed ? res.pins : []
}

/** Collects SHA-256 pins of readable scripts invoked by `command` (also used for post-approval TOCTOU pinning). */
export function collectCommandScriptPins(
  command: string,
  scope: DirectReadScope,
  cwd?: string
): readonly OrdinaryWorkScriptPin[] {
  const trimmed = command.trim()
  if (!trimmed || !scope.launchDirectory) {
    return []
  }
  return inspectCommandScripts(trimmed, scope, cwd).pins
}

/** True when a script or inline snippet invoked by `command` contains sensitive operations or escapes. */
export function hasSensitiveCommandScriptContent(
  command: string,
  scope: DirectReadScope,
  cwd?: string
): boolean {
  const trimmed = command.trim()
  if (!trimmed || !scope.launchDirectory) {
    return false
  }
  return inspectCommandScripts(trimmed, scope, cwd).status === 'sensitive'
}
