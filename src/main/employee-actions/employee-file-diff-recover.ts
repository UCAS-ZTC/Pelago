// Normalizes ACP/Codex file-change evidence and recovers verified pre-mutation file states.
import { isAbsolute, resolve } from 'node:path'
import { splitMoveMarker } from '../../shared/native-chat/tools/native-chat-edit-patch-files'
import type { RecoveredPreFileState } from '../bots/pelago-org/pelago-exec-snapshot-blobs'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { partsOf, type EmployeeActionResult } from './employee-action'
import {
  decodeStrictUtf8,
  encodeRecoveredText,
  irreversibleBefore,
  isAddOnlyUnifiedPatch,
  matchExpectedText,
  reverseUnifiedPatch,
  type LiveFileSample
} from './employee-file-patch-reverse'

export type FileEvidence =
  | { kind: 'acp_diff'; oldText: string | null | undefined; newText: string }
  | { kind: 'codex_add'; diff: string }
  | { kind: 'codex_update'; diff: string }
  | { kind: 'codex_delete'; diff: string }
  | { kind: 'codex_move_dest'; srcPath: string; diff: string }
  | { kind: 'codex_move_src'; destPath: string; diff: string }

export type NormalizedFileMutation = {
  rawPath: string
  tool: 'write_file' | 'delete_file'
  evidence?: FileEvidence
}

function pathKey(rawPath: string, launchDirectory: string): string {
  const abs = isAbsolute(rawPath)
    ? resolve(windowsFsPath(rawPath))
    : resolve(windowsFsPath(launchDirectory), rawPath)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

export function collectNormalizedFileMutations(
  result: EmployeeActionResult,
  launchDirectory: string
): NormalizedFileMutation[] {
  const deleteActionKeys = new Set<string>()
  for (const part of partsOf(result.action)) {
    if (part.kind === 'delete') {
      for (const path of part.paths) {
        deleteActionKeys.add(pathKey(path, launchDirectory))
      }
    }
  }
  const byKey = new Map<string, NormalizedFileMutation>()
  const addMutation = (mutation: NormalizedFileMutation): void => {
    const key = pathKey(mutation.rawPath, launchDirectory)
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, mutation)
      return
    }
    if (
      prev.evidence?.kind === 'acp_diff' &&
      mutation.evidence?.kind === 'acp_diff' &&
      prev.evidence.newText === mutation.evidence.oldText
    ) {
      byKey.set(key, {
        ...mutation,
        evidence: {
          kind: 'acp_diff',
          oldText: prev.evidence.oldText,
          newText: mutation.evidence.newText
        }
      })
      return
    }
    if (prev.evidence && mutation.evidence) {
      byKey.set(key, { rawPath: mutation.rawPath, tool: mutation.tool })
    }
  }

  for (const change of result.fileChanges ?? []) {
    if (change.kind === 'acp_diff') {
      const isDelete =
        change.newText === '' && deleteActionKeys.has(pathKey(change.path, launchDirectory))
      addMutation({
        rawPath: change.path,
        tool: isDelete ? 'delete_file' : 'write_file',
        evidence: { kind: 'acp_diff', oldText: change.oldText, newText: change.newText }
      })
      continue
    }
    if (change.changeKind === 'add') {
      addMutation({
        rawPath: change.path,
        tool: 'write_file',
        evidence: { kind: 'codex_add', diff: change.diff }
      })
    } else if (change.changeKind === 'delete') {
      addMutation({
        rawPath: change.path,
        tool: 'delete_file',
        evidence: { kind: 'codex_delete', diff: change.diff }
      })
    } else {
      const move = splitMoveMarker(change.diff)
      const dest = change.movePath || move.movedTo
      if (dest && pathKey(dest, launchDirectory) !== pathKey(change.path, launchDirectory)) {
        addMutation({
          rawPath: dest,
          tool: 'write_file',
          evidence: { kind: 'codex_move_dest', srcPath: change.path, diff: move.body }
        })
        addMutation({
          rawPath: change.path,
          tool: 'delete_file',
          evidence: { kind: 'codex_move_src', destPath: dest, diff: move.body }
        })
      } else {
        addMutation({
          rawPath: change.path,
          tool: 'write_file',
          evidence: { kind: 'codex_update', diff: move.body }
        })
      }
    }
  }

  for (const part of partsOf(result.action)) {
    if (part.kind !== 'write' && part.kind !== 'delete') {
      continue
    }
    for (const path of part.paths) {
      const key = pathKey(path, launchDirectory)
      if (!byKey.has(key)) {
        byKey.set(key, {
          rawPath: path,
          tool: part.kind === 'delete' ? 'delete_file' : 'write_file'
        })
      }
    }
  }
  return [...byKey.values()]
}

export function recoverFromAcpDiff(
  diff: { oldText: string | null | undefined; newText: string },
  live: LiveFileSample,
  isDelete: boolean,
  maxBytes: number
): RecoveredPreFileState {
  if (diff.oldText === null || diff.oldText === undefined) {
    if (live.kind === 'oversized') {
      return irreversibleBefore(false, live.byteLength, 'exceeds_max_bytes')
    }
    if (live.kind !== 'ok') {
      return irreversibleBefore(false, 0, 'diff_mismatch')
    }
    const decoded = decodeStrictUtf8(live.bytes)
    if (!decoded) {
      return irreversibleBefore(false, live.bytes.byteLength, 'not_text')
    }
    return matchExpectedText(decoded, diff.newText)
      ? { kind: 'missing' }
      : irreversibleBefore(false, live.bytes.byteLength, 'diff_mismatch')
  }
  if (isDelete && live.kind === 'missing' && diff.newText === '') {
    if (diff.oldText.includes('\0')) {
      return irreversibleBefore(true, 0, 'not_text')
    }
    const bytes = Buffer.from(diff.oldText, 'utf8')
    return bytes.byteLength > maxBytes
      ? irreversibleBefore(true, bytes.byteLength, 'exceeds_max_bytes')
      : { kind: 'bytes', bytes }
  }
  if (live.kind === 'oversized') {
    return irreversibleBefore(true, live.byteLength, 'exceeds_max_bytes')
  }
  if (live.kind !== 'ok') {
    return irreversibleBefore(true, 0, 'diff_mismatch')
  }
  const decoded = decodeStrictUtf8(live.bytes)
  if (!decoded) {
    return irreversibleBefore(true, live.bytes.byteLength, 'not_text')
  }
  const style = matchExpectedText(decoded, diff.newText)
  if (!style) {
    return irreversibleBefore(true, live.bytes.byteLength, 'diff_mismatch')
  }
  if (diff.oldText.includes('\0')) {
    return irreversibleBefore(true, live.bytes.byteLength, 'not_text')
  }
  const bytes = encodeRecoveredText(diff.oldText, style)
  return bytes.byteLength > maxBytes
    ? irreversibleBefore(true, bytes.byteLength, 'exceeds_max_bytes')
    : { kind: 'bytes', bytes }
}

export function recoverFromCodexAdd(
  diff: string,
  live: LiveFileSample,
  maxBytes: number
): RecoveredPreFileState {
  if (live.kind === 'oversized') {
    return irreversibleBefore(false, live.byteLength, 'exceeds_max_bytes')
  }
  if (live.kind !== 'ok') {
    return irreversibleBefore(false, 0, 'diff_mismatch')
  }
  const decoded = decodeStrictUtf8(live.bytes)
  if (!decoded) {
    return irreversibleBefore(false, live.bytes.byteLength, 'not_text')
  }
  if (matchExpectedText(decoded, diff)) {
    return { kind: 'missing' }
  }
  if (isAddOnlyUnifiedPatch(diff)) {
    const rev = reverseUnifiedPatch(live.bytes, diff, maxBytes)
    if (rev.kind === 'bytes' && rev.bytes.byteLength === 0) {
      return { kind: 'missing' }
    }
  }
  return irreversibleBefore(false, live.bytes.byteLength, 'diff_mismatch')
}

export function recoverFromCodexDelete(
  diff: string,
  live: LiveFileSample,
  maxBytes: number
): RecoveredPreFileState {
  if (live.kind !== 'missing') {
    return irreversibleBefore(true, live.kind === 'ok' ? live.bytes.byteLength : 0, 'diff_mismatch')
  }
  // Empty delete diff cannot distinguish a 0-byte text file from an omitted binary/large diff.
  if (diff.length === 0) {
    return irreversibleBefore(true, 0, 'not_seen_before')
  }
  if (diff.includes('\0')) {
    return irreversibleBefore(true, 0, 'not_text')
  }
  const bytes = Buffer.from(diff, 'utf8')
  return bytes.byteLength > maxBytes
    ? irreversibleBefore(true, bytes.byteLength, 'exceeds_max_bytes')
    : { kind: 'bytes', bytes }
}

export function recoverFromCodexUpdate(
  diff: string,
  live: LiveFileSample,
  maxBytes: number
): RecoveredPreFileState {
  if (live.kind === 'oversized') {
    return irreversibleBefore(true, live.byteLength, 'exceeds_max_bytes')
  }
  if (live.kind !== 'ok') {
    return irreversibleBefore(true, 0, 'diff_mismatch')
  }
  return reverseUnifiedPatch(live.bytes, diff, maxBytes)
}
