// CLI flag parsing and list formatting helpers for delegation shared reference files.
import {
  PELAGO_DELEGATION_MAX_SHARED_FILES,
  type PelagoDelegationRecord
} from '../../shared/ztc-bots/pelago-delegation-contract'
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

/** Formats one row of `pelago bot delegation list`, including attached shared reference files when present. */
export function formatCliDelegationListRow(item: PelagoDelegationRecord): string {
  const base = `${item.delegationId} [${item.status}${item.autoCaptured ? ':auto' : ''}] ${item.title}  assignee=${item.assigneeBotId}${item.batchId ? ` batch=${item.batchId}` : ''}`
  if (!item.sharedFiles || item.sharedFiles.length === 0) {
    return base
  }
  const filesText = item.sharedFiles.map((file) => file.path).join(', ')
  return `${base}  files=${filesText}`
}

/** Appends any unattached referenced-file note to CLI dispatch/reject output. */
export function formatCliSkippedSharedFilesSuffix(item: PelagoDelegationRecord): string {
  if (!item.skippedSharedFiles || item.skippedSharedFiles.length === 0) {
    return ''
  }
  const list = item.skippedSharedFiles.map((s) => `${s.path} (${s.reason})`).join('; ')
  return ` Referenced file(s) not attached: ${list}.`
}
