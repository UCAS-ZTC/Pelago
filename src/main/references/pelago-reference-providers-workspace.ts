// Workspace-adjacent reference providers: file, worktree, pr, cron, and 30-min scratch.
import type { PelagoReferenceCandidate } from '../../shared/references/pelago-reference-contracts'
import { formatPelagoReferenceUri } from '../../shared/references/pelago-reference-uri'
import {
  canAccessCronRef,
  canAccessPrRef,
  canAccessScratchRef,
  canAccessWorktreeRef,
  deniedReferenceResult
} from './pelago-reference-access'
import {
  clipReferenceText,
  rankPelagoReferenceCandidates,
  scorePelagoReferenceMatch,
  type PelagoReferenceProvider
} from './pelago-reference-registry'
import type { PelagoReferenceDataSources } from './pelago-reference-providers-types'
import { createFileReferenceProvider } from './pelago-reference-file-provider'

export function createWorkspaceReferenceProviders(
  sources: PelagoReferenceDataSources
): PelagoReferenceProvider[] {
  const worktreeProvider: PelagoReferenceProvider = {
    kind: 'worktree',
    async search({ query, limit }, ctx) {
      const rows = (sources.listWorktrees ? await sources.listWorktrees() : []).filter((w) =>
        canAccessWorktreeRef(w, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((w) => ({
        uri: formatPelagoReferenceUri('worktree', w.id),
        kind: 'worktree',
        id: w.id,
        title: w.name,
        subtitle: [w.branch ? `branch:${w.branch}` : null, w.path].filter(Boolean).join(' | '),
        score: query ? scorePelagoReferenceMatch(query, w.name, w.branch, w.path) : 1
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listWorktrees ? await sources.listWorktrees() : []
      const found = rows.find((w) => w.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessWorktreeRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'worktree')
      }
      return {
        exists: true,
        title: found.name,
        subtitle: [found.branch ? `branch: ${found.branch}` : null, found.status ?? null]
          .filter(Boolean)
          .join(' | '),
        summary: `Worktree path: ${found.path}${found.branch ? ` (branch ${found.branch})` : ''}.`,
        ...(full
          ? {
              body: `Worktree: ${found.name}\nID: ${found.id}\nBranch: ${found.branch ?? 'detached'}\nStatus: ${found.status ?? 'active'}\nPath: ${found.path}`
            }
          : {})
      }
    }
  }

  const prProvider: PelagoReferenceProvider = {
    kind: 'pr',
    async search({ query, limit }, ctx) {
      const rows = (sources.listPrs ? await sources.listPrs() : []).filter((pr) =>
        canAccessPrRef(pr, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((pr) => ({
        uri: formatPelagoReferenceUri('pr', pr.id),
        kind: 'pr',
        id: pr.id,
        title: `#${pr.number} ${pr.title}`,
        subtitle: [pr.branch, pr.status, pr.ciStatus ? `CI:${pr.ciStatus}` : null]
          .filter(Boolean)
          .join(' | '),
        score: query
          ? scorePelagoReferenceMatch(query, `#${pr.number}`, pr.title, pr.branch, pr.status)
          : 1
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listPrs ? await sources.listPrs() : []
      const found = rows.find((pr) => pr.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessPrRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'pr')
      }
      return {
        exists: true,
        title: `#${found.number} ${found.title}`,
        subtitle: [found.branch, found.status, found.ciStatus ? `CI: ${found.ciStatus}` : null]
          .filter(Boolean)
          .join(' | '),
        summary:
          found.summary || `Pull Request #${found.number} on branch ${found.branch} (${found.status}).`,
        updatedAt: found.updatedAt,
        ...(full
          ? {
              body: [
                `PR #${found.number}: ${found.title}`,
                `Branch: ${found.branch}`,
                `Status: ${found.status}`,
                found.ciStatus ? `CI: ${found.ciStatus}` : null,
                found.url ? `URL: ${found.url}` : null,
                found.summary ? `\n${found.summary}` : null
              ]
                .filter(Boolean)
                .join('\n')
            }
          : {})
      }
    }
  }

  const cronProvider: PelagoReferenceProvider = {
    kind: 'cron',
    async search({ query, limit }, ctx) {
      const rows = (sources.listCrons ? await sources.listCrons() : []).filter((c) =>
        canAccessCronRef(c, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((c) => ({
        uri: formatPelagoReferenceUri('cron', c.id),
        kind: 'cron',
        id: c.id,
        title: c.name,
        subtitle: `${c.schedule} | ${c.enabled ? 'enabled' : 'paused'}${c.lastStatus ? ` | ${c.lastStatus}` : ''}`,
        score: query ? scorePelagoReferenceMatch(query, c.name, c.schedule, c.prompt) : 1
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listCrons ? await sources.listCrons() : []
      const found = rows.find((c) => c.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessCronRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'cron')
      }
      return {
        exists: true,
        title: found.name,
        subtitle: `${found.schedule} | ${found.enabled ? 'enabled' : 'paused'}${found.lastStatus ? ` | last: ${found.lastStatus}` : ''}`,
        summary: clipReferenceText(found.prompt || `Scheduled task "${found.name}" (${found.schedule}).`, 320),
        updatedAt: found.updatedAt,
        ...(full
          ? {
              body: `Schedule: ${found.name} (${found.schedule})\nEnabled: ${found.enabled}\nLast Status: ${found.lastStatus ?? 'none'}\n\n${found.prompt ?? ''}`
            }
          : {})
      }
    }
  }

  const scratchProvider: PelagoReferenceProvider = {
    kind: 'scratch',
    async search({ query, limit }, ctx) {
      const now = Date.now()
      const rows = sources.scratchPool
        .list({ includeExpired: false, limit: 100, now })
        .filter((item) => canAccessScratchRef(item, ctx))
      const candidates: PelagoReferenceCandidate[] = rows.map((item) => {
        const minsLeft =
          item.expiresAt !== null ? Math.max(0, Math.ceil((item.expiresAt - now) / 60_000)) : null
        const lifecycleKind =
          item.citedAt !== null ? 'cited' : minsLeft !== null ? 'expiring' : 'pinned'
        const lifecycle =
          item.citedAt !== null ? 'cited · preserved' : minsLeft !== null ? `${minsLeft}m left` : 'pinned'
        return {
          uri: item.uri,
          kind: 'scratch',
          id: item.id,
          title: item.label,
          subtitle: `${item.kind} | ${lifecycle}`,
          score: query
            ? scorePelagoReferenceMatch(query, item.label, item.payload.text, item.payload.url)
            : 1,
          meta: {
            scratchKind: item.kind,
            lifecycleKind,
            minsLeft,
            expiresAt: item.expiresAt,
            citedAt: item.citedAt
          }
        }
      })
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const now = Date.now()
      const item = sources.scratchPool.get(ref.id, now)
      if (!item) {
        return null
      }
      if (!canAccessScratchRef(item, ctx)) {
        return deniedReferenceResult(ref.id, 'scratch')
      }
      if (item.expiredAt !== null && item.citedAt === null) {
        return {
          exists: false,
          title: item.label,
          subtitle: `${item.kind} | expired`,
          summary: `Temporary scratch clip "${item.label}" expired after 30 minutes and its content was cleared. Never reconstruct it.`,
          updatedAt: item.expiredAt
        }
      }
      const minsLeft =
        item.expiresAt !== null ? Math.max(0, Math.ceil((item.expiresAt - now) / 60_000)) : null
      const lifeText =
        item.citedAt !== null
          ? 'cited in conversation (preserved permanently)'
          : minsLeft !== null
            ? `temporary (${minsLeft} min left)`
            : 'preserved'
      const bodyText = item.payload.text ?? item.payload.url ?? item.payload.fileUri ?? ''
      return {
        exists: true,
        title: item.label,
        subtitle: `scratch:${item.kind} | ${lifeText}`,
        summary: clipReferenceText(bodyText || item.label, 360),
        updatedAt: item.citedAt ?? item.createdAt,
        meta: { scratchKind: item.kind, citedAt: item.citedAt, expiresAt: item.expiresAt },
        ...(full ? { body: bodyText } : {})
      }
    }
  }

  return [
    createFileReferenceProvider(sources),
    worktreeProvider,
    prProvider,
    cronProvider,
    scratchProvider
  ]
}
