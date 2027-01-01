// Brings back a folder that an employee deleted in this chat: every file of it, by the same steps as a single file.
import { lstat, realpath } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isDescendantOrEqual } from '../../filesystem/local-file-io/filesystem-path-containment'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { sameSession } from '../bot-turn-for'
import {
  decodeFileAuditSnapshots,
  type EmployeeFileUndoInput,
  type EmployeeFileUndoResult
} from './pelago-employee-file-undo-types'

const MAX_AUDITS = 5000
const MAX_NAMED_FAILURES = 5

/** Null when the path is no folder that was deleted here; then it is undone like any file. */
export async function undoDeletedFolder(
  runtime: OrcaRuntimeService,
  input: EmployeeFileUndoInput,
  undoFile: (input: EmployeeFileUndoInput) => Promise<EmployeeFileUndoResult>
): Promise<EmployeeFileUndoResult | null> {
  if (input.list || input.redo || input.steps !== undefined || /^[\\/]{2}|\0/.test(input.rawPath)) {
    return null
  }
  const home = windowsFsPath(input.launchDirectory)
  const folder = resolve(await realpath(home).catch(() => home), input.rawPath)
  const info = await lstat(windowsFsPath(folder)).catch(() => null)
  if (info && !info.isDirectory()) {
    return null
  }
  const audits = await runtime.pelagoOrg.listFileAudits(MAX_AUDITS).catch(() => [])
  const deleted = audits.flatMap((record) => {
    const found = record.rolledBackAt === null && record.actorBotId === input.botId ? decodeFileAuditSnapshots(record) : null
    const { op, isUndo, callId, sessionId } = found?.after ?? {}
    return found && op === 'delete' && isUndo !== true && callId && sessionId && sameSession(sessionId, input.sessionId) &&
      found.canonicalPath !== folder && isDescendantOrEqual(found.canonicalPath, folder)
      ? [{ path: found.canonicalPath, callId }]
      : []
  })
  // The newest delete is the one that is meant; an earlier one may have taken other files of the same names.
  const paths = [...new Set(deleted.filter(({ callId }) => callId === deleted[0]!.callId).map(({ path }) => path))]
  if (paths.length === 0) {
    return null
  }
  const failed: string[] = []
  for (const path of paths) {
    const { isError, text } = await undoFile({ ...input, rawPath: path, steps: 1 })
    if (isError) {
      failed.push(text)
    }
  }
  const restored = paths.length - failed.length
  const words = `Restored ${restored} of ${paths.length} file${paths.length === 1 ? '' : 's'} of the folder "${input.rawPath}" (exact original bytes).`
  return {
    isError: failed.length > 0,
    text: failed.length > 0 ? `${words} Not restored: ${failed.slice(0, MAX_NAMED_FAILURES).join(' ')}` : words
  }
}
