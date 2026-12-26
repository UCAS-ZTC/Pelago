// Connects PelagoReferencesHost (12 entity kinds) and PelagoThreadBriefClerk to OrcaRuntimeService.
import { basename } from 'node:path'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { registerHostDirectReferenceResolver } from '../pelago-direct/pelago-direct-reference-tool'
import { resolveExtractBudgetGuard } from '../bots/pelago-model-routing/pelago-extract-budget-guard'
import { PelagoThreadBriefClerk } from '../bots/pelago-thread-brief/pelago-thread-brief-clerk'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { PelagoReferencesHost } from './pelago-reference-host'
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

type RuntimeLike = Pick<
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
      updatedAt?: number
    }[]
  }
}

function listWorktreesFromRuntime(runtime: RuntimeLike): PelagoRefWorkspaceRecord[] {
  const store = runtime.store
  const out: PelagoRefWorkspaceRecord[] = []
  const seen = new Set<string>()
  const worktrees = store?.getWorktrees?.() ?? {}
  for (const [key, wt] of Object.entries(worktrees)) {
    const id = wt?.id || key
    if (!wt?.path || seen.has(id)) {
      continue
    }
    seen.add(id)
    out.push({
      id,
      name: wt.name || basename(wt.path) || id,
      path: wt.path,
      branch: wt.branch ?? null
    })
  }
  for (const repo of store?.getRepos?.() ?? []) {
    if (!repo?.path || seen.has(repo.id)) {
      continue
    }
    seen.add(repo.id)
    out.push({
      id: repo.id,
      name: repo.displayName || basename(repo.path) || repo.id,
      path: repo.path
    })
  }
  return out
}

function listBotsFromRuntime(runtime: RuntimeLike): PelagoRefBotRecord[] {
  return runtime.bots.list().map((b) => ({
    id: b.id,
    name: b.name,
    role: b.org?.role ?? null,
    department: b.org?.department ?? null,
    paused: b.paused === true,
    modelTier: b.modelPolicy?.maxTier ?? null,
    description: b.org?.title ?? null
  }))
}

async function listSopsFromRuntime(runtime: RuntimeLike): Promise<PelagoRefSopRecord[]> {
  const defs = await runtime.pelagoPipelines.listDefinitions(false).catch(() => [])
  return defs.map((d) => ({
    id: d.pipelineId,
    name: d.name,
    description: d.description ?? null,
    stageCount: d.steps.length,
    schedule: d.schedule?.cron ?? null,
    lastStatus: d.enabled ? 'enabled' : 'disabled',
    body: JSON.stringify({ name: d.name, description: d.description, steps: d.steps }, null, 2),
    updatedAt: d.updatedAt
  }))
}

async function listApprovalsFromRuntime(runtime: RuntimeLike): Promise<PelagoRefApprovalRecord[]> {
  const rows = await runtime.pelagoOrg.listProposals(undefined, 80).catch(() => [])
  return rows.map((p) => ({
    id: p.proposalId,
    action: p.action,
    actorBotName: p.actorBotName,
    targetId: p.targetId,
    summary: p.summary,
    reason: p.reason,
    status: p.status,
    payloadJson: p.payloadJson,
    createdAt: p.createdAt
  }))
}

async function listTasksFromRuntime(runtime: RuntimeLike): Promise<PelagoRefTaskRecord[]> {
  const rows = await runtime.pelagoOrg.listDelegations({ limit: 80 }).catch(() => [])
  const botsById = new Map(runtime.bots.list().map((b) => [b.id, b.name]))
  return rows.map((d) => ({
    id: d.delegationId,
    title: d.title,
    status: d.status,
    assigneeBotId: d.assigneeBotId,
    assigneeName: botsById.get(d.assigneeBotId) ?? null,
    summary: d.summary,
    body: d.body,
    acceptanceCriteria: d.acceptanceCriteria,
    updatedAt: d.lastActivityAt
  }))
}

async function listArtifactsFromRuntime(runtime: RuntimeLike): Promise<PelagoRefArtifactRecord[]> {
  const rows = await runtime.pelagoArtifacts.list({ limit: 80 }).catch(() => [])
  return rows.map((a) => ({
    id: a.artifactId,
    title: a.title,
    verdict: a.verdict,
    spanCount: a.spanCount,
    sourceLabel: a.sourceLabel ?? null,
    summary: a.description ?? null,
    createdAt: a.createdAt
  }))
}

function listCronsFromRuntime(runtime: RuntimeLike): PelagoRefCronRecord[] {
  return (runtime.store?.listAutomations?.() ?? []).map((a) => ({
    id: a.id,
    name: a.name || a.id,
    schedule: a.cron || a.rrule || 'scheduled',
    enabled: a.enabled !== false,
    prompt: a.prompt ?? null,
    updatedAt: a.updatedAt
  }))
}

function listPrsFromRuntime(runtime: RuntimeLike): PelagoRefPrRecord[] {
  return runtime.pelagoPrCi.listTracked().map((pr) => {
    const num = pr.prNumber ?? pr.lastSnapshot?.number ?? 0
    return {
      id: pr.id,
      number: num,
      title: pr.lastSnapshot?.title || `PR #${num}`,
      branch: pr.branch ?? pr.lastSnapshot?.headRefName ?? 'main',
      status: pr.lifecycleState,
      ciStatus: pr.lastSnapshot?.checksState ?? pr.lifecycleState,
      url: pr.prUrl,
      summary: pr.escalationDetail ?? null,
      updatedAt: pr.updatedAtMs
    }
  })
}

function listChatsFromRuntime(runtime: RuntimeLike): PelagoRefChatRecord[] {
  const bots = runtime.bots.list()
  return bots
    .filter((b) => Boolean(b.chatSessionId))
    .map((b) => ({
      id: b.chatSessionId!,
      title: `${b.name} Home Chat`,
      botId: b.id,
      botName: b.name,
      summary: b.org?.title ?? `Direct conversation with ${b.name}`
    }))
}

function listMemoriesFromRuntime(runtime: RuntimeLike): PelagoRefMemoryRecord[] {
  return runtime.bots.list().map((b) => ({
    id: `bot-${b.id}`,
    scope: `employee:${b.name}`,
    title: `${b.name} Memory`,
    content: b.org?.title || `Working memory scope for employee ${b.name}.`
  }))
}

export class PelagoReferencesRuntimeFacade {
  private refsHost: PelagoReferencesHost | null = null
  private briefClerk: PelagoThreadBriefClerk | null = null
  private hostDir: string | null = null

  constructor(private readonly readRuntime: () => RuntimeLike) {}

  private ensureHosts(): { refs: PelagoReferencesHost; briefs: PelagoThreadBriefClerk } {
    const dir = getProfileUserDataPath()
    if (this.refsHost && this.briefClerk && this.hostDir === dir) {
      return { refs: this.refsHost, briefs: this.briefClerk }
    }
    this.dispose()
    const runtime = this.readRuntime()
    this.refsHost = PelagoReferencesHost.openInDir(dir, {
      listWorktrees: () => listWorktreesFromRuntime(this.readRuntime()),
      listBots: () => listBotsFromRuntime(this.readRuntime()),
      listChats: () => listChatsFromRuntime(this.readRuntime()),
      listSops: () => listSopsFromRuntime(this.readRuntime()),
      listApprovals: () => listApprovalsFromRuntime(this.readRuntime()),
      listTasks: () => listTasksFromRuntime(this.readRuntime()),
      listMemories: () => listMemoriesFromRuntime(this.readRuntime()),
      listArtifacts: () => listArtifactsFromRuntime(this.readRuntime()),
      listCrons: () => listCronsFromRuntime(this.readRuntime()),
      listPrs: () => listPrsFromRuntime(this.readRuntime())
    })
    this.briefClerk = PelagoThreadBriefClerk.openInDir(dir, {
      modelFabricService: getHostModelFabricService(),
      checkBudgetHardLocked: async () => {
        const guard = await resolveExtractBudgetGuard(
          runtime as unknown as Pick<OrcaRuntimeService, 'pelagoOrg' | 'bots'>,
          null
        )
        return guard.checkBudgetHardLocked()
      },
      readVaultSecrets: () => collectActiveModelFabricVaultSecrets().catch(() => [])
    })
    this.hostDir = dir
    return { refs: this.refsHost, briefs: this.briefClerk }
  }

  references(): PelagoReferencesHost {
    return this.ensureHosts().refs
  }

  threadBrief(): PelagoThreadBriefClerk {
    return this.ensureHosts().briefs
  }

  dispose(): void {
    registerHostDirectReferenceResolver(null)
    this.refsHost?.dispose()
    this.briefClerk?.dispose()
    this.refsHost = null
    this.briefClerk = null
    this.hostDir = null
  }
}

export function createRuntimePelagoReferences(
  runtime: RuntimeLike
): PelagoReferencesRuntimeFacade {
  const facade = new PelagoReferencesRuntimeFacade(() => runtime)
  registerHostDirectReferenceResolver(
    (uri, options, ctx) => facade.references().resolve(uri, options, ctx),
    async ({ sessionId, messageId, messages, ctx }) => {
      const host = facade.references()
      const lastUser = messages.toReversed().find((m) => m.role === 'user')
      if (lastUser?.text) {
        host.recordMessageCitations({ sessionId, messageId, text: lastUser.text })
      }
      return host.buildTurnContext(messages, ctx)
    }
  )
  return facade
}
