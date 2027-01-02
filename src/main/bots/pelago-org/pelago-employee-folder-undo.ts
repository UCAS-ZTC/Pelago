// Brings back a folder that an employee deleted in this chat: every file of it, by the same steps as a single file.
import { lstat, realpath } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import type { PelagoExecFileBeforeSnapshot } from '../../../shared/ztc-bots/pelago-governance-contract'
import { isDescendantOrEqual } from '../../filesystem/local-file-io/filesystem-path-containment'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { sameSession } from '../bot-turn-for'
import { tryLoadBeforeBytes } from './pelago-employee-file-undo-history'
import {
  decodeFileAuditSnapshots,
  formatUndoClockTime,
  type EmployeeFileUndoInput,
  type EmployeeFileUndoResult
} from './pelago-employee-file-undo-types'

const MAX_AUDITS = 5000
const MAX_NAMED_FAILURES = 5
const MAX_LISTED = 20

/** What an undo of the folder would bring back. */
async function listDeletedFolder(
  input: EmployeeFileUndoInput,
  folder: string,
  files: readonly { path: string; before: PelagoExecFileBeforeSnapshot; at: number }[]
): Promise<EmployeeFileUndoResult> {
  const nameOf = (path: string): string => relative(folder, path).replaceAll('\\', '/')
  const back: string[] = []
  const lost: string[] = []
  for (const { path, before } of files) {
    const { ok } = await tryLoadBeforeBytes(before)
    ;(ok ? back : lost).push(nameOf(path))
  }
  const some = (names: readonly string[]): string =>
    `${names.slice(0, MAX_LISTED).join(', ')}${names.length > MAX_LISTED ? ` and ${names.length - MAX_LISTED} more` : ''}`
  const how = input.invokedViaEmployeeCli
    ? `\`pelago bot doc undo --file "${input.rawPath}"\``
    : '`undo_file_change` with this path and without `list`'
  return {
    isError: false,
    text: [
      `The folder "${input.rawPath}" was deleted at ${formatUndoClockTime(files[0]!.at)}. ${back.length} of ${files.length} file${files.length === 1 ? '' : 's'} can come back, with their exact original bytes${back.length > 0 ? `: ${some(back)}.` : '.'}`,
      ...(lost.length > 0 ? [`No copy of: ${some(lost)}.`] : []),
      ...(back.length > 0 ? [`To bring them all back, use ${how}.`] : [])
    ].join(' ')
  }
}

/** Null when the path is no folder that was deleted here; then it is undone like any file. */
export async function undoDeletedFolder(
  runtime: OrcaRuntimeService,
  input: EmployeeFileUndoInput,
  undoFile: (input: EmployeeFileUndoInput) => Promise<EmployeeFileUndoResult>
): Promise<EmployeeFileUndoResult | null> {
  if (input.redo || input.steps !== undefined || /^[\\/]{2}|\0/.test(input.rawPath)) {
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
      ? [{ path: found.canonicalPath, callId, before: found.before, at: record.createdAt }]
      : []
  })
  // The newest delete is the one that is meant; an earlier one may have taken other files of the same names.
  const paths = [...new Set(deleted.filter(({ callId }) => callId === deleted[0]!.callId).map(({ path }) => path))]
  if (paths.length === 0) {
    return null
  }
  if (input.list) {
    return listDeletedFolder(input, folder, deleted.filter(({ path, callId }) => callId === deleted[0]!.callId && paths.includes(path)))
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
