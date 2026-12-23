// Object-quarantined, non-mutating Git conflict pre-check (Git >= 2.38 `-z` with safe legacy fallback).
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { createLocalGitObjectQuarantine } from '../objects/local-git-object-quarantine'
import { runGitRaw } from './local-branch-merge-helpers'

const GIT_TIMEOUT_MS = 25_000

export async function detectNonMutatingMergeConflicts(
  repoPath: string,
  targetBranch: string,
  sourceBranch: string
): Promise<{ hasConflicts: boolean; conflictFiles: string[]; gitError?: string }> {
  const targetRef = `refs/heads/${targetBranch}`
  const sourceRef = `refs/heads/${sourceBranch}`
  const quarantine = createLocalGitObjectQuarantine(windowsFsPath(repoPath))
  const modern = await quarantine.run((env) =>
    runGitRaw(
      repoPath,
      ['merge-tree', '--write-tree', '--name-only', '-z', targetRef, sourceRef],
      GIT_TIMEOUT_MS,
      env
    )
  )
  if (modern.ok) {
    return { hasConflicts: false, conflictFiles: [] }
  }
  const combinedErr = `${modern.stderr}\n${modern.stdout}`
  const unsupportedModern =
    /unknown option|usage:\s*git merge-tree/i.test(combinedErr) && modern.exitCode !== 1

  if (!unsupportedModern) {
    if (modern.exitCode !== 1) {
      return {
        hasConflicts: false,
        conflictFiles: [],
        gitError: modern.stderr.trim() || `git merge-tree failed (exit ${modern.exitCode}).`
      }
    }
    const tokens = modern.stdout.split('\0')
    const files: string[] = []
    for (let i = 1; i < tokens.length; i += 1) {
      const entry = tokens[i] ?? ''
      if (entry === '') {
        break
      }
      if (!files.includes(entry)) {
        files.push(entry)
      }
    }
    if (files.length === 0) {
      const conflictLineRe = /^CONFLICT \([^)]+\): .+? in (.+)$/gm
      for (const m of combinedErr.matchAll(conflictLineRe)) {
        const p = m[1]?.trim()
        if (p && !files.includes(p)) {
          files.push(p)
        }
      }
    }
    return { hasConflicts: true, conflictFiles: files.slice(0, 40) }
  }

  const baseRes = await runGitRaw(repoPath, ['merge-base', targetRef, sourceRef])
  if (!baseRes.ok || !baseRes.stdout.trim()) {
    return {
      hasConflicts: false,
      conflictFiles: [],
      gitError: baseRes.stderr.trim() || 'Could not compute merge-base between branches.'
    }
  }
  const legacy = await runGitRaw(repoPath, ['merge-tree', baseRes.stdout.trim(), targetRef, sourceRef])
  if (!legacy.ok) {
    return {
      hasConflicts: false,
      conflictFiles: [],
      gitError: legacy.stderr.trim() || 'Legacy git merge-tree failed.'
    }
  }
  const hasConflictMarker =
    /^\+<<<<<<< /m.test(legacy.stdout) ||
    /^added in both$/m.test(legacy.stdout) ||
    /^removed in (local|remote)$/m.test(legacy.stdout)
  const legacyFiles: string[] = []
  if (hasConflictMarker) {
    for (const m of legacy.stdout.matchAll(
      /^(?:added in both|removed in (?:local|remote)|changed in both)\s*\r?\n\s+(?:base|our|their)\s+\d+\s+[0-9a-f]+\s+(.+)$/gm
    )) {
      const p = m[1]?.trim()
      if (p && !legacyFiles.includes(p)) {
        legacyFiles.push(p)
      }
    }
  }
  return { hasConflicts: hasConflictMarker, conflictFiles: legacyFiles.slice(0, 40) }
}
