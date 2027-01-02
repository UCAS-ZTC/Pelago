// Helper utilities for Pelago Direct session turn identity, rejection words, and budget locking.
import { randomUUID } from 'node:crypto'
import { agentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { isFailClosedLocked } from '../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelBudget,
  PelagoModelPolicy
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import { toolFreeSession, type ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import {
  mergeReadonlyAllowedDirs,
  type RegisteredReadableWorkspace
} from '../bots/pelago-registered-workspaces'
import {
  appendSharedDeliverablesSection,
  mergeUniqueAllowedDirs,
  resolveSharedDeliverableZonesForBot,
  splitSharedDeliverableDirs
} from '../bots/pelago-shared-deliverables'
import { evaluateLayeredBotBudgetStatus } from '../bots/pelago-model-routing/pelago-layered-budget'
import type { AgentSessionDispatchOutcome } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import {
  formatPelagoDirectModelOptionId,
  listPelagoDirectModelOptions,
  resolvePelagoDirectSelection
} from './pelago-direct-model-catalog'
import {
  buildDirectEndedLifecycleEvent,
  mergeSessionExtraReadPlaces,
  resolveLaunchBotToolsToken
} from './pelago-direct-session-extra-reads'
import { discoverPelagoDirectSkills } from './pelago-direct-skills'
export { buildDirectEndedLifecycleEvent }
export { generateDirectShortText } from './pelago-direct-turn-prompts'

export async function raceWithUnrefTimeout(
  promise: Promise<void>,
  timeoutMs: number
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      promise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, timeoutMs))
        timer.unref()
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

export async function loadPelagoDirectOpenCatalog(input: {
  explicitUserModelOption?: string
  recordModelFabric?: AgentSessionRecord['modelFabric']
  botModelFabric?: Bot['modelFabric']
  savedModelOption?: string
  globalDefaultModelFabric?: ModelFabricSelectionRef | null
}) {
  const { models, defaultModelId } = await listPelagoDirectModelOptions(
    input.globalDefaultModelFabric
  )
  const resolved = await resolvePelagoDirectSelection(input)
  const nextModel = resolved
    ? formatPelagoDirectModelOptionId(resolved.selection.providerId, resolved.selection.modelId)
    : defaultModelId && !input.savedModelOption
      ? defaultModelId
      : null
  return { models, defaultModelId, nextModel }
}

export function buildDirectProviderHandleLink(
  sessionId: string,
  fence: number,
  record: AgentSessionRecord | null | undefined
): { newConversation: boolean; link: AgentSessionProviderHandleLink } {
  const priorHead = record?.providerHandleChain.at(-1)
  const resumed = Boolean(
    priorHead &&
    priorHead.handle.agent === 'pelago-direct' &&
    priorHead.handle.transport === 'pelago-direct'
  )
  return {
    newConversation: !resumed,
    link: {
      // Handle link IDs must match `^[A-Za-z0-9_-]{1,128}$` (no colons).
      linkId: `pd_${randomUUID()}`,
      handle: {
        agent: 'pelago-direct',
        transport: 'pelago-direct',
        nativeId: resumed && priorHead ? priorHead.handle.nativeId : sessionId
      },
      origin: resumed ? 'resumed' : 'created',
      mintedAtFence: fence,
      observedAt: Date.now()
    }
  }
}

export function rejectDirectDispatch(
  kind: 'providerExited' | 'attachmentUnreadable' | 'writeFailed' | 'queueFull' | 'modelNotSelected'
): AgentSessionDispatchOutcome {
  return {
    state: 'rejected',
    ...agentSessionFailureWords(agentSessionFailureFact(kind), {
      agentName: 'Pelago Direct',
      surface: 'rejection'
    })
  }
}

export function extractDirectUserText(body: AgentJournalMessageItem): string {
  return body.blocks
    .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
    .trim()
}

export function createCompactionNoticeGate(): (
  floorKey: string,
  count: number,
  priorJournalCompactedCount?: number
) => boolean {
  let prev: { floor: string; count: number } | null = null
  return (floorKey, count, priorJournalCompactedCount) => {
    if (count <= 0) {
      return false
    }
    if (!prev && priorJournalCompactedCount && priorJournalCompactedCount > 0) {
      prev = { floor: floorKey, count: priorJournalCompactedCount }
    }
    if (!prev || prev.floor !== floorKey || count - prev.count >= 10) {
      prev = { floor: floorKey, count }
      return true
    }
    return false
  }
}

export function buildDirectBudgetCheck(
  bot: Bot | null,
  budget: PelagoModelBudget | undefined,
  companyPolicy: PelagoModelPolicy | null | undefined,
  emitSoftWarn: (text: string) => void,
  options?: {
    departments?: readonly PelagoDepartmentRecord[]
    departmentsUnavailable?: boolean
    allBots?: readonly Bot[]
  }
): (() => Promise<string | null>) | undefined {
  const departments = options?.departments ?? []
  const departmentsUnavailable = options?.departmentsUnavailable === true
  const allBots = options?.allBots ?? (bot ? [bot] : [])
  const hasDeptBudget = departments.some((dept) => Boolean(dept.modelPolicy?.budget))
  if (
    !budget &&
    !companyPolicy?.budget &&
    !hasDeptBudget &&
    !isFailClosedLocked(companyPolicy) &&
    !(departmentsUnavailable && bot !== null)
  ) {
    return undefined
  }
  let warned = false
  return async () => {
    const status = await evaluateLayeredBotBudgetStatus({
      bot,
      companyPolicy,
      departments,
      departmentsUnavailable,
      allBots,
      effectiveBudget: budget
    })
    const reasonText = status.reasons.join('; ')
    if (status.hardLocked) {
      return reasonText || 'Budget hard cap reached; pausing further model calls.'
    }
    if (status.softWarn && !warned) {
      warned = true
      emitSoftWarn(reasonText || 'Approaching configured spend budget limit.')
    }
    return null
  }
}

/** Resolves standing instructions, read-only mode, read-only skill dirs, and a session-scoped bot tools token. */
export async function prepareDirectSessionLaunchContext(args: {
  sessionId: string
  record: AgentSessionRecord
  launchDirectory: string
  spawnToken: string
  initialBot: Bot | (Pick<Bot, 'id' | 'paused'> & Partial<Pick<Bot, 'inheritSharedSkills' | 'inheritSharedMemory' | 'org'>>) | null
  isBotHomeSession?: boolean
  actsForOwner: boolean
  signal?: AbortSignal
  sources: StructuredAgentLaunchSources
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  resolveSessionExtraReadPlaces?: (
    sessionId: string
  ) => Promise<{ dirs: string[]; files: string[]; writeScope?: ExternalWriteScope }>
  botsRoot?: string
}): Promise<{
  readOnlyMode: ReadOnlySessionMode | null
  standingInstructions: string | null
  botToolsToken: string | undefined
  readonlyAllowedDirs: string[]
  readonlyAllowedFiles: string[]
  writableAllowedDirs: string[]
  readonlyAllowedWorkspaces: readonly RegisteredReadableWorkspace[]
}> {
  await args.sources.prepareLaunch?.(args.record, args.launchDirectory)
  const readOnlyMode = args.sources.readOnlySession?.(args.sessionId) ?? null
  let skillsPrompt: string | null = null
  let readonlyAllowedDirs: string[] = []
  let readonlyAllowedFiles: string[] = []
  let writableAllowedDirs: string[] = []
  let readonlyAllowedWorkspaces: readonly RegisteredReadableWorkspace[] = []
  let sharedZones: Awaited<ReturnType<typeof resolveSharedDeliverableZonesForBot>> = []
  const isBotHomeSession = args.isBotHomeSession ?? (args.initialBot !== null && !args.record.personaBotId)
  const personaUnavailable =
    !isBotHomeSession &&
    Boolean(args.record.personaBotId) &&
    (args.initialBot === null || args.initialBot.paused)
  if (!toolFreeSession(readOnlyMode) && !personaUnavailable) {
    const linked = args.sources.resolveLinkedSkills
      ? await args.sources.resolveLinkedSkills(args.record)
      : { root: null, projects: [] }
    // Pass `initialBot` directly (including persona-bound / bot-spawned workers) so bot/worker sessions
    // honor `inheritSharedSkills` and NEVER inherit owner-private `~/.agents/skills` or `~/.claude/skills`.
    const discovered = await discoverPelagoDirectSkills({
      launchDirectory: args.launchDirectory,
      initialBot: args.initialBot,
      linkedProjects: linked.projects,
      listDepartments: args.listDepartments,
      botsRoot: args.botsRoot
    })
    skillsPrompt = discovered.skillsPrompt
    readonlyAllowedDirs = discovered.readonlyAllowedDirs
    if (
      isBotHomeSession &&
      args.initialBot !== null &&
      !args.initialBot.paused &&
      args.actsForOwner === true
    ) {
      if (args.listRegisteredWorkspaces) {
        readonlyAllowedWorkspaces = await args.listRegisteredWorkspaces().catch(() => [])
        readonlyAllowedDirs = mergeReadonlyAllowedDirs(readonlyAllowedDirs, readonlyAllowedWorkspaces)
      }
      const departments = args.listDepartments ? await args.listDepartments().catch(() => []) : []
      sharedZones = await resolveSharedDeliverableZonesForBot({
        bot: args.initialBot as Bot,
        actsForOwner: true,
        sessionId: args.sessionId,
        departments,
        botsRoot: args.botsRoot
      }).catch(() => [])
      const split = splitSharedDeliverableDirs(sharedZones)
      writableAllowedDirs = split.writableDirs
      readonlyAllowedDirs = mergeUniqueAllowedDirs(readonlyAllowedDirs, split.readonlyDirs)
      const mergedExtra = await mergeSessionExtraReadPlaces({
        sessionId: args.sessionId,
        readOnlyMode,
        readonlyAllowedDirs,
        resolveSessionExtraReadPlaces: args.resolveSessionExtraReadPlaces
      })
      readonlyAllowedDirs = mergedExtra.readonlyAllowedDirs
      readonlyAllowedFiles = mergedExtra.readonlyAllowedFiles
    }
  }
  const baseInstructions =
    (await args.sources.resolveInstructions?.(
      args.record,
      args.launchDirectory,
      skillsPrompt,
      true
    )) ?? null
  const standingInstructions = baseInstructions?.includes('### Shared Deliverable Workspaces')
    ? baseInstructions
    : appendSharedDeliverablesSection(baseInstructions, sharedZones)
  const botToolsToken =
    !args.signal?.aborted &&
    isBotHomeSession &&
    args.initialBot !== null &&
    !args.initialBot.paused &&
    args.actsForOwner === true &&
    readOnlyMode === null
      ? await resolveLaunchBotToolsToken(args)
      : undefined
  return { readOnlyMode, standingInstructions, botToolsToken, readonlyAllowedDirs, readonlyAllowedFiles, writableAllowedDirs, readonlyAllowedWorkspaces }
}
