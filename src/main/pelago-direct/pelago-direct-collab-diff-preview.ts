// NUL-safe, secret-scrubbed unified diff preview builder for `code_branch_inspect`.
import { runGitSafe } from '../bots/pelago-org/pelago-code-delivery-git'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { hasSensitiveExternalRelativePath } from './pelago-direct-readonly-allowlist'

const MAX_DIFF_FILES = 24
const SAFE_REF_CONTROL_RE = /\p{Cc}/u

async function resolveSafeBaseCommit(
  worktreePath: string,
  baseCommitOrRef: string | undefined
): Promise<string | null> {
  const raw = (baseCommitOrRef ?? '').trim() || 'HEAD'
  if (raw.startsWith('-') || SAFE_REF_CONTROL_RE.test(raw)) {
    return null
  }
  const oid = await runGitSafe(worktreePath, [
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${raw}^{commit}`
  ]).catch(() => null)
  const trimmed = oid?.trim() ?? ''
  return /^[0-9a-f]{40}$/i.test(trimmed) ? trimmed : null
}

/**
 * Enumerates changed paths via NUL-delimited `--name-status -z` first, drops any path matching
 * `hasSensitiveExternalRelativePath` (both old & new names on rename/copy), and diffs ONLY vetted paths.
 */
export async function buildSafeUnifiedDiffPreview(
  worktreePath: string,
  baseCommitOrRef: string | undefined,
  maxChars: number,
  vaultSecrets: readonly string[]
): Promise<{ diffPreview: string; truncated: boolean }> {
  const baseOid = await resolveSafeBaseCommit(worktreePath, baseCommitOrRef)
  if (!baseOid) {
    return { diffPreview: '', truncated: false }
  }
  const nameStatusRaw =
    (await runGitSafe(worktreePath, [
      '-c',
      'diff.noprefix=false',
      '-c',
      'diff.mnemonicPrefix=false',
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      '-z',
      '--name-status',
      '-M',
      baseOid,
      '--'
    ]).catch(() => null)) ?? ''
  if (!nameStatusRaw) {
    return { diffPreview: '', truncated: false }
  }

  const tokens = nameStatusRaw.split('\0')
  const safePaths: string[] = []
  let redactedCount = 0
  let i = 0
  while (i < tokens.length) {
    const status = tokens[i]
    if (!status) {
      i += 1
      continue
    }
    const code = status[0]
    if (code === 'R' || code === 'C') {
      const oldPath = tokens[i + 1] ?? ''
      const newPath = tokens[i + 2] ?? ''
      i += 3
      if (!oldPath || !newPath) {
        continue
      }
      if (hasSensitiveExternalRelativePath(oldPath) || hasSensitiveExternalRelativePath(newPath)) {
        redactedCount += 1
      } else if (safePaths.length < MAX_DIFF_FILES) {
        safePaths.push(newPath)
      }
    } else {
      const filePath = tokens[i + 1] ?? ''
      i += 2
      if (!filePath) {
        continue
      }
      if (hasSensitiveExternalRelativePath(filePath)) {
        redactedCount += 1
      } else if (safePaths.length < MAX_DIFF_FILES) {
        safePaths.push(filePath)
      }
    }
  }

  const parts: string[] = []
  if (redactedCount > 0) {
    parts.push(`[Redacted ${redactedCount} sensitive file diff(s)]\n`)
  }
  if (safePaths.length > 0) {
    const rawDiff =
      (await runGitSafe(worktreePath, [
        '-c',
        'diff.noprefix=false',
        '-c',
        'diff.mnemonicPrefix=false',
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--unified=3',
        baseOid,
        '--',
        ...safePaths
      ]).catch(() => null)) ?? ''
    if (rawDiff.trim()) {
      parts.push(rawDiff)
    }
  }
  const scrubbed = scrubDirectToolText(parts.join(''), vaultSecrets)
  if (scrubbed.length <= maxChars) {
    return { diffPreview: scrubbed, truncated: false }
  }
  return {
    diffPreview: `${scrubbed.slice(0, Math.max(200, maxChars - 32)).trimEnd()}\n…[diff preview truncated]`,
    truncated: true
  }
}
