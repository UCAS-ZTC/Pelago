// Connects PelagoReferencesHost (12 entity kinds) and PelagoThreadBriefClerk to OrcaRuntimeService.
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { registerHostDirectReferenceResolver } from '../pelago-direct/pelago-direct-reference-tool'
import { resolveExtractBudgetGuard } from '../bots/pelago-model-routing/pelago-extract-budget-guard'
import { PelagoThreadBriefClerk } from '../bots/pelago-thread-brief/pelago-thread-brief-clerk'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { evaluateDefaultReferenceAccess } from './pelago-reference-access'
import { PelagoReferencesHost } from './pelago-reference-host'
import {
  listApprovalsFromRuntime,
  listArtifactsFromRuntime,
  listBotsFromRuntime,
  listChatsFromRuntime,
  listCronsFromRuntime,
  listMemoriesFromRuntime,
  listPrsFromRuntime,
  listSopsFromRuntime,
  listTasksFromRuntime,
  listWorktreesFromRuntime,
  type ReferencesRuntimeLike
} from './pelago-reference-runtime-sources'

export class PelagoReferencesRuntimeFacade {
  private refsHost: PelagoReferencesHost | null = null
  private briefClerk: PelagoThreadBriefClerk | null = null
  private hostDir: string | null = null
  private disposed = false

  constructor(private readonly readRuntime: () => ReferencesRuntimeLike) {}

  private disposeHosts(): void {
    this.refsHost?.dispose()
    this.briefClerk?.dispose()
    this.refsHost = null
    this.briefClerk = null
    this.hostDir = null
  }

  private ensureHosts(): { refs: PelagoReferencesHost; briefs: PelagoThreadBriefClerk } {
    const dir = getProfileUserDataPath()
    if (this.refsHost && this.briefClerk && this.hostDir === dir) {
      return { refs: this.refsHost, briefs: this.briefClerk }
    }
    this.disposeHosts()
    const runtime = this.readRuntime()
    this.refsHost = PelagoReferencesHost.openInDir(
      dir,
      {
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
      },
      {
        defaultCheckAccess: (ref, _opts, ctx) => evaluateDefaultReferenceAccess(ref, ctx)
      }
    )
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
    this.disposed = false
    return { refs: this.refsHost, briefs: this.briefClerk }
  }

  references(): PelagoReferencesHost {
    return this.ensureHosts().refs
  }

  threadBrief(): PelagoThreadBriefClerk {
    return this.ensureHosts().briefs
  }

  isDisposed(): boolean {
    return this.disposed
  }

  dispose(): void {
    this.disposed = true
    registerHostDirectReferenceResolver(null)
    this.disposeHosts()
  }
}

export function createRuntimePelagoReferences(
  runtime: ReferencesRuntimeLike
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
    },
    async ({ threadId, messages }) => {
      if (facade.isDisposed()) {
        return
      }
      await facade.threadBrief().updateBrief({ threadId, messages })
    }
  )
  return facade
}
