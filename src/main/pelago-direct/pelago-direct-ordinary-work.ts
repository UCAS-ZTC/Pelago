// Single shared classifier for ordinary work commands across Pelago Direct, Antigravity, and Codex.
import { existsSync } from 'node:fs'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { commandReadings } from './pelago-direct-command-words'
import { needsSingleApproval } from './pelago-direct-matter-scope'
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

const PELAGO_CLI_PROGS = new Set(['pelago', 'orca', 'orca-dev', 'orcad'])

function invokesPelagoCli(command: string): boolean {
  return commandReadings(command).some(({ commands }) =>
    commands.some((cmd) => PELAGO_CLI_PROGS.has(cmd.program))
  )
}

/**
 * Classifies a `run_shell` command for ordinary-work execution in `balanced` mode.
 * Never relaxes strict (`approval`) mode, autonomous mode, non-owner turns, look-around mode,
 * or isolated workflow workers (`isStructuredWorkerSession`).
 */
export function assessOrdinaryWorkShellCommand(
  command: string,
  scope: OrdinaryWorkShellScope
): OrdinaryWorkShellAssessment {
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
  if (!isWritableShellWorkingDir(scope.cwd, scope)) {
    return { status: 'not_eligible' }
  }
  const trimmed = command.trim()
  if (!trimmed || needsSingleApproval(trimmed, scope, scope.cwd)) {
    return { status: 'sensitive', reason: 'single_approval' }
  }
  if (invokesPelagoCli(trimmed)) {
    return { status: 'not_eligible' }
  }
  const inspected = inspectCommandScripts(trimmed, scope, scope.cwd)
  if (inspected.status === 'sensitive') {
    return { status: 'sensitive', reason: inspected.reason }
  }
  if (inspected.status === 'opaque') {
    return { status: 'opaque', reason: inspected.reason, pins: inspected.pins }
  }
  return { status: 'ordinary', pins: inspected.pins }
}

/**
 * True when `command` may run directly without an approval sheet or chat prompt:
 * - Clean ordinary work always passes (even after external web/email reads in this turn).
 * - Opaque scripts (missing / >256 KB / binary / unresolved dynamic import) pass only when the
 *   current turn has NOT read external web or email content; after reading external content they ask.
 */
export function isOrdinaryWorkShellCommand(
  command: string,
  scope: OrdinaryWorkShellScope
): boolean {
  const result = assessOrdinaryWorkShellCommand(command, scope)
  if (result.status === 'ordinary') {
    return true
  }
  if (result.status === 'opaque') {
    return !hasTurnReadExternalContent(scope.sessionId ?? '', scope.turnId)
  }
  return false
}

/** Returns SHA-256 pins for every inspected script file that `command` would run without asking. */
export function ordinaryWorkScriptPinsForCommand(
  command: string,
  scope: OrdinaryWorkShellScope
): readonly OrdinaryWorkScriptPin[] {
  const result = assessOrdinaryWorkShellCommand(command, scope)
  if (result.status === 'ordinary') {
    return result.pins
  }
  if (result.status === 'opaque' && !hasTurnReadExternalContent(scope.sessionId ?? '', scope.turnId)) {
    return result.pins
  }
  return []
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
