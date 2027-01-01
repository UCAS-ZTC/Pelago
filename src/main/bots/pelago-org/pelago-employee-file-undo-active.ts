// Which recorded changes of a file are in force. An undo takes changes out; bringing them back puts the same changes
// in again, so that the steps before them keep their places and the next undo goes back by one and not by two.
import type { ParsedFileAudit } from './pelago-employee-file-undo-types'
import { sameNormalizedPath } from './pelago-employee-file-undo-types'

const leavesSameFile = (a: ParsedFileAudit, b: ParsedFileAudit): boolean =>
  a.after.op === 'delete' || b.after.op === 'delete'
    ? a.after.op === b.after.op
    : typeof a.after.sha256 === 'string' && a.after.sha256 !== '' && a.after.sha256 === b.after.sha256

/** `newestFirst` holds every recorded change, also those undone; the answer keeps its order. */
export function changesInForce(newestFirst: readonly ParsedFileAudit[]): ParsedFileAudit[] {
  const byId = new Map(newestFirst.map((entry) => [entry.record.auditId, entry]))
  const inForce = new Set<string>()
  /** What each redo put in again: whatever takes the redo out takes these out with it. */
  const broughtBack = new Map<string, readonly string[]>()
  const takeOut = (id: string): void => {
    inForce.delete(id)
    broughtBack.get(id)?.forEach(takeOut)
    broughtBack.delete(id)
  }
  const undoneByEmployee = new Set(newestFirst.flatMap(({ after }) => (after.isUndo ? (after.undoOfAuditIds ?? []) : [])))

  for (let i = newestFirst.length - 1; i >= 0; i -= 1) {
    const entry = newestFirst[i]!
    const id = entry.record.auditId
    const undoes = entry.after.isUndo ? (entry.after.undoOfAuditIds ?? []) : []
    const undone = undoes.length === 1 ? byId.get(undoes[0]!) : undefined
    undoes.forEach(takeOut)
    if (undone?.after.isUndo === true) {
      const back = (undone.after.undoOfAuditIds ?? []).filter((one) => byId.has(one))
      const newestOfFile = newestFirst
        .slice(i + 1)
        .find((one) => (inForce.has(one.record.auditId) || back.includes(one.record.auditId)) &&
          sameNormalizedPath(one.canonicalPath, entry.canonicalPath))
      // Otherwise the redo brought back something else, such as the owner's own edit: then it is a change of its own.
      if (newestOfFile && back.includes(newestOfFile.record.auditId) && leavesSameFile(newestOfFile, entry)) {
        back.forEach((one) => inForce.add(one))
        broughtBack.set(id, back)
        continue
      }
    }
    // Taken back by the owner in the record of changes, not by an employee's undo.
    if (entry.record.rolledBackAt !== null && !undoneByEmployee.has(id)) {
      continue
    }
    inForce.add(id)
  }
  return newestFirst.filter(({ record }) => inForce.has(record.auditId))
}
