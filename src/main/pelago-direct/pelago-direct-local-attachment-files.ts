// Safe local-owner `@<absPath>` non-image attachment allowlist collector for Pelago Direct.
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, normalize, resolve } from 'node:path'
import { isPathInsideOrEqual } from '../../shared/file-access/cross-platform-path'
import { isChatAttachmentStorePath } from '../../shared/native-chat/attachments/native-chat-text-attachment-references'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import { assertWindowsUsableEntryName } from '../filesystem/windows-entry-name'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

const MAX_LOCAL_OWNER_ATTACHED_FILES = 32
const MIXED_UNC_OR_DEVICE_RE = /^(?:[/\\]{2}|[/\\]\?\?[/\\])/
const UNSAFE_PATH_CHARS_RE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]/u
const WIN_ABS_DRIVE_RE = /^[A-Za-z]:[\\/]/
const FILE_MENTION_RE = /@"(?:\\"|[^"])*"|@'[^']*'|@[^\s]+/g
const TRAILING_PUNCT_RE = /[.,;:!?)\]}\uff0c\u3002\uff1b\uff1a\uff01\uff1f\uff09\u300b\u3011]+$/

const SENSITIVE_LOCAL_ATTACHMENT_NAMES = new Set([
  '.env',
  '.envrc',
  '.npmrc',
  '.netrc',
  '.pypirc',
  '.pgpass',
  '.gitconfig',
  '.aws',
  '.kube',
  '.docker',
  '.gnupg',
  '.history',
  'consolehost_history.txt',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  'credentials',
  'auth.json',
  'bot-tool-credentials.json',
  'orca-runtime.json'
])

const SENSITIVE_LOCAL_ATTACHMENT_EXTS = [
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.p8',
  '.ppk',
  '.kdbx',
  '.jks',
  '.keystore',
  '.sqlite',
  '.sqlite3',
  '.db'
]

function isSensitiveLocalAttachmentPath(filePath: string): boolean {
  const segments = filePath.split(/[\\/]+/).filter(Boolean)
  for (const seg of segments) {
    const lower = seg.toLowerCase()
    if (
      lower === '.git' ||
      lower === '.ssh' ||
      lower.startsWith('.env.') ||
      lower.startsWith('bot-tool-credentials') ||
      lower.startsWith('model-fabric-vault') ||
      lower.startsWith('pelago-secrets') ||
      lower.startsWith('runtime-auth') ||
      lower.endsWith('_history') ||
      lower.endsWith('_history.txt') ||
      SENSITIVE_LOCAL_ATTACHMENT_NAMES.has(lower) ||
      SENSITIVE_LOCAL_ATTACHMENT_EXTS.some((ext) => lower.endsWith(ext))
    ) {
      return true
    }
  }
  return false
}

function isSafeLocalAbsolutePath(candidate: string): boolean {
  if (
    !candidate ||
    candidate.length > 4096 ||
    candidate.includes('\0') ||
    UNSAFE_PATH_CHARS_RE.test(candidate) ||
    MIXED_UNC_OR_DEVICE_RE.test(candidate) ||
    !isAbsolute(candidate)
  ) {
    return false
  }
  const rawSegments = candidate.split(/[\\/]+/).filter(Boolean)
  if (rawSegments.includes('..')) {
    return false
  }
  if (process.platform === 'win32') {
    if (!WIN_ABS_DRIVE_RE.test(candidate) || candidate.slice(2).includes(':')) {
      return false
    }
    const driveRelSegments = candidate
      .slice(3)
      .split(/[\\/]+/)
      .filter(Boolean)
    try {
      for (const seg of driveRelSegments) {
        assertWindowsUsableEntryName(seg)
      }
    } catch {
      return false
    }
  }
  return true
}

function isInsideAttachmentStore(candidate: string, storeRoots: readonly string[]): boolean {
  if (isChatAttachmentStorePath(candidate)) {
    return true
  }
  const normalized = normalize(candidate)
  return storeRoots.some((root) => isPathInsideOrEqual(root, normalized))
}

function extractLocalMentionCandidates(blocks: readonly NativeChatBlock[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    if (block.type !== 'text' || !block.text) {
      continue
    }
    const text = block.text
    for (const match of text.matchAll(FILE_MENTION_RE)) {
      const token = match[0]
      if (token.length > 8192) {
        continue
      }
      const quoted = token[1] === '"' || token[1] === "'"
      const rawPath = quoted
        ? token[1] === '"'
          ? token.slice(2, -1).replace(/\\"/g, '"')
          : token.slice(2, -1)
        : token.slice(1)
      if (!rawPath) {
        continue
      }
      if (!seen.has(rawPath)) {
        seen.add(rawPath)
        out.push(rawPath)
      }
      if (!quoted) {
        const trimmed = rawPath.replace(TRAILING_PUNCT_RE, '')
        if (trimmed && trimmed !== rawPath && !seen.has(trimmed)) {
          seen.add(trimmed)
          out.push(trimmed)
        }
      }
    }
  }
  return out
}

/**
 * Collects canonical regular-file paths explicitly referenced via `@<absPath>` in local owner
 * user messages (`actsForOwner === true`). Excludes attachment-store paths (which strictly require
 * `isUploadClaimed`), symlinks, non-regular files, and sensitive credential/vault/db paths.
 */
export async function collectPelagoDirectLocalOwnerAttachmentFiles(input: {
  textBlocks: readonly NativeChatBlock[]
  actsForOwner?: boolean
  storeRoots: readonly string[]
}): Promise<string[]> {
  if (input.actsForOwner !== true || input.textBlocks.length === 0) {
    return []
  }
  const candidates = extractLocalMentionCandidates(input.textBlocks)
  if (candidates.length === 0) {
    return []
  }
  const verified: string[] = []
  const seenReal = new Set<string>()

  for (const rawCandidate of candidates) {
    if (verified.length >= MAX_LOCAL_OWNER_ATTACHED_FILES) {
      break
    }
    if (!isSafeLocalAbsolutePath(rawCandidate)) {
      continue
    }
    const absCandidate = resolve(windowsFsPath(rawCandidate))
    if (
      isInsideAttachmentStore(rawCandidate, input.storeRoots) ||
      isInsideAttachmentStore(absCandidate, input.storeRoots) ||
      isSensitiveLocalAttachmentPath(rawCandidate) ||
      isSensitiveLocalAttachmentPath(absCandidate)
    ) {
      continue
    }
    const fsCandidate = windowsFsPath(absCandidate)
    const preStat = await lstat(fsCandidate, { bigint: true }).catch(() => null)
    if (!preStat || preStat.isSymbolicLink() || !preStat.isFile()) {
      continue
    }
    const realFile = await realpath(fsCandidate).catch(() => null)
    if (!realFile) {
      continue
    }
    if (
      isInsideAttachmentStore(realFile, input.storeRoots) ||
      isSensitiveLocalAttachmentPath(realFile)
    ) {
      continue
    }
    const realStat = await lstat(realFile, { bigint: true }).catch(() => null)
    if (
      !realStat ||
      realStat.isSymbolicLink() ||
      !realStat.isFile() ||
      realStat.dev !== preStat.dev ||
      realStat.ino !== preStat.ino
    ) {
      continue
    }
    const dedupeKey = process.platform === 'win32' ? realFile.toLowerCase() : realFile
    if (seenReal.has(dedupeKey)) {
      continue
    }
    seenReal.add(dedupeKey)
    verified.push(realFile)
  }
  return verified
}
