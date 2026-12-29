// Host runtime wiring & exported API for Chief / Morning Checkup to read the exact same restart self-check report.
import { access } from 'node:fs/promises'
import type { PelagoRestartCheckReport } from '../../../shared/ztc-bots/pelago-restart-check-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { discoverPelagoSqliteDatabases } from '../../sqlite/pelago-storage-discovery'
import { botsRootFolder } from '../bot-home'
import { hasPendingExecutionApprovalWaiter } from '../pelago-org/pelago-exec-approval-registry'
import { listActivePelagoPipelineRuns } from '../pelago-pipelines/pelago-pipeline-active-registry'
import { ztcEventsStoreFile } from '../ztc-events/ztc-events-ops'
import { restartCheckDismissedFilePath } from './pelago-restart-check-dismissals'
import {
  DEFAULT_RESTART_CHECK_DELAY_MS,
  PelagoRestartCheckService
} from './pelago-restart-check-service'

type RuntimeEntry = {
  service: PelagoRestartCheckService
  stopSubscriptions: () => void
}

const servicesByRuntime = new WeakMap<OrcaRuntimeService, RuntimeEntry>()

async function hasExistingFile(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

function createRuntimeServiceEntry(runtime: OrcaRuntimeService): RuntimeEntry {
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

  const service = new PelagoRestartCheckService({
    dismissedFilePath: () => restartCheckDismissedFilePath(getProfileUserDataPath()),
    listBots: () => (runtime.bots?.enabled?.() === false ? [] : (runtime.bots?.list?.() ?? [])),
    listDepartments: () => runtime.pelagoOrg.listDepartments(),
    listEventRules: async () => {
      const eventsPath = ztcEventsStoreFile(getProfileUserDataPath())
      if (!(await hasExistingFile(eventsPath))) {
        return []
      }
      return runtime.ztcEvents.engine.listRules()
    },
    listAutomations: () => runtime.listAutomations?.() ?? [],
    listPipelines: () => runtime.pelagoPipelines.listDefinitions(false),
    listDelegations: () => runtime.pelagoOrg.listDelegations({ activeOnly: true, limit: 200 }),
    listPipelineRuns: async () => {
      const [working, submitted] = await Promise.all([
        runtime.pelagoPipelines.listRuns({ status: 'working', limit: 100 }),
        runtime.pelagoPipelines.listRuns({ status: 'submitted', limit: 100 })
      ])
      return [...working, ...submitted]
    },
    listPendingProposals: () => runtime.pelagoOrg.listProposals('pending', 200),
    getPipelineRun: (runId) => runtime.pelagoPipelines.getRun(runId),
    sessionExists,
    isPipelineRunActive: (runId) =>
      runtime.pelagoPipelines.engine.hasActiveRun(runId) ||
      listActivePelagoPipelineRuns().some((entry) => entry.runId === runId),
    hasPendingExecutionWaiter: (proposalId) => hasPendingExecutionApprovalWaiter(proposalId),
    closeNoEffectProposal: (proposalId, reason) =>
      runtime.pelagoOrg.decideProposal(proposalId, 'rejected', reason),
    recordAudit: (input) => runtime.pelagoOrg.recordAudit(input),
    discoverDatabases: () =>
      discoverPelagoSqliteDatabases({
        userDataPath: getProfileUserDataPath(),
        botsRoot: botsRootFolder()
      }),
    checkDatabase: (entry) => runtime.pelagoStorage.healthCheck(entry),
    notifyChanged: () => runtime.notifyBotsChanged({ kinds: ['org'] })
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

/** Schedules the one-time background restart self-check (~15s after the window is ready). */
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
 * Primary host function for the Chief of Staff / Morning Checkup ("晨会体检") to read the exact
 * same restart self-check result shown in the Home "Needs You" inbox.
 */
export function getPelagoRestartCheckReport(
  runtime: OrcaRuntimeService,
  options: {
    /** Run a fresh check immediately instead of returning the cached post-restart snapshot. */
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
