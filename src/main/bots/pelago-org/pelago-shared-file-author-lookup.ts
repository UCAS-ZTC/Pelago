// Authorship lookup across existing Pelago stores (file audits/snapshots, pelago-artifacts, delegations)
// and unoccupied sibling filename suggestion for shared-folder overwrite protection.
import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { clampUtf8TextPrefix } from '../../../shared/text/utf8-byte-limits'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import { decodeFileAuditSnapshots, sameNormalizedPath } from './pelago-employee-file-undo-types'
import type { SharedFileAuthorInfo } from './pelago-shared-file-overwrite-rules'

const MAX_LIVE_HASH_BYTES = 100 * 1024 * 1024
const ARTIFACT_PATH_KEYS = ['filePath', 'outputPath', 'path', 'deliverablePath', 'savedPath'] as const

export const UNKNOWN_SHARED_FILE_AUTHOR: SharedFileAuthorInfo = {
  botId: null,
  actorName: null,
  actorKind: 'unknown',
  writtenAt: null,
  delegationId: null,
  source: 'unknown'
}

function canonicalPathKey(absPath: string): string {
  const norm = resolve(windowsFsPath(absPath))
  return process.platform === 'win32' || process.platform === 'darwin' ? norm.toLowerCase() : norm
}

function lookupBotName(runtime: OrcaRuntimeService, botId: string | null | undefined): string | null {
  if (!botId || !runtime.bots?.enabled?.()) {
    return null
  }
  return runtime.bots.list().find((bot) => bot.id === botId)?.name ?? null
}

function splitBaseForSuffix(fileName: string): { stem: string; ext: string; startIndex: number } {
  const ext = extname(fileName)
  const rawStem = ext && fileName.length > ext.length ? fileName.slice(0, -ext.length) : fileName
  const numbered = /^(.*)-([2-9]|[1-9]\d{1,3})$/.exec(rawStem)
  if (numbered && numbered[1]) {
    return { stem: numbered[1], ext, startIndex: Number(numbered[2]) + 1 }
  }
  return { stem: rawStem, ext, startIndex: 2 }
}

/** Finds the first concrete sibling filename (`name-2.ext`, `name-3.ext`, ...) unoccupied on disk and unreserved in memory. */
export async function suggestFreeSiblingFileName(
  absPath: string,
  reservedPathKeys?: ReadonlySet<string>
): Promise<string> {
  const dir = dirname(absPath)
  const base = basename(absPath)
  const { stem: rawStem, ext, startIndex } = splitBaseForSuffix(base)
  const maxStemBytes = Math.max(16, 240 - Buffer.byteLength(ext, 'utf8'))
  const stem = clampUtf8TextPrefix(rawStem, maxStemBytes).trim() || 'file'
  for (let n = startIndex; n <= startIndex + 500; n += 1) {
    const candidate = `${stem}-${n}${ext}`
    const candidateAbs = join(dir, candidate)
    if (reservedPathKeys?.has(canonicalPathKey(candidateAbs))) {
      continue
    }
    const existing = await lstat(windowsFsPath(candidateAbs)).catch((err: unknown) =>
      isENOENT(err) ? null : 'unreadable'
    )
    if (existing === null) {
      return candidate
    }
  }
  return `${stem}-${Date.now()}${ext}`
}

export async function readLiveFileMeta(
  absPath: string
): Promise<{ exists: false } | { exists: true; sha256: string | null; mtimeMs: number }> {
  const fsPath = windowsFsPath(absPath)
  const info = await lstat(fsPath).catch((err: unknown) => (isENOENT(err) ? null : Promise.reject(err)))
  if (!info) {
    return { exists: false }
  }
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_LIVE_HASH_BYTES) {
    return { exists: true, sha256: null, mtimeMs: info.mtimeMs }
  }
  try {
    const bytes = await readFile(fsPath)
    return {
      exists: true,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      mtimeMs: info.mtimeMs
    }
  } catch {
    return { exists: true, sha256: null, mtimeMs: info.mtimeMs }
  }
}

export type AuditedAuthor = {
  author: SharedFileAuthorInfo | null
  modifiedOutOfBand: boolean
  /** Who left it as it was before somebody changed it whom no record names. */
  leftBy?: SharedFileAuthorInfo
}

function authorOfRecord(runtime: OrcaRuntimeService, record: PelagoGovernanceAuditRecord): SharedFileAuthorInfo {
  const botId = record.actorBotId ?? null
  return {
    botId,
    actorName: record.actorBotName ?? lookupBotName(runtime, botId),
    actorKind: record.actorKind === 'owner' ? 'owner' : botId ? 'bot' : 'unknown',
    writtenAt: record.createdAt,
    delegationId: record.delegationId ?? null,
    source: 'audit'
  }
}

/**
 * Whose content stands there. A change somebody only saw keeps the file theirs who had it before, though nobody can say
 * who made the change (`modifiedOutOfBand`); an undo gives it back to whoever wrote what was brought back.
 */
export function resolveAuthorFromAudits(
  runtime: OrcaRuntimeService,
  audits: readonly Awaited<ReturnType<OrcaRuntimeService['pelagoOrg']['listFileAudits']>>[number][],
  absPath: string,
  liveSha256: string | null
): AuditedAuthor {
  let sha256 = liveSha256
  let isBroughtBack = false
  let modifiedOutOfBand = false
  for (const record of audits) {
    // What an undo brought back may come from a change that was itself undone.
    if (record.rolledBackAt !== null && !isBroughtBack) {
      continue
    }
    const parsed = decodeFileAuditSnapshots(record)
    if (!parsed || !sameNormalizedPath(parsed.canonicalPath, absPath)) {
      continue
    }
    if (isBroughtBack && parsed.after.sha256 !== sha256) {
      continue
    }
    if (record.action === 'exec.file_delete' || parsed.after.op === 'delete') {
      return { author: null, modifiedOutOfBand }
    }
    // If live bytes no longer match the recorded post-write hash, do not misattribute out-of-band edits to the earlier author.
    if (parsed.after.sha256 && sha256 && parsed.after.sha256 !== sha256) {
      const left = parsed.after.isObserved || parsed.after.isUndo ? undefined : authorOfRecord(runtime, record)
      return { author: null, modifiedOutOfBand: true, ...(left ? { leftBy: left } : {}) }
    }
    if (parsed.after.isUndo) {
      isBroughtBack = true
      continue
    }
    if (parsed.after.isObserved) {
      sha256 = parsed.before.sha256
      modifiedOutOfBand = true
      continue
    }
    const author = authorOfRecord(runtime, record)
    return { author, modifiedOutOfBand, ...(modifiedOutOfBand ? { leftBy: author } : {}) }
  }
  return { author: null, modifiedOutOfBand }
}

/** True when every recorded change since the file was made is this employee's, and it is as they left it. What an undo
 *  of theirs brought back is as they left it too; then the undone changes are looked at as well, and have to be theirs. */
export function isSoleAuthor(
  audits: Parameters<typeof resolveAuthorFromAudits>[1],
  absPath: string,
  botId: string,
  liveSha256: string | null
): boolean {
  let isFirst = true
  let isAfterUndo = false
  let madeIt = false
  for (const record of audits) {
    const parsed = record.rolledBackAt === null || isAfterUndo ? decodeFileAuditSnapshots(record) : null
    if (!parsed || !sameNormalizedPath(parsed.canonicalPath, absPath)) {
      continue
    }
    if (parsed.after.op === 'delete') {
      break
    }
    if (record.actorBotId !== botId || (isFirst && (!liveSha256 || parsed.after.sha256 !== liveSha256))) {
      return false
    }
    if (isFirst) {
      isAfterUndo = parsed.after.isUndo === true
    }
    isFirst = false
    madeIt = !parsed.before.existed
  }
  return madeIt
}

export async function resolveAuthorFromArtifacts(
  runtime: OrcaRuntimeService,
  absPath: string
): Promise<SharedFileAuthorInfo | null> {
  if (!runtime.pelagoArtifacts?.list) {
    return null
  }
  const items = await runtime.pelagoArtifacts.list({ limit: 200 })
  for (const art of items) {
    const meta = art.metadata
    if (!meta || typeof meta !== 'object') {
      continue
    }
    const matched = ARTIFACT_PATH_KEYS.some((key) => {
      const value = meta[key]
      return typeof value === 'string' && value.trim().length > 0 && sameNormalizedPath(value, absPath)
    })
    if (!matched) {
      continue
    }
    const botId = art.producerBotId ?? null
    return {
      botId,
      actorName: lookupBotName(runtime, botId),
      actorKind: botId ? 'bot' : 'unknown',
      writtenAt: art.updatedAt ?? art.createdAt,
      delegationId: null,
      source: 'artifact'
    }
  }
  return null
}

export function resolveAuthorFromDelegations(
  runtime: OrcaRuntimeService,
  delegations: readonly PelagoDelegationRecord[],
  absPath: string
): SharedFileAuthorInfo | null {
  const sorted = [...delegations].sort((a, b) => (b.settledAt ?? b.updatedAt) - (a.settledAt ?? a.updatedAt))
  for (const del of sorted) {
    const parsed = parseDelegationDeliverables(del.resultJson)
    const hitDirect =
      parsed.deliverablePaths.some((p) => sameNormalizedPath(p, absPath)) ||
      (parsed.fullReportPath !== null && sameNormalizedPath(parsed.fullReportPath, absPath))
    const hitRevision =
      !hitDirect &&
      (del.revisionHistory ?? []).some((rev) => {
        const revParsed = parseDelegationDeliverables(rev.resultJson)
        return (
          revParsed.deliverablePaths.some((p) => sameNormalizedPath(p, absPath)) ||
          (revParsed.fullReportPath !== null && sameNormalizedPath(revParsed.fullReportPath, absPath))
        )
      })
    if (!hitDirect && !hitRevision) {
      continue
    }
    return {
      botId: del.assigneeBotId,
      actorName: lookupBotName(runtime, del.assigneeBotId),
      actorKind: 'bot',
      writtenAt: del.settledAt ?? del.updatedAt,
      delegationId: del.delegationId,
      source: 'delegation'
    }
  }
  return null
}

export function hydrateAuthorName(
  runtime: OrcaRuntimeService,
  author: SharedFileAuthorInfo | null | undefined
): SharedFileAuthorInfo | null {
  if (!author) {
    return null
  }
  return author.actorName || !author.botId
    ? author
    : { ...author, actorName: lookupBotName(runtime, author.botId) }
}
