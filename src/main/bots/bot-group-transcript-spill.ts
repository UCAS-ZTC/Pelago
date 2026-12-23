// Lossless scrubbed Markdown transcript spill for long War Room member replies (trusted owner roots only).
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, readdir, unlink } from 'node:fs/promises'
import { join, posix, resolve } from 'node:path'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { writeFileDurable } from '../filesystem/durable-file-write'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  boundUtf8HeadTail,
  scrubDirectToolText
} from '../pelago-direct/pelago-direct-output-sanitizer'
import { assertNoSymlinkBetween } from '../pelago-direct/pelago-direct-path-primitives'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-vault-secrets'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { resolveBotGroupFolderPath } from './bot-group-files'
import type { BotGroupRuntime } from './bot-group-runtime'
import { isUntrustedRootPost } from './bot-group-turn-body'

export const TRANSCRIPT_SPILL_SUBDIR = 'synthesis-notes'
/** Proactively spill fan-out replies longer than this before 16k room slicing can discard content. */
export const TRANSCRIPT_SPILL_EARLY_THRESHOLD_CHARS = 4_500
/** Upper bound for one spilled transcript Markdown file on disk (512 KiB). */
export const MAX_TRANSCRIPT_SPILL_BYTES = 512 * 1024
/** Retention cap for spilled transcript files per channel (newest kept, older pruned safely). */
export const MAX_TRANSCRIPT_SPILL_FILES = 40

const VALID_SPILL_FILENAME = /^turn-[a-z0-9_-]{1,96}\.md$/
const VALID_SPILL_RELATIVE_PATH = /^synthesis-notes\/turn-[a-z0-9_-]{1,96}\.md$/

export type SpilledTranscriptRef = {
  relativePath: string
  fullPath: string
}

function sanitizeFilenameToken(raw: string, fallback: string, maxLen: number): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen)
  return cleaned || fallback
}

function sanitizeHeaderLabel(raw: string): string {
  return raw.replace(/[\r\n<>`#]+/g, ' ').trim().slice(0, 80) || 'Member'
}

export function buildTranscriptSpillFilename(
  turn: Pick<BotGroupTurn, 'botId' | 'operationId'>
): string {
  const botSlug = sanitizeFilenameToken(turn.botId, 'member', 24)
  const opSlug = sanitizeFilenameToken(turn.operationId, 'turn', 48)
  return `turn-${botSlug}-${opSlug}.md`
}

/**
 * Scrubs a clarification question snippet against active vault secrets before saving to SQLite/RPC.
 * Fails safe (returns undefined) if vault secret collection fails so raw secrets are never persisted.
 */
export async function scrubClarificationSnippet(raw: string | undefined): Promise<string | undefined> {
  const trimmed = raw?.trim()
  if (!trimmed) {
    return undefined
  }
  try {
    const vaultSecrets = await collectActiveModelFabricVaultSecrets()
    const scrubbed = scrubDirectToolText(trimmed, vaultSecrets).trim()
    return scrubbed ? scrubbed.slice(0, 320) : undefined
  } catch {
    return undefined
  }
}

/**
 * Writes the scrubbed full reply text to `<channelWorkspace>/synthesis-notes/turn-<bot>-<op>.md`
 * so War Room synthesis never loses details to inline prompt budgets or 16k room-history slicing.
 * Fails closed (returns null) for untrusted external roots, vault-read failures, or symlinked targets.
 */
export async function spillBotGroupReplyTranscript(
  groups: BotGroupRuntime,
  room: Pick<BotGroup, 'folder' | 'folderWorkspaceId'>,
  root: BotGroupMessage,
  turn: Pick<BotGroupTurn, 'botId' | 'botName' | 'operationId'>,
  fullReplyText: string
): Promise<SpilledTranscriptRef | null> {
  // SECURITY: Never write local spill files or disclose local paths for untrusted external roots.
  if (isUntrustedRootPost(root)) {
    return null
  }
  const trimmed = fullReplyText.trim()
  if (!trimmed) {
    return null
  }
  const groupRoot = await resolveBotGroupFolderPath(groups.runtime, room).catch(() => null)
  if (!groupRoot) {
    return null
  }

  // Fail closed BEFORE filesystem checks if vault secrets cannot be collected (prevents unscrubbed spill + narrows TOCTOU).
  let vaultSecrets: string[]
  try {
    vaultSecrets = await collectActiveModelFabricVaultSecrets()
  } catch {
    return null
  }
  const scrubbedBody = scrubDirectToolText(trimmed, vaultSecrets)
  const fileName = buildTranscriptSpillFilename(turn)
  const relativePath = posix.join(TRANSCRIPT_SPILL_SUBDIR, fileName)
  if (!VALID_SPILL_RELATIVE_PATH.test(relativePath)) {
    return null
  }
  const header = [
    `# ${sanitizeHeaderLabel(turn.botName)} — Full Reply Transcript`,
    '',
    `- Turn ID: \`${sanitizeFilenameToken(turn.operationId, 'turn', 80)}\``,
    `- Captured At: ${new Date().toISOString()}`,
    '',
    '---',
    '',
    ''
  ].join('\n')
  const bounded = boundUtf8HeadTail(`${header}${scrubbedBody}\n`, MAX_TRANSCRIPT_SPILL_BYTES)

  const notesDir = resolve(join(groupRoot, TRANSCRIPT_SPILL_SUBDIR))
  if (!isDescendantOrEqual(notesDir, groupRoot)) {
    return null
  }

  try {
    await assertNoSymlinkBetween(groupRoot, notesDir)
    await mkdir(windowsFsPath(notesDir), { recursive: true })
    const dirInfo = await lstat(windowsFsPath(notesDir))
    if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
      return null
    }
    const realNotesDir = resolve(await realpathAcrossWslDriveMount(windowsFsPath(notesDir)))
    if (!isDescendantOrEqual(realNotesDir, groupRoot)) {
      return null
    }

    const targetPath = resolve(join(realNotesDir, fileName))
    if (!isDescendantOrEqual(targetPath, realNotesDir)) {
      return null
    }
    try {
      const existing = await lstat(windowsFsPath(targetPath))
      if (existing.isSymbolicLink() || !existing.isFile()) {
        return null
      }
    } catch {
      // File does not exist yet — expected on first write.
    }

    // Re-verify confinement right before writing to minimize symlink/junction TOCTOU.
    await assertNoSymlinkBetween(groupRoot, realNotesDir)
    const tmpPath = resolve(join(realNotesDir, `.${fileName}.${randomUUID()}.tmp`))
    await writeFileDurable(windowsFsPath(tmpPath), windowsFsPath(targetPath), bounded.text, 0o600)
    await pruneOldSpillTranscripts(groupRoot, realNotesDir, fileName).catch(() => undefined)
    return {
      relativePath,
      fullPath: targetPath
    }
  } catch {
    return null
  }
}

/** Keeps at most `MAX_TRANSCRIPT_SPILL_FILES` newest spill files inside `realNotesDir` (symlink/TOCTOU-safe). */
async function pruneOldSpillTranscripts(
  groupRoot: string,
  realNotesDir: string,
  keepFileName: string
): Promise<void> {
  await assertNoSymlinkBetween(groupRoot, realNotesDir)
  const dirInfo = await lstat(windowsFsPath(realNotesDir))
  if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
    return
  }
  const verifiedNotesDir = resolve(await realpathAcrossWslDriveMount(windowsFsPath(realNotesDir)))
  if (!isDescendantOrEqual(verifiedNotesDir, groupRoot)) {
    return
  }
  const entries = await readdir(windowsFsPath(verifiedNotesDir), { withFileTypes: true })
  const candidates: { name: string; fullPath: string; mtimeMs: number }[] = []
  for (const entry of entries) {
    if (!VALID_SPILL_FILENAME.test(entry.name) || entry.isSymbolicLink()) {
      continue
    }
    const fullPath = resolve(join(verifiedNotesDir, entry.name))
    if (!isDescendantOrEqual(fullPath, verifiedNotesDir)) {
      continue
    }
    const st = await lstat(windowsFsPath(fullPath)).catch(() => null)
    if (!st || st.isSymbolicLink() || !st.isFile()) {
      continue
    }
    candidates.push({ name: entry.name, fullPath, mtimeMs: st.mtimeMs })
  }
  if (candidates.length <= MAX_TRANSCRIPT_SPILL_FILES) {
    return
  }
  candidates.sort((left, right) => right.mtimeMs - left.mtimeMs || left.name.localeCompare(right.name))
  const toDelete = candidates
    .slice(MAX_TRANSCRIPT_SPILL_FILES)
    .filter((item) => item.name !== keepFileName)
  for (const item of toDelete) {
    await assertNoSymlinkBetween(groupRoot, verifiedNotesDir)
    const dirCheck = await lstat(windowsFsPath(verifiedNotesDir)).catch(() => null)
    if (!dirCheck || dirCheck.isSymbolicLink() || !dirCheck.isDirectory()) {
      return
    }
    const curDir = await realpathAcrossWslDriveMount(windowsFsPath(verifiedNotesDir))
      .then(resolve)
      .catch(() => null)
    if (!curDir || !isDescendantOrEqual(curDir, groupRoot)) {
      return
    }
    const fileCheck = await lstat(windowsFsPath(item.fullPath)).catch(() => null)
    if (!fileCheck || fileCheck.isSymbolicLink() || !fileCheck.isFile()) {
      continue
    }
    await unlink(windowsFsPath(item.fullPath)).catch(() => undefined)
  }
}

/** Reads the scrubbed reply body (stripping the Markdown transcript header) using O_NOFOLLOW + fstat. */
export async function readSpillBodyText(fullPath: string, groupRoot?: string): Promise<string | null> {
  if (groupRoot) {
    const abs = resolve(fullPath)
    if (!isDescendantOrEqual(abs, groupRoot)) {
      return null
    }
    try {
      await assertNoSymlinkBetween(groupRoot, abs)
    } catch {
      return null
    }
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(windowsFsPath(fullPath), flags)
    const st = await handle.stat()
    if (!st.isFile() || st.size > MAX_TRANSCRIPT_SPILL_BYTES + 4_096) {
      return null
    }
    const raw = await handle.readFile({ encoding: 'utf8' })
    const sep = raw.indexOf('\n---\n\n')
    const body = (sep !== -1 ? raw.slice(sep + 6) : raw).trim()
    return body || null
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

/** Resolves an already-spilled relative path inside the canonical War Room folder safely (no symlinks). */
export async function resolveExistingSpillFullPath(
  groups: BotGroupRuntime,
  room: Pick<BotGroup, 'folder' | 'folderWorkspaceId'>,
  root: BotGroupMessage,
  relativePath: string | undefined
): Promise<string | null> {
  if (!relativePath || isUntrustedRootPost(root)) {
    return null
  }
  const normalized = relativePath.replace(/\\/g, '/')
  if (!VALID_SPILL_RELATIVE_PATH.test(normalized)) {
    return null
  }
  const groupRoot = await resolveBotGroupFolderPath(groups.runtime, room).catch(() => null)
  if (!groupRoot) {
    return null
  }
  const candidate = resolve(join(groupRoot, normalized))
  if (!isDescendantOrEqual(candidate, groupRoot)) {
    return null
  }
  try {
    await assertNoSymlinkBetween(groupRoot, candidate)
    const st = await lstat(windowsFsPath(candidate))
    if (st.isSymbolicLink() || !st.isFile()) {
      return null
    }
    const real = resolve(await realpathAcrossWslDriveMount(windowsFsPath(candidate)))
    return isDescendantOrEqual(real, groupRoot) ? real : null
  } catch {
    return null
  }
}
