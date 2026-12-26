// Live runtime data-source readers for Pelago references (real MEMORY.md, journal transcripts & full verified artifacts).
import { constants as fsConstants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { basename, isAbsolute, join, relative } from 'node:path'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { ZTC_SHARED_FOLDER_NAME } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import { botsRootFolder } from '../bots/bot-home'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readStructuredJournalPage } from '../runtime/orchestration/workers/archives/structured-worker-journal-page'
import type {
  PelagoRefApprovalRecord,
  PelagoRefArtifactRecord,
  PelagoRefBotRecord,
  PelagoRefChatRecord,
  PelagoRefCronRecord,
  PelagoRefMemoryRecord,
  PelagoRefPrRecord,
  PelagoRefSopRecord,
  PelagoRefTaskRecord,
  PelagoRefWorkspaceRecord
} from './pelago-reference-providers-types'

export type ReferencesRuntimeLike = Pick<
  OrcaRuntimeService,
  'bots' | 'pelagoOrg' | 'pelagoArtifacts' | 'pelagoPipelines' | 'pelagoPrCi'
> & {
  store?: {
    getWorktrees?: () => Record<string, { id?: string; path?: string; branch?: string; name?: string }>
    getRepos?: () => { id: string; path: string; displayName?: string }[]
    listAutomations?: () => {
      id: string
      name?: string
      cron?: string
      rrule?: string
      enabled?: boolean
      prompt?: string
      botId?: string | null
      updatedAt?: number
    }[]
  }
}

const MAX_MEMORY_READ_BYTES = 64 * 1024
const MAX_TRANSCRIPT_CHARS = 32_000

function isInsideRoot(target: string, root: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function readBoundedMarkdownUnderRoot(
  rootDir: string,
  relSegments: readonly string[]
): Promise<{ text: string; updatedAt: number } | null> {
  const realRoot = await realpath(rootDir).catch(() => null)
  if (!realRoot) {
    return null
  }
  const candidate = join(realRoot, ...relSegments)
  const realTarget = await realpath(candidate).catch(() => null)
  if (!realTarget || !isInsideRoot(realTarget, realRoot)) {
    return null
  }
  const st = await stat(realTarget).catch(() => null)
  if (!st || !st.isFile()) {
    return null
  }
  const flags =
    fsConstants.O_RDONLY | (typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0)
  const handle = await open(realTarget, flags).catch(() => null)
  if (!handle) {
    return null
  }
  try {
    const toRead = Math.min(st.size, MAX_MEMORY_READ_BYTES)
    const buf = Buffer.alloc(toRead)
    const { bytesRead } = await handle.read(buf, 0, toRead, 0)
    return { text: buf.subarray(0, bytesRead).toString('utf8').trim(), updatedAt: Math.round(st.mtimeMs) }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

function formatJournalItemText(item: AgentJournalRenderItem): string | null {
  if (item.body.kind !== 'message') {
    return null
  }
  const role = item.body.role === 'user' ? 'User' : item.body.role === 'assistant' ? 'Assistant' : null
  if (!role) {
    return null
  }
  const text = item.body.blocks
    .flatMap((block) => (block.type === 'text' && block.text.trim() ? [block.text.trim()] : []))
    .join('\n')
    .trim()
  return text ? `${role}: ${text}` : null
}

async function readStructuredChatTranscript(sessionId: string): Promise<string | null> {
  const page = await readStructuredJournalPage(sessionId, 80).catch(() => null)
  if (!page || page.items.length === 0) {
    return null
  }
  const lines = page.items
    .map(formatJournalItemText)
    .filter((line): line is string => Boolean(line))
  if (lines.length === 0) {
    return null
  }
  const joined = lines.join('\n\n')
  return joined.length > MAX_TRANSCRIPT_CHARS ? joined.slice(-MAX_TRANSCRIPT_CHARS) : joined
}

export function listWorktreesFromRuntime(runtime: ReferencesRuntimeLike): PelagoRefWorkspaceRecord[] {
  const store = runtime.store
  const out: PelagoRefWorkspaceRecord[] = []
  const seen = new Set<string>()
  for (const [key, wt] of Object.entries(store?.getWorktrees?.() ?? {})) {
    const id = wt?.id || key
    if (!wt?.path || seen.has(id)) { continue }
    seen.add(id)
    out.push({ id, name: wt.name || basename(wt.path) || id, path: wt.path, branch: wt.branch ?? null })
  }
  for (const repo of store?.getRepos?.() ?? []) {
    if (!repo?.path || seen.has(repo.id)) { continue }
    seen.add(repo.id)
    out.push({ id: repo.id, name: repo.displayName || basename(repo.path) || repo.id, path: repo.path })
  }
  return out
}

export function listBotsFromRuntime(runtime: ReferencesRuntimeLike): PelagoRefBotRecord[] {
  return runtime.bots.list().map((b) => ({
    id: b.id, name: b.name, role: b.org?.role ?? null, department: b.org?.department ?? null,
    paused: b.paused === true, modelTier: b.modelPolicy?.maxTier ?? null, description: b.org?.title ?? null
  }))
}

export async function listSopsFromRuntime(runtime: ReferencesRuntimeLike): Promise<PelagoRefSopRecord[]> {
  const defs = await runtime.pelagoPipelines.listDefinitions(false).catch(() => [])
  return defs.map((d) => ({
    id: d.pipelineId, name: d.name, description: d.description ?? null, stageCount: d.steps.length,
    schedule: d.schedule?.cron ?? null, lastStatus: d.enabled ? 'enabled' : 'disabled',
    body: JSON.stringify({ name: d.name, description: d.description, steps: d.steps }, null, 2),
    updatedAt: d.updatedAt
  }))
}

export async function listApprovalsFromRuntime(runtime: ReferencesRuntimeLike): Promise<PelagoRefApprovalRecord[]> {
  const rows = await runtime.pelagoOrg.listProposals(undefined, 80).catch(() => [])
  return rows.map((p) => ({
    id: p.proposalId, action: p.action, actorBotId: p.actorBotId ?? null, actorBotName: p.actorBotName,
    targetId: p.targetId, summary: p.summary, reason: p.reason, status: p.status,
    payloadJson: p.payloadJson, createdAt: p.createdAt
  }))
}

export async function listTasksFromRuntime(runtime: ReferencesRuntimeLike): Promise<PelagoRefTaskRecord[]> {
  const rows = await runtime.pelagoOrg.listDelegations({ limit: 80 }).catch(() => [])
  const botsById = new Map(runtime.bots.list().map((b) => [b.id, b.name]))
  return rows.map((d) => ({
    id: d.delegationId, title: d.title, status: d.status, assigneeBotId: d.assigneeBotId,
    requesterBotId: d.issuerBotId ?? null, assigneeName: botsById.get(d.assigneeBotId) ?? null,
    summary: d.summary, body: d.body, acceptanceCriteria: d.acceptanceCriteria, updatedAt: d.lastActivityAt
  }))
}

export async function listArtifactsFromRuntime(
  runtime: ReferencesRuntimeLike
): Promise<PelagoRefArtifactRecord[]> {
  const rows = await runtime.pelagoArtifacts.list({ limit: 80 }).catch(() => [])
  return rows.map((a) => ({
    id: a.artifactId,
    title: a.title,
    verdict: a.verification.verdict,
    spanCount: a.spanCount,
    producerBotId: a.producerBotId ?? null,
    sessionId: a.sessionId ?? null,
    sourceLabel: a.sourceLabels[0] ?? null,
    summary: a.description ?? null,
    createdAt: a.createdAt,
    readFullText: async () => {
      const full = await runtime.pelagoArtifacts.get(a.artifactId, true).catch(() => null)
      if (!full) {
        return a.description ?? null
      }
      const sections: string[] = [
        `Artifact: ${full.title} (${full.artifactId})`,
        `Verdict: ${full.verification.verdict} | Spans: ${full.spans.length}`
      ]
      if (full.description) {
        sections.push(`Description: ${full.description}`)
      }
      for (const part of full.parts) {
        const text =
          part.kind === 'text'
            ? part.text
            : part.kind === 'data'
              ? JSON.stringify(part.data, null, 2)
              : `File: ${part.filename ?? part.uri}`
        if (text.trim()) {
          sections.push(text.trim())
        }
      }
      if (full.spans.length > 0) {
        const spanLines = full.spans
          .slice(0, 30)
          .map((s) => `- [${s.spanId}] ${s.matchedText ?? s.extractionText}`)
          .join('\n')
        sections.push(`Grounded Spans:\n${spanLines}`)
      }
      return sections.join('\n\n')
    }
  }))
}

export function listCronsFromRuntime(runtime: ReferencesRuntimeLike): PelagoRefCronRecord[] {
  return (runtime.store?.listAutomations?.() ?? []).map((a) => ({
    id: a.id,
    name: a.name || a.id,
    schedule: a.cron || a.rrule || 'scheduled',
    enabled: a.enabled !== false,
    botId: a.botId ?? null,
    prompt: a.prompt ?? null,
    updatedAt: a.updatedAt
  }))
}

export function listPrsFromRuntime(runtime: ReferencesRuntimeLike): PelagoRefPrRecord[] {
  return runtime.pelagoPrCi.listTracked().map((pr) => {
    const num = pr.prNumber ?? pr.lastSnapshot?.number ?? 0
    const prRecord = pr as unknown as { botId?: string | null; worktreeId?: string | null }
    return {
      id: pr.id,
      number: num,
      title: pr.lastSnapshot?.title || `PR #${num}`,
      branch: pr.branch ?? pr.lastSnapshot?.headRefName ?? 'main',
      status: pr.lifecycleState,
      botId: prRecord.botId ?? null,
      worktreeId: prRecord.worktreeId ?? null,
      ciStatus: pr.lastSnapshot?.checksState ?? pr.lifecycleState,
      url: pr.prUrl,
      summary: pr.escalationDetail ?? null,
      updatedAt: pr.updatedAtMs
    }
  })
}

export function listChatsFromRuntime(runtime: ReferencesRuntimeLike): PelagoRefChatRecord[] {
  return runtime.bots
    .list()
    .filter((b) => Boolean(b.chatSessionId))
    .map((b) => ({
      id: b.chatSessionId!,
      title: `${b.name} Home Chat`,
      botId: b.id,
      botName: b.name,
      chatType: 'bot-home' as const,
      summary: b.org?.title ?? `Direct conversation with ${b.name}`,
      readTranscript: () => readStructuredChatTranscript(b.chatSessionId!)
    }))
}

export async function listMemoriesFromRuntime(
  runtime: ReferencesRuntimeLike
): Promise<PelagoRefMemoryRecord[]> {
  const botsRoot = botsRootFolder()
  const records: PelagoRefMemoryRecord[] = []
  const sharedMem = await readBoundedMarkdownUnderRoot(botsRoot, [ZTC_SHARED_FOLDER_NAME, 'MEMORY.md'])
  if (sharedMem?.text) {
    records.push({
      id: 'shared-company',
      scope: 'company:shared',
      title: 'Company Shared Memory',
      memoryScopeType: 'shared',
      ownerName: null,
      content: sharedMem.text,
      updatedAt: sharedMem.updatedAt
    })
  }
  const bots = runtime.bots.list()
  const botReads = await Promise.all(
    bots.map(async (b) => {
      const file = b.folder
        ? await readBoundedMarkdownUnderRoot(botsRoot, [b.folder, 'MEMORY.md'])
        : null
      return { bot: b, file }
    })
  )
  for (const { bot, file } of botReads) {
    records.push({
      id: `bot-${bot.id}`,
      scope: `employee:${bot.name}`,
      title: `${bot.name} Memory`,
      botId: bot.id,
      memoryScopeType: 'employee',
      ownerName: bot.name,
      content: file?.text || bot.org?.title || `Working memory scope for employee ${bot.name}.`,
      ...(file?.updatedAt ? { updatedAt: file.updatedAt } : {})
    })
  }
  return records
}
