import { lstat, readdir, realpath } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createTwoFilesPatch } from 'diff'
import type { FolderSnapshotChangeEntry } from '../../../shared/rpc-contract/filesystem/folder-snapshot-params'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { expandSecretScrubVariants } from '../../pelago-direct/pelago-direct-vault-scrubber'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  FOLDER_SNAPSHOT_MAX_SINGLE_FILE_BYTES,
  hashRegularFile,
  isInsideRealRoot,
  readBoundedRegularFile,
  type SnapshotFileEntry
} from './folder-snapshot-fs'

export const FOLDER_SNAPSHOT_MAX_FILES = 2_000
export const FOLDER_SNAPSHOT_MAX_TOTAL_BYTES = 100 * 1024 * 1024
export const FOLDER_SNAPSHOT_MAX_DIFF_FILE_BYTES = 256 * 1024
const MAX_PATCH_CHARS = 24_000

export const FOLDER_SNAPSHOT_IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  '.venv',
  'venv',
  'out',
  'dist',
  'build',
  'target',
  '__pycache__',
  '.next',
  '.nuxt',
  '.cache',
  '.turbo',
  '.pytest_cache',
  '.mypy_cache'
])

export class FolderSnapshotCapError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FolderSnapshotCapError'
  }
}

const ENV_TEMPLATE_LEAVES = new Set(['.env.example', '.env.sample', '.env.template'])
const SENSITIVE_LEAF_EXT_RE = /\.(?:pem|key|p12|pfx|sqlite|sqlite3|sqlite-wal|sqlite-shm)$/i
const SENSITIVE_EXACT_LEAVES = new Set(['.npmrc', '.pypirc', '.netrc', '.git-credentials'])

export function isSensitiveSnapshotRelativePath(relPath: string): boolean {
  const segments = relPath.split(/[\\/]+/).filter(Boolean)
  const leaf = segments.at(-1)?.toLowerCase() ?? ''
  if (ENV_TEMPLATE_LEAVES.has(leaf)) {
    const parentPath = segments.slice(0, -1).join('/')
    return parentPath.length > 0 && hasSensitiveExternalRelativePath(parentPath)
  }
  if (
    leaf === '.env' ||
    leaf.startsWith('.env.') ||
    leaf.startsWith('bot-tool-credentials') ||
    SENSITIVE_EXACT_LEAVES.has(leaf) ||
    SENSITIVE_LEAF_EXT_RE.test(leaf)
  ) {
    return true
  }
  return hasSensitiveExternalRelativePath(relPath)
}

export async function scanRegularDirectoryFiles(
  rootReal: string,
  options?: { enforceCaps?: boolean; maxFiles?: number; maxTotalBytes?: number }
): Promise<{
  files: Record<string, SnapshotFileEntry>
  fileCount: number
  totalBytes: number
  skippedSymlinks: number
}> {
  const enforceCaps = options?.enforceCaps !== false
  const maxFiles = options?.maxFiles ?? FOLDER_SNAPSHOT_MAX_FILES
  const maxTotalBytes = options?.maxTotalBytes ?? FOLDER_SNAPSHOT_MAX_TOTAL_BYTES
  const files: Record<string, SnapshotFileEntry> = {}
  let fileCount = 0
  let totalBytes = 0
  let skippedSymlinks = 0

  const walk = async (absDir: string, relPrefix: string): Promise<void> => {
    const entries = await readdir(windowsFsPath(absDir), { withFileTypes: true })
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
      const absPath = join(absDir, entry.name)
      const st = await lstat(windowsFsPath(absPath)).catch(() => null)
      if (!st || st.isSymbolicLink()) {
        if (st?.isSymbolicLink()) {
          skippedSymlinks += 1
        }
        continue
      }
      if (st.isDirectory()) {
        if (FOLDER_SNAPSHOT_IGNORED_DIRS.has(entry.name)) {
          continue
        }
        const realSub = resolve(await realpath(windowsFsPath(absPath)))
        if (!isInsideRealRoot(rootReal, realSub)) {
          continue
        }
        await walk(absPath, relPath)
        continue
      }
      if (!st.isFile()) {
        continue
      }
      if (enforceCaps) {
        if (fileCount + 1 > maxFiles) {
          throw new FolderSnapshotCapError(
            `Folder snapshot exceeded the ${maxFiles}-file safety limit. Initialize Git or target a smaller folder.`
          )
        }
        if (st.size > FOLDER_SNAPSHOT_MAX_SINGLE_FILE_BYTES) {
          continue
        }
        if (totalBytes + st.size > maxTotalBytes) {
          throw new FolderSnapshotCapError(
            `Folder snapshot exceeded the ${Math.round(maxTotalBytes / (1024 * 1024))} MiB safety limit. Initialize Git or target a smaller folder.`
          )
        }
      }
      const hashed = await hashRegularFile(absPath, FOLDER_SNAPSHOT_MAX_SINGLE_FILE_BYTES, rootReal)
      if (!hashed) {
        continue
      }
      files[relPath] = hashed
      fileCount += 1
      totalBytes += hashed.size
    }
  }

  await walk(rootReal, '')
  return { files, fileCount, totalBytes, skippedSymlinks }
}

async function readUtf8TextForDiff(
  absPath: string,
  rootReal: string
): Promise<{ text: string | null; isBinary: boolean }> {
  const data = await readBoundedRegularFile(absPath, FOLDER_SNAPSHOT_MAX_DIFF_FILE_BYTES, rootReal)
  if (!data || data.buf.includes(0)) {
    return { text: null, isBinary: true }
  }
  return { text: data.buf.toString('utf8'), isBinary: false }
}

function scrubExactVaultSecretsFirst(text: string, secrets: readonly string[]): string {
  if (!text || secrets.length === 0) {
    return text
  }
  const ordered = [...new Set(secrets.filter((s) => s.length >= 6))].sort((a, b) => b.length - a.length)
  let out = text
  for (const secret of ordered) {
    if (out.includes(secret)) {
      out = out.replaceAll(secret, '[REDACTED]')
    }
  }
  return out
}

function buildUnifiedDiffWithPackage(args: {
  relPath: string
  beforeText: string | null
  afterText: string | null
  vaultSecrets: readonly string[]
}): { addedLines: number; removedLines: number; diffHunk: string } {
  const oldLabel = args.beforeText === null ? '/dev/null' : `a/${args.relPath}`
  const newLabel = args.afterText === null ? '/dev/null' : `b/${args.relPath}`
  const rawPatch = createTwoFilesPatch(
    oldLabel,
    newLabel,
    args.beforeText ?? '',
    args.afterText ?? '',
    '',
    '',
    { context: 3 }
  )
  const scrubbed = scrubDirectToolText(
    scrubExactVaultSecretsFirst(rawPatch, args.vaultSecrets),
    args.vaultSecrets
  )
  let addedLines = 0
  let removedLines = 0
  for (const line of scrubbed.split(/\r?\n/)) {
    if (line.startsWith('+') && !line.startsWith('+++')) {
      addedLines += 1
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      removedLines += 1
    }
  }
  const diffHunk =
    scrubbed.length > MAX_PATCH_CHARS
      ? `${scrubbed.slice(0, MAX_PATCH_CHARS)}\n...(diff truncated)`
      : scrubbed
  return { addedLines, removedLines, diffHunk }
}

export async function computeLiveFolderDiff(args: {
  baselineReal: string
  sourceReal: string
  baselineFiles: Record<string, SnapshotFileEntry>
  liveFiles: Record<string, SnapshotFileEntry>
  vaultSecrets: readonly string[]
  targetRelativePath?: string
}): Promise<{
  changes: FolderSnapshotChangeEntry[]
  addedCount: number
  modifiedCount: number
  deletedCount: number
  addedLines: number
  removedLines: number
}> {
  const expandedSecrets =
    args.vaultSecrets.length > 0 ? expandSecretScrubVariants(args.vaultSecrets) : []
  const normalizedTarget = args.targetRelativePath?.replaceAll('\\', '/').replace(/^\/+/, '')
  const allPaths = normalizedTarget
    ? [normalizedTarget].filter(
        (p) => Object.hasOwn(args.baselineFiles, p) || Object.hasOwn(args.liveFiles, p)
      )
    : [...new Set([...Object.keys(args.baselineFiles), ...Object.keys(args.liveFiles)])].sort()
  const changes: FolderSnapshotChangeEntry[] = []
  let addedCount = 0
  let modifiedCount = 0
  let deletedCount = 0
  let totalAddedLines = 0
  let totalRemovedLines = 0

  for (const relPath of allPaths) {
    const base = args.baselineFiles[relPath] ?? null
    const live = args.liveFiles[relPath] ?? null
    if (base && live && base.sha256 === live.sha256) {
      continue
    }
    const status = !base ? 'added' : !live ? 'deleted' : 'modified'
    if (status === 'added') {
      addedCount += 1
    } else if (status === 'deleted') {
      deletedCount += 1
    } else {
      modifiedCount += 1
    }
    const sensitive = isSensitiveSnapshotRelativePath(relPath)
    let addedLines = 0
    let removedLines = 0
    let isBinary = false
    let diffHunk: string | undefined
    let originalContent: string | undefined
    let modifiedContent: string | undefined
    let originalIsBinary: boolean | undefined
    let modifiedIsBinary: boolean | undefined

    if (sensitive) {
      diffHunk = `--- ${relPath}\n[diff masked for sensitive file]`
    } else {
      const before = base
        ? await readUtf8TextForDiff(join(args.baselineReal, relPath), args.baselineReal)
        : { text: null, isBinary: false }
      const after = live
        ? await readUtf8TextForDiff(join(args.sourceReal, relPath), args.sourceReal)
        : { text: null, isBinary: false }
      isBinary = before.isBinary || after.isBinary
      if (normalizedTarget) {
        originalIsBinary = before.isBinary
        modifiedIsBinary = after.isBinary
      }
      if (!isBinary) {
        const diffed = buildUnifiedDiffWithPackage({
          relPath,
          beforeText: before.text,
          afterText: after.text,
          vaultSecrets: expandedSecrets
        })
        addedLines = diffed.addedLines
        removedLines = diffed.removedLines
        diffHunk = diffed.diffHunk
        if (normalizedTarget) {
          originalContent = scrubDirectToolText(before.text ?? '', expandedSecrets)
          modifiedContent = scrubDirectToolText(after.text ?? '', expandedSecrets)
        }
      }
    }

    totalAddedLines += addedLines
    totalRemovedLines += removedLines
    changes.push({
      path: relPath,
      status,
      addedLines,
      removedLines,
      sensitive,
      ...(sensitive ? { redactedSensitive: true } : {}),
      isBinary,
      ...(diffHunk ? { diffHunk } : {}),
      ...(originalContent !== undefined ? { originalContent } : {}),
      ...(modifiedContent !== undefined ? { modifiedContent } : {}),
      ...(originalIsBinary !== undefined ? { originalIsBinary } : {}),
      ...(modifiedIsBinary !== undefined ? { modifiedIsBinary } : {})
    })
  }

  return {
    changes,
    addedCount,
    modifiedCount,
    deletedCount,
    addedLines: totalAddedLines,
    removedLines: totalRemovedLines
  }
}
