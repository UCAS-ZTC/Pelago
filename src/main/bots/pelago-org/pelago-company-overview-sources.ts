// Read-status helpers for Company Overview: distinguishes "truly empty" (incl. not-yet-created DB)
// from "could not read" without leaking raw internal error text into boss-facing summaries.
import type { AgentStatusIpcPayload } from '../../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { UnifiedApprovalAsk } from '../../../shared/approvals/unified-approval-ask'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { PelagoCompanyToolRow } from '../../../shared/ztc-bots/pelago-company-tool'
import type {
  PelagoModelCatalogEntry,
  PelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoRestartCheckReport } from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
import type { ZtcEventRuleLastRuns } from '../../../shared/ztc-events/ztc-event-types'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { listCompanyTools } from '../pelago-company-tools/pelago-company-tool-list'
import { buildPelagoModelCatalog } from '../pelago-model-routing/pelago-model-catalog-aggregator'
import type { getHostModelLedgerRemote } from '../pelago-model-routing/pelago-model-ledger-store'
import { pelagoPipelinesStoreFile } from '../pelago-pipelines/pelago-pipelines-ops'
import { getPelagoRestartCheckReport } from '../pelago-restart-check/pelago-restart-check-host-api'
import { ztcEventsStoreFile } from '../ztc-events/ztc-events-ops'
import {
  checkDbFilePresence,
  isZtcEventsHostWithStore
} from './pelago-operating-digest-context'
import { pelagoOrgStoreFile } from './pelago-org-ops'

export type OverviewReadResult<T> = { ok: true; value: T } | { ok: false }

export type CollectCompanyOverviewDeps = {
  listCompanyTools?: (runtime: OrcaRuntimeService) => Promise<PelagoCompanyToolRow[]>
  buildModelCatalog?: (runtime: OrcaRuntimeService) => Promise<{ entries: PelagoModelCatalogEntry[] }>
  listPendingExternalAsks?: () => UnifiedApprovalAsk[]
  readCompanyPolicy?: () => Promise<PelagoModelPolicy | null>
  readLedger?: () => ReturnType<typeof getHostModelLedgerRemote>
  readVaultSecrets?: () => Promise<string[]>
  readGovernancePolicy?: () => Promise<'balanced' | 'autonomous' | 'approval'>
  readRestartCheckReport?: (runtime: OrcaRuntimeService) => Promise<PelagoRestartCheckReport>
}

export async function readAsyncSource<T>(loader: () => Promise<T>): Promise<OverviewReadResult<T>> {
  try {
    return { ok: true, value: await loader() }
  } catch {
    return { ok: false }
  }
}

export function readSyncSource<T>(loader: () => T): OverviewReadResult<T> {
  try {
    return { ok: true, value: loader() }
  } catch {
    return { ok: false }
  }
}

export function readOrgDbSource<T>(reader: () => Promise<T>): Promise<OverviewReadResult<T>> {
  return readAsyncSource(async () => {
    await checkDbFilePresence(pelagoOrgStoreFile(getProfileUserDataPath()))
    return reader()
  })
}

export function readPipelinesDbSource<T>(reader: () => Promise<T>): Promise<OverviewReadResult<T>> {
  return readAsyncSource(async () => {
    await checkDbFilePresence(pelagoPipelinesStoreFile(getProfileUserDataPath()))
    return reader()
  })
}

export function readEventsDbSource<T>(
  ztcEvents: OrcaRuntimeService['ztcEvents'] | undefined,
  emptyValue: T,
  reader: () => Promise<T>
): Promise<OverviewReadResult<T>> {
  return readAsyncSource(async () => {
    const presence = await checkDbFilePresence(ztcEventsStoreFile(getProfileUserDataPath()))
    if (presence === 'missing' && isZtcEventsHostWithStore(ztcEvents)) {
      return emptyValue
    }
    return reader()
  })
}

export async function readOverviewAuxSources(
  runtime: OrcaRuntimeService,
  deps: CollectCompanyOverviewDeps
): Promise<{
  workflowDrafts: OverviewReadResult<readonly PelagoWorkflowDraft[]>
  latestRuleRuns: OverviewReadResult<ZtcEventRuleLastRuns>
  companyTools: OverviewReadResult<readonly PelagoCompanyToolRow[]>
  modelCatalog: OverviewReadResult<{ entries: PelagoModelCatalogEntry[] }>
  restartCheck: OverviewReadResult<PelagoRestartCheckReport>
  automations: OverviewReadResult<readonly Automation[]>
  automationRunsById: OverviewReadResult<ReadonlyMap<string, readonly AutomationRun[]>>
  externalCliAsks: OverviewReadResult<readonly UnifiedApprovalAsk[]>
  statusRows: OverviewReadResult<readonly AgentStatusIpcPayload[]>
}> {
  const [workflowDrafts, latestRuleRuns, companyTools, modelCatalog, restartCheck] = await Promise.all([
    typeof runtime.pelagoPipelines?.listDrafts === 'function'
      ? readPipelinesDbSource(() => runtime.pelagoPipelines.listDrafts())
      : Promise.resolve<OverviewReadResult<readonly PelagoWorkflowDraft[]>>({ ok: false }),
    typeof runtime.ztcEvents?.engine?.latestRuleRuns === 'function'
      ? readEventsDbSource(runtime.ztcEvents, {}, () => runtime.ztcEvents.engine.latestRuleRuns())
      : Promise.resolve<OverviewReadResult<ZtcEventRuleLastRuns>>({ ok: false }),
    readAsyncSource(() => (deps.listCompanyTools ? deps.listCompanyTools(runtime) : listCompanyTools(runtime))),
    readAsyncSource(() =>
      deps.buildModelCatalog
        ? deps.buildModelCatalog(runtime)
        : buildPelagoModelCatalog(runtime, { includeExcluded: false })
    ),
    readAsyncSource(() =>
      deps.readRestartCheckReport
        ? deps.readRestartCheckReport(runtime)
        : getPelagoRestartCheckReport(runtime, { runIfMissing: false })
    )
  ])

  const automations = readSyncSource((): readonly Automation[] => {
    if (typeof runtime.listAutomationsForScope !== 'function') {
      throw new Error('unavailable')
    }
    return runtime.listAutomationsForScope().automations
  })
  const automationRunsById: OverviewReadResult<ReadonlyMap<string, readonly AutomationRun[]>> =
    !automations.ok
      ? { ok: true, value: new Map() }
      : readSyncSource(() => {
          if (typeof runtime.listAutomationRunsByAutomation !== 'function') {
            throw new Error('unavailable')
          }
          return runtime.listAutomationRunsByAutomation(automations.value.map((a) => a.id))
        })
  const externalCliAsks = readSyncSource(() =>
    deps.listPendingExternalAsks
      ? deps.listPendingExternalAsks()
      : agentHookServer.externalPreToolUseGate.listPendingAsks()
  )
  const statusRows = readSyncSource((): readonly AgentStatusIpcPayload[] => {
    if (typeof runtime.getAgentStatusSnapshotFn !== 'function') {
      throw new Error('unavailable')
    }
    return runtime.getAgentStatusSnapshotFn()
  })

  return {
    workflowDrafts,
    latestRuleRuns,
    companyTools,
    modelCatalog,
    restartCheck,
    automations,
    automationRunsById,
    externalCliAsks,
    statusRows
  }
}
