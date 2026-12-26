// Sandboxed `file` reference provider with O_NOFOLLOW, realpath root containment, and sensitive-path guard.
import { open, readdir, realpath, stat } from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import type { PelagoReferenceCandidate } from '../../shared/references/pelago-reference-contracts'
import {
  formatPelagoFileReferenceUri,
  splitPelagoFileReferenceId
} from '../../shared/references/pelago-reference-uri'
import { isSensitiveWorkspaceSecretPath } from '../pelago-direct/pelago-direct-tool-registry'
import { isNonOwnerReferenceCaller } from './pelago-reference-access'
import {
  clipReferenceText,
  rankPelagoReferenceCandidates,
  scorePelagoReferenceMatch,
  type PelagoReferenceAccessContext,
  type PelagoReferenceProvider
} from './pelago-reference-registry'
import type { PelagoReferenceDataSources } from './pelago-reference-providers-types'

const MAX_FULL_FILE_BYTES = 64 * 1024
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'out', '.next', '.turbo', 'target'])

function isPathInsideRoot(candidateRealPath: string, rootRealPath: string): boolean {
  const rel = relative(rootRealPath, candidateRealPath)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function listTopWorkspaceFiles(rootPath: string, limit: number): Promise<string[]> {
  const results: string[] = []
  const queue: { dir: string; prefix: string; depth: number }[] = [
    { dir: rootPath, prefix: '', depth: 0 }
  ]
  while (queue.length > 0 && results.length < limit) {
    const next = queue.shift()!
    let entries
    try {
      entries = await readdir(next.dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (results.length >= limit) {
        break
      }
      const rel = next.prefix ? `${next.prefix}/${entry.name}` : entry.name
      if (isSensitiveWorkspaceSecretPath(rel)) {
        continue
      }
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name) && next.depth < 2) {
          queue.push({ dir: resolve(next.dir, entry.name), prefix: rel, depth: next.depth + 1 })
        }
      } else if (entry.isFile()) {
        results.push(rel)
      }
    }
  }
  return results
}

async function resolveWorkspacePathForFile(
  workspaceId: string,
  sources: PelagoReferenceDataSources,
  ctx: PelagoReferenceAccessContext
): Promise<{ rootPath: string; workspaceName: string } | null> {
  const worktrees = sources.listWorktrees ? await sources.listWorktrees() : []
  const matched = worktrees.find((w) => w.id === workspaceId)
  if (matched) {
    return { rootPath: matched.path, workspaceName: matched.name }
  }
  if ((workspaceId === 'current' || workspaceId === ctx.workspaceId) && ctx.launchDirectory) {
    return { rootPath: ctx.launchDirectory, workspaceName: workspaceId }
  }
  return null
}

async function readFileSandboxed(
  rootPath: string,
  relPath: string,
  allowedRoots?: readonly string[]
): Promise<
  | { ok: true; text: string; bytes: number; truncated: boolean }
  | { ok: false; denied: boolean; reason: string }
> {
  if (!relPath || isSensitiveWorkspaceSecretPath(relPath)) {
    return {
      ok: false,
      denied: true,
      reason: 'Access denied: sensitive credential or secret file cannot be expanded.'
    }
  }
  const realRoot = await realpath(rootPath).catch(() => null)
  if (!realRoot) {
    return { ok: false, denied: false, reason: 'Workspace directory is unavailable.' }
  }
  const authorizedRoots =
    allowedRoots !== undefined
      ? (await Promise.all(allowedRoots.map((r) => realpath(r).catch(() => null)))).filter(
          (r): r is string => Boolean(r)
        )
      : [realRoot]
  if (authorizedRoots.length === 0 || !authorizedRoots.some((authRoot) => isPathInsideRoot(realRoot, authRoot))) {
    return {
      ok: false,
      denied: true,
      reason: 'Access denied: workspace is outside the authorized roots for this session.'
    }
  }
  const candidate = resolve(realRoot, relPath)
  const realTarget = await realpath(candidate).catch(() => null)
  if (!realTarget) {
    return { ok: false, denied: false, reason: 'File does not exist.' }
  }
  if (!isPathInsideRoot(realTarget, realRoot)) {
    return {
      ok: false,
      denied: true,
      reason: 'Access denied: symlink or path resolves outside the authorized workspace.'
    }
  }
  const canonicalRel = relative(realRoot, realTarget).replace(/\\/g, '/')
  if (!canonicalRel || isSensitiveWorkspaceSecretPath(canonicalRel)) {
    return {
      ok: false,
      denied: true,
      reason: 'Access denied: resolved symlink or path targets a sensitive credential or secret file.'
    }
  }
  const st = await stat(realTarget).catch(() => null)
  if (!st || !st.isFile()) {
    return { ok: false, denied: false, reason: 'Target is not a readable regular file.' }
  }
  const flags =
    fsConstants.O_RDONLY | (typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0)
  const handle = await open(realTarget, flags).catch(() => null)
  if (!handle) {
    return {
      ok: false,
      denied: true,
      reason: 'Access denied: could not safely open file (symlink blocked).'
    }
  }
  try {
    const toRead = Math.min(st.size, MAX_FULL_FILE_BYTES)
    const buf = Buffer.alloc(toRead)
    const { bytesRead } = await handle.read(buf, 0, toRead, 0)
    return {
      ok: true,
      text: buf.subarray(0, bytesRead).toString('utf8'),
      bytes: st.size,
      truncated: st.size > MAX_FULL_FILE_BYTES
    }
  } finally {
    await handle.close().catch(() => {})
  }
}

export function createFileReferenceProvider(
  sources: PelagoReferenceDataSources
): PelagoReferenceProvider {
  return {
    kind: 'file',
    async search({ query, limit }, ctx) {
      const worktrees = sources.listWorktrees ? await sources.listWorktrees() : []
      const effectiveRoots =
        ctx.allowedWorkspaceRoots !== undefined
          ? ctx.allowedWorkspaceRoots
          : isNonOwnerReferenceCaller(ctx)
            ? ctx.launchDirectory
              ? [ctx.launchDirectory]
              : []
            : undefined
      let scopedWorktrees = worktrees
      if (effectiveRoots !== undefined) {
        const realAuth = (
          await Promise.all(effectiveRoots.map((r) => realpath(r).catch(() => null)))
        ).filter((r): r is string => Boolean(r))
        const filtered: (typeof worktrees)[number][] = []
        for (const wt of worktrees) {
          const wtReal = await realpath(wt.path).catch(() => null)
          if (wtReal && realAuth.some((authRoot) => isPathInsideRoot(wtReal, authRoot))) {
            filtered.push(wt)
          }
        }
        scopedWorktrees = filtered
      }
      const active =
        scopedWorktrees.find((w) => w.id === ctx.workspaceId) ??
        scopedWorktrees[0] ??
        (ctx.launchDirectory &&
        (effectiveRoots === undefined || effectiveRoots.length > 0)
          ? { id: ctx.workspaceId || 'current', name: 'Workspace', path: ctx.launchDirectory }
          : null)
      if (!active) {
        return []
      }
      const files = sources.listWorkspaceFiles
        ? await sources.listWorkspaceFiles(active.path, query, Math.max(limit * 3, 24))
        : await listTopWorkspaceFiles(active.path, Math.max(limit * 4, 40))
      const candidates: PelagoReferenceCandidate[] = files
        .filter((rel) => !isSensitiveWorkspaceSecretPath(rel))
        .map((rel) => ({
          uri: formatPelagoFileReferenceUri(active.id, rel),
          kind: 'file',
          id: `${active.id}/${rel}`,
          title: rel.split('/').at(-1) ?? rel,
          subtitle: rel,
          score: query ? scorePelagoReferenceMatch(query, rel.split('/').at(-1), rel) : 1
        }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const { workspaceId, relPath } = splitPelagoFileReferenceId(ref.id)
      const ws = await resolveWorkspacePathForFile(workspaceId, sources, ctx)
      if (!ws) {
        return null
      }
      const effectiveAllowedRoots =
        ctx.allowedWorkspaceRoots !== undefined
          ? ctx.allowedWorkspaceRoots
          : isNonOwnerReferenceCaller(ctx)
            ? ctx.launchDirectory
              ? [ctx.launchDirectory]
              : []
            : undefined
      const readRes = await readFileSandboxed(ws.rootPath, relPath, effectiveAllowedRoots)
      if (!readRes.ok) {
        return {
          exists: false,
          denied: readRes.denied,
          title: relPath || ws.workspaceName,
          subtitle: ws.workspaceName,
          summary: readRes.reason
        }
      }
      const lines = readRes.text.split('\n').length
      return {
        exists: true,
        title: relPath.split('/').at(-1) ?? relPath,
        subtitle: `${ws.workspaceName} | ${relPath} (${readRes.bytes} bytes, ~${lines} lines)`,
        summary: clipReferenceText(readRes.text, 320),
        ...(full ? { body: readRes.text, truncated: readRes.truncated } : {})
      }
    }
  }
}
