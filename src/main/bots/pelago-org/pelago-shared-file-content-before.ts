// Whose a shared file was before a command changed it. That is asked only for what really changed, so the records are
// read afterwards and have to be taken back to the time of the command.
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { decodeFileAuditSnapshots } from './pelago-employee-file-undo-types'

export type SharedFileContentBefore = {
  sha256: string | null
  mtimeMs: number
  /** When the command was about to start. */
  at: number
}

export type ReadOnce = <T>(name: string, read: () => Promise<T>) => Promise<T>

/** For the questions about one command; a name always stands for the same reading. */
export function createReadOnce(): ReadOnce {
  const readings = new Map<string, Promise<unknown>>()
  return <T>(name: string, read: () => Promise<T>): Promise<T> => {
    const reading = readings.get(name) ?? read()
    readings.set(name, reading)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each name is read by one caller only.
    return reading as Promise<T>
  }
}

/** A record of an earlier change may be written a moment late: it counts when it speaks of the content that stood there. */
export function recordsBefore(
  records: readonly PelagoGovernanceAuditRecord[],
  { sha256, at }: SharedFileContentBefore
): PelagoGovernanceAuditRecord[] {
  return records
    .filter(
      (record) =>
        record.createdAt < at ||
        (sha256 !== null && decodeFileAuditSnapshots(record)?.after.sha256 === sha256)
    )
    .map((record) =>
      record.rolledBackAt !== null && record.rolledBackAt >= at ? { ...record, rolledBackAt: null } : record
    )
}
