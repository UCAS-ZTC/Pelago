// Which requests one "approve this matter" answer may cover. Everything not recognized here is asked one by one.
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoMatterScopeKind
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { programNeedsAnswer } from './pelago-direct-command-programs'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { commandReadings, type CommandReading } from './pelago-direct-command-words'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { isPlainOwnHomeFile } from './pelago-direct-own-delete-parse'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { SINGLE_APPROVAL_WORDS } from './pelago-direct-single-approval-words'

export { SINGLE_APPROVAL_WORDS }

export type MatterScope = {
  kind: PelagoMatterScopeKind
  /** Two requests share an approval only when their keys are equal. */
  key: string
}

/** Files that define who the employee is; removing one is never routine. */
const EMPLOYEE_IDENTITY_FILE_RE = /(?:^|[\\/])(?:bot\.json|(?:soul|agents|claude|memory|user)\.md)$/i
/** What a person can still read on the card; a longer command stands alone. */
const MAX_MATTER_COMMAND_LENGTH = 1200

/** Evaluates `needsSingleApproval` on already-parsed command readings so callers avoid parsing twice. */
export function needsSingleApprovalForReadings(
  readings: readonly CommandReading[],
  scope: DirectReadScope = {},
  cwd?: string,
  folderExists?: (path: string) => boolean
): boolean {
  return (
    readings.length === 0 ||
    readings.some(({ commands, text }) => {
      // The shell drops these before it looks for the program: `r""m`, `r^m`.
      const plain = text.replace(/["'\x60^\\]/g, '')
      return (
        SINGLE_APPROVAL_WORDS.some((pattern) => pattern.test(text) || pattern.test(plain)) ||
        commands.some((cmd) => programNeedsAnswer(cmd, scope, cwd)) ||
        reachesProtectedPlace(commands, scope, cwd, folderExists)
      )
    })
  )
}

/** True when a command must be approved on its own even while the rest of the matter is approved. */
export function needsSingleApproval(
  command: string,
  scope: DirectReadScope = {},
  cwd?: string,
  folderExists?: (path: string) => boolean
): boolean {
  if (command.trim() === '' || command.length > MAX_MATTER_COMMAND_LENGTH) {
    return true
  }
  return needsSingleApprovalForReadings(commandReadings(command.trim()), scope, cwd, folderExists)
}

/** One operation of one tool server as it is configured now; another configuration is another matter. */
export function mcpMatterKey(
  meta: Pick<PelagoDirectMcpToolMeta, 'serverDigest' | 'serverName' | 'rawToolName'>
): string {
  return JSON.stringify(['tool', meta.serverDigest, meta.serverName, meta.rawToolName])
}

/** Deleting an ordinary file the employee may already overwrite, when its content is already saved for undo. */
export function isRestorablePlainDelete(input: {
  toolName: string
  governancePolicy: PelagoGovernancePolicy
  filePath: string | null
  snapshot: PelagoExecFileBeforeSnapshot | null
  scope: DirectReadScope
}): boolean {
  return (
    input.toolName === 'delete_file' &&
    input.governancePolicy === 'balanced' &&
    input.scope.actsForOwner === true &&
    input.filePath !== null &&
    Boolean(input.snapshot?.blobId) &&
    input.snapshot?.irreversible !== true &&
    !EMPLOYEE_IDENTITY_FILE_RE.test(input.filePath) &&
    isPlainOwnHomeFile(input.filePath, input.scope)
  )
}
