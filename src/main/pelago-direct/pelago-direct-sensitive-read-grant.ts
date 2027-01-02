// Scoped Gate-1 approval store & sensitive/protected path assertions for Pelago Direct path sandboxing.
import { AsyncLocalStorage } from 'node:async_hooks'
import { isPelagoDataDirName } from '../../shared/app-lifecycle/pelago-data-places'
import { PathSandboxError, toDisplayRelPath } from './pelago-direct-path-primitives'
import { type DirectReadScope, isPlainReadableFile } from './pelago-direct-plain-read'
import {
  isSensitiveWorkspaceSecretPath,
  normalizeDirectPolicyPath
} from './pelago-direct-tool-registry'

const approvedSensitiveReadStore = new AsyncLocalStorage<ReadonlySet<string>>()
const ALWAYS_PROTECTED_PATH_SEGMENTS = new Set([
  '.git',
  '.husky',
  '.githooks',
  '.gitattributes',
  '.gitmodules'
])

function normalizeApprovalCandidate(raw: string): string {
  return normalizeDirectPolicyPath(raw).toLowerCase()
}

/** Runs an explicitly Gate-1/owner-approved sensitive read scoped strictly to exact canonical path(s). */
export function withApprovedSensitiveReadPath<T>(
  approvedPaths: string | readonly string[],
  fn: () => Promise<T>
): Promise<T> {
  const list = typeof approvedPaths === 'string' ? [approvedPaths] : approvedPaths
  const grants = new Set<string>()
  for (const p of list) {
    const norm = normalizeApprovalCandidate(p)
    if (norm) {
      grants.add(norm)
    }
  }
  return approvedSensitiveReadStore.run(grants, fn)
}

/** Checks whether the current async call holds an exact Gate-1 approval grant for any candidate path. */
export function isApprovedSensitiveReadPath(
  candidates: readonly (string | undefined)[]
): boolean {
  const grants = approvedSensitiveReadStore.getStore()
  if (!grants || grants.size === 0) {
    return false
  }
  for (const cand of candidates) {
    if (!cand) {
      continue
    }
    const norm = normalizeApprovalCandidate(cand)
    if (norm && grants.has(norm)) {
      return true
    }
  }
  return false
}

/** Enforces sensitive credential file refusal unless explicitly approved by Gate-1/owner. The last candidate
 *  is the real target: when the owner is known to be acting, an ordinary file in the employee's home or a
 *  shared company folder, or below a manager, is not a secret, whichever tool opens it. */
export function assertSensitiveReadAllowed(
  displayPath: string,
  candidates: readonly (string | undefined)[],
  options?: DirectReadScope & { approvedSensitiveRead?: boolean }
): void {
  if (!candidates.some((c) => Boolean(c) && isSensitiveWorkspaceSecretPath(c!))) {
    return
  }
  const realTarget = candidates.at(-1)
  if (options?.actsForOwner === true && realTarget && isPlainReadableFile(realTarget, options)) {
    return
  }
  if (options?.actsForOwner === false) {
    throw new PathSandboxError(
      `Refusing to read sensitive credential file "${displayPath}" on an external/untrusted trigger (blocked by security policy).`
    )
  }
  if (options?.approvedSensitiveRead !== true && !isApprovedSensitiveReadPath(candidates)) {
    throw new PathSandboxError(
      `Refusing to read sensitive credential file "${displayPath}" without explicit approval (blocked by security policy).`
    )
  }
}

/** Blocks coding tool writes/deletes into Pelago's data folders, `.git`, and git hook configuration directories. */
export function assertNotProtectedBotToolsPath(
  realRoot: string,
  resolved: string,
  realTarget: string
): void {
  for (const candidate of [resolved, realTarget]) {
    const relPosix = toDisplayRelPath(realRoot, candidate).toLowerCase()
    const segments = relPosix.split('/').filter(Boolean)
    const inDataDir = isPelagoDataDirName(segments[0] ?? '')
    if (
      inDataDir &&
      (segments.slice(1).join('/') === 'bot-tools.json' ||
        segments[1]?.startsWith('bot-tool-credentials') === true)
    ) {
      throw new PathSandboxError(
        'Cannot modify protected Pelago MCP tool configuration files from coding tools.'
      )
    }
    if (segments.some(isPelagoDataDirName)) {
      throw new PathSandboxError(
        'Cannot modify protected Pelago configuration files from coding tools.'
      )
    }
    if (segments.some((seg) => ALWAYS_PROTECTED_PATH_SEGMENTS.has(seg))) {
      throw new PathSandboxError(
        'Cannot modify protected git hook, git metadata, or git config files from coding tools.'
      )
    }
  }
}
