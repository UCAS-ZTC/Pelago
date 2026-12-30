// Words for what an employee on another engine (Antigravity, Codex) asked for or changed.
type Translate = (key: string, fallback: string) => string

export function otherEngineReason(reason: string, t: Translate): string | null {
  if (/^Changed without asking first \(irreversible\)$/i.test(reason)) {
    return t(
      'ztc.org.audit.reasonNotSeenBefore',
      'The employee changed this file without asking first, so its earlier content was not saved and it cannot be undone automatically.'
    )
  }
  if (/^Changed outside the employee folder \(irreversible\)$/i.test(reason)) {
    return t(
      'ztc.org.audit.reasonOutsideWorkspace',
      'This file is outside the employee folder, so it cannot be undone automatically.'
    )
  }
  if (/^Diff did not match the live file \(irreversible\)$/i.test(reason)) {
    return t(
      'ztc.org.audit.reasonDiffMismatch',
      'The recorded change does not match the current file, so it cannot be undone automatically.'
    )
  }
  if (/^Non-text file changed without asking first \(irreversible\)$/i.test(reason)) {
    return t(
      'ztc.org.audit.reasonNotText',
      'This is not a plain text file and was changed without asking first, so it cannot be undone automatically.'
    )
  }
  if (/^Backup snapshot could not be saved \(irreversible\)$/i.test(reason)) {
    return t(
      'ztc.org.audit.reasonBlobWriteFailed',
      'The earlier version could not be saved safely, so it cannot be undone automatically.'
    )
  }
  if (/^Pelago cannot tell for certain what this request does/i.test(reason)) {
    return t(
      'ztc.org.proposals.impactUnclear',
      'Pelago cannot tell for certain what this does, so it cannot undo it either.'
    )
  }
  if (/^This file is too large to back up; changing it cannot be undone\.$/i.test(reason)) {
    return t(
      'ztc.org.proposals.impactFileTooLargeNoUndo',
      'This file is too large to back up; changing it cannot be undone.'
    )
  }
  if (/^Could not save a backup before editing; this change cannot be undone\.$/i.test(reason)) {
    return t(
      'ztc.org.proposals.impactSnapshotFailedNoUndo',
      'Could not save a backup before editing; this change cannot be undone.'
    )
  }
  return null
}
