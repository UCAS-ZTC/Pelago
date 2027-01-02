// Symlink-safe O_NOFOLLOW bot-home file I/O, slug validation, DLP checks, and CAS diff helpers.
import { createHash, randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, rmdir, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  PELAGO_SUBORDINATE_SLUG_RE,
  type PelagoStagedArtifactDiff,
  type PelagoStagedArtifactKind
} from '../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import {
  isDescendantOrEqual,
  isENOENT
} from '../../filesystem/local-file-io/filesystem-path-containment'
import { readLocalFileBounded } from '../../filesystem/local-file-io/local-regular-file-read'
import { buildBoundedDirectDiff } from '../../pelago-direct/pelago-direct-file-io'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'
import { stagedSecretRefusedText } from './pelago-governance-refusal-copy'

const MAX_SUBORDINATE_FILE_BYTES = 256 * 1024
const NOFOLLOW_FLAG = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
const NONBLOCK_FLAG = typeof fsConstants.O_NONBLOCK === 'number' ? fsConstants.O_NONBLOCK : 0

export function sha256Utf8(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function validateSubordinateSlug(raw: string, kind: 'skill' | 'topic'): string {
  const trimmed = raw.trim()
  if (!PELAGO_SUBORDINATE_SLUG_RE.test(trimmed)) {
    throw new InvalidArgumentError(
      `Invalid ${kind} slug "${raw}": must match ^[a-z0-9][a-z0-9-_]{0,63}$ (no path traversal).`
    )
  }
  return trimmed
}

export function formatStagedWriteQueuedMessage(proposalId: string): string {
  return `Staged version written and queued for founder approval (proposalId=${proposalId}). It will take effect automatically upon approval.`
}

export async function resolveSafePathUnderHome(
  homeDir: string,
  relSegments: readonly string[]
): Promise<{ realHome: string; targetPath: string } | null> {
  const realHome = await realpath(homeDir).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (!realHome) {
    return null
  }
  let cursor = realHome
  for (let i = 0; i < relSegments.length; i += 1) {
    const seg = relSegments[i]!
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\')) {
      throw new InvalidArgumentError(`Unsafe path segment "${seg}".`)
    }
    cursor = join(cursor, seg)
    if (!isDescendantOrEqual(resolve(cursor), resolve(realHome))) {
      throw new InvalidArgumentError('Target path escapes subordinate bot home.')
    }
    const st = await lstat(cursor).catch((err: unknown) =>
      isENOENT(err) ? null : Promise.reject(err)
    )
    if (!st) {
      return i === relSegments.length - 1 ? { realHome, targetPath: cursor } : null
    }
    if (st.isSymbolicLink()) {
      throw new InvalidArgumentError(
        `Refusing symlink traversal inside subordinate home: ${relSegments.slice(0, i + 1).join('/')}`
      )
    }
    if (i < relSegments.length - 1 && !st.isDirectory()) {
      throw new InvalidArgumentError(
        `Expected directory inside subordinate home: ${relSegments.slice(0, i + 1).join('/')}`
      )
    }
  }
  return { realHome, targetPath: cursor }
}

/** O_NOFOLLOW, symlink-refusing, size-bounded UTF-8 reader confined to `homeDir`. */
export async function readBotHomeRegularFileSafe(
  homeDir: string,
  relSegments: readonly string[],
  maxBytes: number = MAX_SUBORDINATE_FILE_BYTES
): Promise<{ exists: boolean; text: string; sha256: string }> {
  const resolved = await resolveSafePathUnderHome(homeDir, relSegments)
  if (!resolved) {
    return { exists: false, text: '', sha256: sha256Utf8('') }
  }
  const st = await lstat(resolved.targetPath).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (!st) {
    return { exists: false, text: '', sha256: sha256Utf8('') }
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new InvalidArgumentError(
      `Refusing non-regular or symlink file inside subordinate home: ${relSegments.join('/')}`
    )
  }
  const fh = await open(resolved.targetPath, fsConstants.O_RDONLY | NOFOLLOW_FLAG | NONBLOCK_FLAG)
  try {
    const fstat = await fh.stat()
    if (!fstat.isFile()) {
      throw new InvalidArgumentError(
        `Refusing non-regular file inside subordinate home: ${relSegments.join('/')}`
      )
    }
    const buf = await readLocalFileBounded(fh, maxBytes, fstat.size)
    const text = buf.toString('utf8')
    return { exists: true, text, sha256: sha256Utf8(text) }
  } finally {
    await fh.close()
  }
}

/** Symlink-safe, O_NOFOLLOW atomic UTF-8 write inside `homeDir`. */
export async function writeBotHomeRegularFileSafe(
  homeDir: string,
  relSegments: readonly string[],
  content: string
): Promise<void> {
  await mkdir(homeDir, { recursive: true })
  const realHome = await realpath(homeDir)
  let cursor = realHome
  for (let i = 0; i < relSegments.length; i += 1) {
    const seg = relSegments[i]!
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\')) {
      throw new InvalidArgumentError(`Unsafe path segment "${seg}".`)
    }
    cursor = join(cursor, seg)
    if (!isDescendantOrEqual(resolve(cursor), resolve(realHome))) {
      throw new InvalidArgumentError('Target path escapes subordinate bot home.')
    }
    const isLast = i === relSegments.length - 1
    let st = await lstat(cursor).catch((err: unknown) =>
      isENOENT(err) ? null : Promise.reject(err)
    )
    if (!isLast) {
      if (!st) {
        await mkdir(cursor)
        st = await lstat(cursor)
      }
      if (st.isSymbolicLink() || !st.isDirectory()) {
        throw new InvalidArgumentError(
          `Refusing symlink or non-directory inside subordinate home: ${relSegments.slice(0, i + 1).join('/')}`
        )
      }
    } else if (st && (st.isSymbolicLink() || !st.isFile())) {
      throw new InvalidArgumentError(
        `Refusing write to symlink or non-regular file: ${relSegments.join('/')}`
      )
    }
  }
  const tmpPath = join(dirname(cursor), `.pelago-staged-${randomUUID()}.tmp`)
  const fh = await open(
    tmpPath,
    fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW_FLAG,
    0o600
  )
  try {
    await fh.writeFile(content, 'utf8')
  } finally {
    await fh.close()
  }
  try {
    await rename(tmpPath, cursor)
  } catch (err) {
    await unlink(tmpPath).catch(() => {})
    throw err
  }
}

export async function removeBotHomeRegularFileSafe(
  homeDir: string,
  relSegments: readonly string[]
): Promise<void> {
  const realHome = await realpath(homeDir).catch(() => null)
  if (!realHome) {
    return
  }
  let cursor = realHome
  for (const seg of relSegments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\')) {
      throw new InvalidArgumentError(`Unsafe path segment "${seg}".`)
    }
    cursor = join(cursor, seg)
    if (!isDescendantOrEqual(resolve(cursor), resolve(realHome))) {
      throw new InvalidArgumentError('Target path escapes subordinate bot home.')
    }
    const st = await lstat(cursor).catch((err: unknown) =>
      isENOENT(err) ? null : Promise.reject(err)
    )
    if (!st) {
      return
    }
    if (st.isSymbolicLink()) {
      throw new InvalidArgumentError(`Refusing unlink through symlink: ${relSegments.join('/')}`)
    }
  }
  await unlink(cursor).catch((err: unknown) => (isENOENT(err) ? undefined : Promise.reject(err)))
}

export async function removeEmptyBotHomeDirSafe(
  homeDir: string,
  relSegments: readonly string[]
): Promise<void> {
  const resolved = await resolveSafePathUnderHome(homeDir, relSegments)
  if (!resolved) {
    return
  }
  const st = await lstat(resolved.targetPath).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    return
  }
  await rmdir(resolved.targetPath).catch(() => {})
}

/** `text` as scrubbing leaves it when it holds no secret: only control characters go. */
export function blankControlChars(text: string): string {
  return text.replace(/\p{Cc}/gu, (ch) => (ch === '\n' || ch === '\t' || ch === '\r' ? ch : ' '))
}

/** Rejects secret-shaped tokens or active vault credentials before staging or writing. */
export async function assertNoSecretsInStagedWrite(
  content: string,
  targetLabel: string,
  vaultSecrets?: readonly string[]
): Promise<void> {
  const secrets =
    vaultSecrets ?? (await collectAllPelagoCredentialVaultSecrets().catch(() => []))
  const normalized = blankControlChars(content)
  if (scrubDirectToolText(normalized, secrets) !== normalized) {
    throw new InvalidArgumentError(stagedSecretRefusedText(targetLabel))
  }
}

function normalizeDiffLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

export function buildStagedWriteArtifactDiff(input: {
  artifactKind: PelagoStagedArtifactKind
  targetLabel: string
  beforeContent: string
  afterContent: string
  topicName?: string
  skillName?: string
  existedBefore?: boolean
}): PelagoStagedArtifactDiff {
  const baseSha256 = sha256Utf8(input.beforeContent)
  const afterSha256 = sha256Utf8(input.afterContent)
  const normalizedBefore = normalizeDiffLineEndings(input.beforeContent)
  const normalizedAfter = normalizeDiffLineEndings(input.afterContent)
  const diff = buildBoundedDirectDiff(
    input.targetLabel,
    input.targetLabel,
    normalizedBefore,
    normalizedAfter
  )
  let added = 0
  let removed = 0
  if (diff?.patch) {
    for (const line of diff.patch.split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) {
        added += 1
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        removed += 1
      }
    }
  }
  const diffSummary =
    baseSha256 === afterSha256
      ? `${input.targetLabel}: no content changes`
      : normalizedBefore === normalizedAfter
        ? `${input.targetLabel}: no content changes (line endings only)`
        : input.existedBefore === false
          ? `${input.targetLabel}: create (+${added} lines)`
          : `${input.targetLabel}: +${added} / -${removed} lines`
  return {
    artifactKind: input.artifactKind,
    targetLabel: input.targetLabel,
    beforeContent: input.beforeContent,
    afterContent: input.afterContent,
    baseSha256,
    afterSha256,
    diffSummary,
    ...(diff?.patch ? { diffPreview: diff.patch } : {}),
    ...(input.topicName ? { topicName: input.topicName } : {}),
    ...(input.skillName ? { skillName: input.skillName } : {}),
    ...(input.existedBefore !== undefined ? { existedBefore: input.existedBefore } : {})
  }
}

export function verifyStagedArtifactCas(
  liveContent: string,
  expectedBaseSha256: string,
  targetLabel: string
): void {
  const liveSha256 = sha256Utf8(liveContent)
  if (liveSha256.toLowerCase() === expectedBaseSha256.toLowerCase()) {
    return
  }
  throw new InvalidArgumentError(
    `CAS conflict activating staged write for ${targetLabel}: live content changed since staging (expected baseSha256=${expectedBaseSha256.slice(0, 12)}, live=${liveSha256.slice(0, 12)}). Re-inspect and stage a fresh update instead of clobbering.`
  )
}
