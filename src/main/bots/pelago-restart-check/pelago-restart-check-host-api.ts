// Host runtime wiring & exported API for Chief / Morning Checkup / Home Inbox to share one self-check report.
import { access } from 'node:fs/promises'
import type { PelagoRestartCheckReport } from '../../../shared/ztc-bots/pelago-restart-check-contract'
import { getGoogleConnect } from '../../google/google-connect'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { joinHostListHealthCheck } from '../../mcp-servers/mcp-host-list-health-checks'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { detectInstalledAgents } from '../../preflight/installed-agent-detection'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botToolsHome } from '../../runtime/rpc/methods/bots-tools'
import { resolveHostMcpServerProblems } from '../../runtime/rpc/methods/mcp-servers-problems'
import { discoverPelagoSqliteDatabases } from '../../sqlite/pelago-storage-discovery'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { sharedBotToolHealthCheck } from '../bot-tool-health-checks'
import { readBotToolServers } from '../bot-tools-file'
import { botToolProblems } from '../bot-tools-host'
import { botToolsEpoch } from '../bot-tools-revision'
import { giveLateSignIns } from '../tool-oauth/bot-tool-late-sign-in'
import { companyToolStates } from '../pelago-company-tools/pelago-company-tool-state'
import { readLiveRateLimitState } from '../pelago-model-routing/pelago-model-catalog-aggregator'
import { pelagoOrgStoreFile } from '../pelago-org/pelago-org-ops'
import { listActivePelagoPipelineRuns } from '../pelago-pipelines/pelago-pipeline-active-registry'
import { pelagoPipelinesStoreFile } from '../pelago-pipelines/pelago-pipelines-ops'
import { getHostPelagoCredentialVaultStore } from '../pelago-vault/pelago-credential-vault-store'
import { ztcEventsStoreFile } from '../ztc-events/ztc-events-ops'
import { collectCompanyToolFindings } from './pelago-restart-check-company-tools'
import { restartCheckDismissedFilePath } from './pelago-restart-check-dismissals'
import { collectEmployeeReadinessFindings } from './pelago-restart-check-employees'
import {
  DEFAULT_RESTART_CHECK_DELAY_MS,
  PelagoRestartCheckService
} from './pelago-restart-check-service'

const DELEGATION_PAGE_LIMIT = 200
const PIPELINE_RUN_PAGE_LIMIT = 200

type RuntimeEntry = {
  service: PelagoRestartCheckService
  stopSubscriptions: () => void
}

const servicesByRuntime = new WeakMap<OrcaRuntimeService, RuntimeEntry>()

/** Distinguishes a not-yet-created DB file (ENOENT -> truly empty) from permission/I/O errors (rethrows). */
async function checkDbFilePresence(filePath: string): Promise<'present' | 'missing'> {
  try {
    await access(filePath)
    return 'present'
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return 'missing'
    }
    throw error
  }
}

function createRuntimeServiceEntry(runtime: OrcaRuntimeService): RuntimeEntry {
  const providerStore = () => getHostModelFabricProviderStore()

  const sessionExists = async (sessionId: string): Promise<boolean | null> => {
    const liveHost = getStructuredAgentSessionHost()
    if (liveHost) {
      return Boolean(liveHost.deps.store.getConversation(sessionId))
    }
    const opened = runtime.openedAgentSessionRecordStore?.()
    if (opened) {
      return Boolean(opened.getConversation(sessionId))
    }
    if (typeof runtime.openAgentSessionRecordStore === 'function') {
      try {
        const records = await runtime.openAgentSessionRecordStore()
        return Boolean(records.getConversation(sessionId))
      } catch {
        return null
      }
    }
    return null
  }

  const readOrgSource = async <T>(reader: () => Promise<T>): Promise<T> => {
    await checkDbFilePresence(pelagoOrgStoreFile(getProfileUserDataPath()))
    return reader()
  }

  const readPipelinesSource = async <T>(reader: () => Promise<T>): Promise<T> => {
    await checkDbFilePresence(pelagoPipelinesStoreFile(getProfileUserDataPath()))
    return reader()
  }

  const detectInstalled = async (): Promise<readonly string[]> => {
    let detectOpts: Parameters<typeof detectInstalledAgents>[1]
    try {
      const settings = runtime.requireStore?.().getSettings()
      if (settings?.agentCmdOverrides) {
        detectOpts = { agentCmdOverrides: settings.agentCmdOverrides }
      }
    } catch {
      detectOpts = undefined
    }
    return detectInstalledAgents(undefined, detectOpts)
  }

  const service = new PelagoRestartCheckService({
    dismissedFilePath: () => restartCheckDismissedFilePath(getProfileUserDataPath()),
    botsEnabled: () => runtime.bots?.enabled?.() !== false,
    listBots: () => (typeof runtime.bots?.list === 'function' ? runtime.bots.list() : null),
    listDepartments: () => readOrgSource(() => runtime.pelagoOrg.listDepartments()),
    listEventRules: async () => {
      const presence = await checkDbFilePresence(ztcEventsStoreFile(getProfileUserDataPath()))
      return presence === 'missing' ? [] : runtime.ztcEvents.engine.listRules()
    },
    listAutomations: () =>
      typeof runtime.listAutomations === 'function' ? runtime.listAutomations() : null,
    listPipelines: () => readPipelinesSource(() => runtime.pelagoPipelines.listDefinitions(false)),
    listDelegations: () =>
      readOrgSource(async () => {
        const items = await runtime.pelagoOrg.listDelegations({
          activeOnly: true,
          limit: DELEGATION_PAGE_LIMIT
        })
        return { items, truncated: items.length >= DELEGATION_PAGE_LIMIT }
      }),
    listPipelineRuns: () =>
      readPipelinesSource(async () => {
        if (typeof runtime.pelagoPipelines.listRunsPage === 'function') {
          const [working, submitted] = await Promise.all([
            runtime.pelagoPipelines.listRunsPage({ status: 'working', limit: PIPELINE_RUN_PAGE_LIMIT }),
            runtime.pelagoPipelines.listRunsPage({ status: 'submitted', limit: PIPELINE_RUN_PAGE_LIMIT })
          ])
          return {
            items: [...working.runs, ...submitted.runs],
            truncated: working.runs.length < working.total || submitted.runs.length < submitted.total
          }
        }
        const [working, submitted] = await Promise.all([
          runtime.pelagoPipelines.listRuns({ status: 'working', limit: PIPELINE_RUN_PAGE_LIMIT }),
          runtime.pelagoPipelines.listRuns({ status: 'submitted', limit: PIPELINE_RUN_PAGE_LIMIT })
        ])
        return {
          items: [...working, ...submitted],
          truncated:
            working.length >= PIPELINE_RUN_PAGE_LIMIT || submitted.length >= PIPELINE_RUN_PAGE_LIMIT
        }
      }),
    listPendingPipelineProposals: () =>
      readOrgSource(() => runtime.pelagoOrg.listPendingPipelineProposals()),
    getPipelineRun: (runId) => readPipelinesSource(() => runtime.pelagoPipelines.getRun(runId)),
    sessionExists,
    isPipelineRunActive: (runId) =>
      runtime.pelagoPipelines.engine.hasActiveRun(runId) ||
      listActivePelagoPipelineRuns().some((entry) => entry.runId === runId),
    discoverDatabases: () =>
      discoverPelagoSqliteDatabases({
        userDataPath: getProfileUserDataPath(),
        botsRoot: botsRootFolder()
      }),
    checkDatabase: (entry) => runtime.pelagoStorage.healthCheck(entry),
    listFabricProviders: () => providerStore().listProviders(),
    runEmployeeReadiness: ({ bots, fabricSnap, signal, now }) =>
      collectEmployeeReadinessFindings(
        { bots, fabricSnap, now },
        {
          detectInstalledAgents: () => detectInstalled(),
          readRateLimitState: readLiveRateLimitState,
          countUsableProviderKeys: async (providerId) =>
            (await providerStore().resolveActiveKeySecrets(providerId)).length
        },
        signal
      ),
    runCompanyTools: ({ bots, signal, now, notePending }) =>
      collectCompanyToolFindings(
        { bots, now },
        {
          listVaultEntries: async () => (await getHostPelagoCredentialVaultStore().listEntries()).entries,
          listHostMcpEntries: async () => (await readHostEntries(mcpHostListFolder())).entries,
          readRecordedToolStates: (refs) => companyToolStates().recordedStatusOf(refs),
          checkHostRemoteMcpProblems: async (sig) => {
            const folder = mcpHostListFolder()
            await giveLateSignIns(folder)
            const { problems } = await joinHostListHealthCheck(
              `auto\0remote\0*\0${botToolsEpoch(folder)}`,
              'pelago-restart-check',
              sig,
              (innerSignal) =>
                resolveHostMcpServerProblems({
                  runtime,
                  requestedAgent: undefined,
                  remote: true,
                  only: null,
                  folder,
                  signal: innerSignal
                })
            )
            return problems
          },
          listGoogleAccounts: async () => {
            const google = getGoogleConnect()
            return google ? google.accounts() : []
          },
          readBotTools: (bot) => readBotToolServers(botHomeFolder(bot)),
          checkBotRemoteProblems: (bot, sig) =>
            sharedBotToolHealthCheck(bot.id, `${bot.agent}\0remote`, async (innerSignal) => {
              const combined = AbortSignal.any([sig, innerSignal])
              return botToolProblems(await botToolsHome(runtime, bot), {
                remote: true,
                signal: combined
              })
            })
        },
        signal,
        notePending
      ),
    notifyChanged: () => runtime.notifyBotsChanged?.({ kinds: ['org'] })
  })

  const stops: (() => void)[] = []
  if (typeof runtime.onBotsWritten === 'function') {
    stops.push(runtime.onBotsWritten(() => service.scheduleLiveRecheckIfNeeded()))
  }
  if (typeof runtime.onClientEvent === 'function') {
    stops.push(
      runtime.onClientEvent((event) => {
        if (event.type === 'botsChanged') {
          const kinds = event.kinds
          if (
            !kinds ||
            kinds.some((k) =>
              k === 'bot' || k === 'org' || k === 'events' || k === 'pipelines' || k === 'automations'
            )
          ) {
            service.scheduleLiveRecheckIfNeeded()
          }
        }
      })
    )
  }

  return {
    service,
    stopSubscriptions: () => {
      for (const stop of stops.splice(0)) {
        try {
          stop()
        } catch {
          // Ignore cleanup errors during host teardown.
        }
      }
    }
  }
}

export function getOrCreatePelagoRestartCheck(
  runtime: OrcaRuntimeService
): PelagoRestartCheckService {
  let entry = servicesByRuntime.get(runtime)
  if (!entry) {
    entry = createRuntimeServiceEntry(runtime)
    servicesByRuntime.set(runtime, entry)
  }
  return entry.service
}

/** Creates the service eagerly during process startup so `startupAt` reflects true launch time. */
export function initPelagoRestartCheck(runtime: OrcaRuntimeService): PelagoRestartCheckService {
  return getOrCreatePelagoRestartCheck(runtime)
}

/** Schedules the delayed startup self-check (~15s after the window is ready) and 12h periodic full checks. */
export function schedulePelagoRestartCheck(
  runtime: OrcaRuntimeService,
  delayMs = DEFAULT_RESTART_CHECK_DELAY_MS
): void {
  getOrCreatePelagoRestartCheck(runtime).scheduleAfterWindowReady(delayMs)
}

/** Synchronous O(1) snapshot reader for `bots.org.state` (never blocks startup or triggers disk I/O). */
export function getCachedPelagoRestartCheckReport(
  runtime: OrcaRuntimeService
): PelagoRestartCheckReport | null {
  return servicesByRuntime.get(runtime)?.service.getCachedReport() ?? null
}

/**
 * Primary host function for the Chief of Staff / Morning Checkup to read the exact
 * same restart self-check result shown in the Home "Needs You" inbox.
 */
export function getPelagoRestartCheckReport(
  runtime: OrcaRuntimeService,
  options: {
    /** Run a fresh read-only check immediately instead of returning the cached post-restart snapshot. */
    refresh?: boolean
    /** Run once if the delayed startup check has not finished yet (default true). */
    runIfMissing?: boolean
  } = {}
): Promise<PelagoRestartCheckReport> {
  return getOrCreatePelagoRestartCheck(runtime).getReport(options)
}

/** Marks one restart-check finding as "Got it" on the host for its current fingerprint. */
export function dismissPelagoRestartCheckFinding(
  runtime: OrcaRuntimeService,
  findingId: string,
  fingerprint: string
): Promise<PelagoRestartCheckReport> {
  return getOrCreatePelagoRestartCheck(runtime).dismissFinding(findingId, fingerprint)
}

/** Stops timers and listeners when the runtime disposes. */
export function disposePelagoRestartCheck(runtime: OrcaRuntimeService): void {
  const entry = servicesByRuntime.get(runtime)
  if (!entry) {
    return
  }
  entry.stopSubscriptions()
  entry.service.dispose()
  servicesByRuntime.delete(runtime)
}
