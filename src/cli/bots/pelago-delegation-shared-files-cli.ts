// CLI flag parsing and list formatting helpers for delegation shared reference files.
import {
  PELAGO_DELEGATION_MAX_SHARED_FILES,
  type PelagoDelegationRecord
} from '../../shared/ztc-bots/pelago-delegation-contract'
import {
  delegationReportCorrection,
  delegationReportReplacement
} from '../../shared/ztc-bots/pelago-delegation-correction'
import { getOptionalStringFlag } from '../arguments/flags'
import { RuntimeClientError } from '../runtime/connection/types'

/** Parses `--files "<path1,path2>"` for `pelago bot dispatch`, enforcing the 5-file cap. */
export function parseDispatchSharedFilesFlag(
  flags: Parameters<typeof getOptionalStringFlag>[0]
): string[] | undefined {
  const raw = getOptionalStringFlag(flags, 'files')
  if (raw === undefined) {
    return undefined
  }
  const files = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (files.length === 0) {
    throw new RuntimeClientError('invalid_argument', '--files must contain at least one file path.')
  }
  if (files.length > PELAGO_DELEGATION_MAX_SHARED_FILES) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--files supports at most ${PELAGO_DELEGATION_MAX_SHARED_FILES} files.`
    )
  }
  return files
}

function formatCliElapsed(ms: number): string {
  const mins = Math.max(0, Math.floor(ms / 60_000))
  if (mins < 1) { return '<1m' }
  if (mins < 60) { return `${mins}m` }
  const hours = Math.floor(mins / 60)
  const rem = mins % 60
  return rem > 0 ? `${hours}h${rem}m` : `${hours}h`
}

/** Formats one row of `pelago bot delegation list`, including live progress, elapsed time, waiting target, and shared files. */
export function formatCliDelegationListRow(item: PelagoDelegationRecord): string {
  const lp = item.liveProgress
  const elapsed = formatCliElapsed(lp?.elapsedMs ?? Math.max(0, Date.now() - item.createdAt))
  const parts = [
    `${item.delegationId} [${item.status}${item.autoCaptured ? ':auto' : ''}] ${item.title}`,
    `assignee=${item.assigneeBotId}`,
    `elapsed=${elapsed}`
  ]
  const standing = delegationReportReplacement(item)
  if (standing) {
    parts.push(`${delegationReportCorrection(item) ? 'corrected ' : ''}report-version=${standing.version}`)
  }
  if (lp?.note && lp.source !== 'status') {
    parts.push(`now="${lp.note}"`)
  }
  if (lp?.waitingOnName || lp?.waitingOnKind === 'owner_answer' || lp?.waitingOnKind === 'resume') {
    parts.push(`waiting=${lp.waitingOnName ?? 'owner'}`)
  }
  if (item.batchId) {
    parts.push(`batch=${item.batchId}`)
  }
  if (item.sharedFiles && item.sharedFiles.length > 0) {
    parts.push(`files=${item.sharedFiles.map((file) => file.path).join(', ')}`)
  }
  return parts.join('  ')
}

/** Appends any unattached referenced-file note to CLI dispatch/reject output. */
export function formatCliSkippedSharedFilesSuffix(item: PelagoDelegationRecord): string {
  if (!item.skippedSharedFiles || item.skippedSharedFiles.length === 0) {
    return ''
  }
  const list = item.skippedSharedFiles.map((s) => `${s.path} (${s.reason})`).join('; ')
  return ` Referenced file(s) not attached: ${list}.`
}

export type ListedAgreement = { version: number; text: string; delegationIds: string[] }

export const formatCliAgreement = ({ version, text, delegationIds }: ListedAgreement): string =>
  `What holds now for ${delegationIds.join(', ')} (version ${version}):\n${text}`
