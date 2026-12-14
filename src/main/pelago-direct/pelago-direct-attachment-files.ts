// Session-scoped attachment store file allowlist collector for Pelago Direct `read_file` & `extract_grounded`.
import { lstat, realpath } from 'node:fs/promises'
import { join, normalize, relative } from 'node:path'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { isPathInsideOrEqual } from '../../shared/file-access/cross-platform-path'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  agentSessionAttachmentReferenceNames,
  agentSessionAttachmentReferences,
  parseAgentSessionAttachmentStorePath
} from '../native-chat/agent-session-attachments/agent-session-attachment-references'
import { getAgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { journalDomainDatabasePath } from '../native-chat/agent-session-journal/database/journal-host-database'
import SyncDatabase, { isSqliteAvailable } from '../sqlite/sync-database'
import { assertNoSymlinkBetween } from './pelago-direct-path-sandbox'

export type AttachmentUploadClaimChecker = (
  sessionId: string,
  uploadId: string
) => Promise<boolean> | boolean

export type SessionUploadClaimChecker = (uploadId: string) => Promise<boolean> | boolean

export function resolvePelagoDirectAttachmentStoreRoot(
  explicitRoot?: string | null
): string | null {
  const candidate = explicitRoot ?? getAgentSessionAttachmentStore()?.rootDir ?? null
  return candidate && candidate.trim().length > 0 ? candidate : null
}

/**
 * Verifies `(sessionId, uploadId)` ownership against the journal's `agent_session_attachment_claims`
 * table in read-only mode. Fails closed (`false`) if SQLite or the DB/table is unavailable.
 */
export function createJournalAttachmentClaimChecker(
  stateDirectory: string
): AttachmentUploadClaimChecker {
  const dbPath = journalDomainDatabasePath(stateDirectory)
  return (sessionId: string, uploadId: string): boolean => {
    if (!sessionId || !uploadId || !isSqliteAvailable()) {
      return false
    }
    let db: SyncDatabase | null = null
    try {
      db = new SyncDatabase(dbPath, { readonly: true, fileMustExist: true, timeout: 2_000 })
      const row = db
        .prepare(
          'SELECT 1 FROM agent_session_attachment_claims WHERE upload_id = ? AND session_id = ? LIMIT 1'
        )
        .get(uploadId, sessionId)
      return row !== undefined
    } catch {
      return false
    } finally {
      try {
        db?.close()
      } catch {
        // Ignore secondary close error.
      }
    }
  }
}

async function checkClaimed(
  checker: SessionUploadClaimChecker | undefined,
  uploadId: string
): Promise<boolean> {
  if (!checker || !uploadId) {
    return false
  }
  try {
    return Boolean(await checker(uploadId))
  } catch {
    return false
  }
}

function extractCandidatesForRoot(
  root: string,
  blocks: readonly NativeChatBlock[]
): { uploadId: string; name: string }[] {
  const syntheticBody: AgentJournalMessageItem = {
    kind: 'message',
    role: 'user',
    blocks: [...blocks]
  }
  const uploadIds = [...agentSessionAttachmentReferences(root, syntheticBody)]
  if (uploadIds.length === 0) {
    return []
  }
  return agentSessionAttachmentReferenceNames(root, syntheticBody, uploadIds)
}

/**
 * Collects exact canonical regular-file paths inside Pelago's `agent-session-attachments` store
 * claimed by this session. Fails closed when `actsForOwner === false` or `isUploadClaimed` is absent.
 */
export async function collectPelagoDirectSessionAttachmentFiles(input: {
  attachmentStoreRoot?: string | null
  blocks: readonly NativeChatBlock[]
  historyUserTexts?: readonly string[]
  actsForOwner?: boolean
  isUploadClaimed?: SessionUploadClaimChecker
}): Promise<string[]> {
  if (input.actsForOwner === false || !input.isUploadClaimed) {
    return []
  }
  const rawRoot = resolvePelagoDirectAttachmentStoreRoot(input.attachmentStoreRoot)
  if (!rawRoot) {
    return []
  }
  const realRoot = await realpath(rawRoot).catch(() => null)
  if (!realRoot) {
    return []
  }
  const textBlocks: NativeChatBlock[] = [
    ...input.blocks.filter((b) => b.type === 'text'),
    ...(input.historyUserTexts ?? []).map((text): NativeChatBlock => ({ type: 'text', text }))
  ]
  if (textBlocks.length === 0) {
    return []
  }

  const rootsToScan = rawRoot === realRoot ? [realRoot] : [rawRoot, realRoot]
  const seenKey = new Set<string>()
  const claimedCache = new Map<string, boolean>()
  const verifiedFiles: string[] = []

  for (const scanRoot of rootsToScan) {
    for (const ref of extractCandidatesForRoot(scanRoot, textBlocks)) {
      const dedupeKey = `${ref.uploadId}\0${ref.name}`
      if (seenKey.has(dedupeKey)) {
        continue
      }
      seenKey.add(dedupeKey)
      let claimed = claimedCache.get(ref.uploadId)
      if (claimed === undefined) {
        claimed = await checkClaimed(input.isUploadClaimed, ref.uploadId)
        claimedCache.set(ref.uploadId, claimed)
      }
      if (!claimed) {
        continue
      }
      const candidatePath = join(realRoot, ref.uploadId, ref.name)
      const parsedCand = parseAgentSessionAttachmentStorePath(realRoot, candidatePath)
      if (!parsedCand || parsedCand.uploadId !== ref.uploadId) {
        continue
      }
      const noSymlinks = await assertNoSymlinkBetween(realRoot, candidatePath)
        .then(() => true)
        .catch(() => false)
      if (!noSymlinks) {
        continue
      }
      const fileStat = await lstat(candidatePath).catch(() => null)
      if (!fileStat || fileStat.isSymbolicLink() || !fileStat.isFile()) {
        continue
      }
      const realFile = await realpath(candidatePath).catch(() => null)
      const parsedReal = realFile ? parseAgentSessionAttachmentStorePath(realRoot, realFile) : null
      if (
        !realFile ||
        !isDescendantOrEqual(realFile, realRoot) ||
        !parsedReal ||
        parsedReal.uploadId !== ref.uploadId
      ) {
        continue
      }
      verifiedFiles.push(realFile)
    }
  }
  return verifiedFiles
}

export type NonOwnerImageBoundaryRoots = {
  workspaceRaw: string
  workspaceReal: string
  attachRaw: string | null
  attachReal: string | null
}

async function hasNoSymlinkSegments(rootDir: string, targetPath: string): Promise<boolean> {
  const rel = relative(rootDir, targetPath)
  if (!rel || rel === '.') {
    return false
  }
  let cur = rootDir
  for (const seg of rel.split(/[\\/]+/).filter(Boolean)) {
    if (seg === '..') {
      return false
    }
    cur = join(cur, seg)
    const st = await lstat(cur)
    if (st.isSymbolicLink()) {
      return false
    }
  }
  return true
}

export async function resolveNonOwnerImageBoundaryRoots(
  launchDirectory: string,
  explicitAttachmentStoreRoot?: string | null
): Promise<NonOwnerImageBoundaryRoots> {
  const workspaceRaw = normalize(launchDirectory)
  const workspaceReal = await realpath(launchDirectory)
  const rawAttach = resolvePelagoDirectAttachmentStoreRoot(explicitAttachmentStoreRoot)
  const attachRaw = rawAttach ? normalize(rawAttach) : null
  const attachReal = attachRaw ? await realpath(attachRaw).catch(() => null) : null
  return { workspaceRaw, workspaceReal, attachRaw, attachReal }
}

/** Allows regular non-owner images inside `launchDirectory` OR claimed `agent-session-attachments/<uuid>/<file>`. */
export async function isInsideNonOwnerImageBoundary(
  candidate: string,
  roots: NonOwnerImageBoundaryRoots,
  requireRealOnly: boolean,
  isUploadClaimed?: SessionUploadClaimChecker
): Promise<boolean> {
  const inWsReal = isPathInsideOrEqual(roots.workspaceReal, candidate)
  const inWsRaw = !requireRealOnly && isPathInsideOrEqual(roots.workspaceRaw, candidate)
  if (inWsReal || inWsRaw) {
    const okReal = inWsReal && (await hasNoSymlinkSegments(roots.workspaceReal, candidate).catch(() => false))
    const okRaw = inWsRaw && (await hasNoSymlinkSegments(roots.workspaceRaw, candidate).catch(() => false))
    if (okReal || okRaw) {
      return true
    }
  }
  const parsedReal =
    roots.attachReal !== null && isPathInsideOrEqual(roots.attachReal, candidate)
      ? parseAgentSessionAttachmentStorePath(roots.attachReal, candidate)
      : null
  const parsedRaw =
    !requireRealOnly &&
    roots.attachRaw !== null &&
    isPathInsideOrEqual(roots.attachRaw, candidate)
      ? parseAgentSessionAttachmentStorePath(roots.attachRaw, candidate)
      : null
  const uploadId = parsedReal?.uploadId ?? parsedRaw?.uploadId ?? null
  if (!uploadId || !(await checkClaimed(isUploadClaimed, uploadId))) {
    return false
  }
  const okReal =
    parsedReal !== null &&
    roots.attachReal !== null &&
    (await hasNoSymlinkSegments(roots.attachReal, candidate).catch(() => false))
  const okRaw =
    parsedRaw !== null &&
    roots.attachRaw !== null &&
    (await hasNoSymlinkSegments(roots.attachRaw, candidate).catch(() => false))
  return okReal || okRaw
}
