// Helper utilities for Pelago Direct session turn identity, rejection words, and budget locking.
import { randomUUID } from 'node:crypto'
import { agentSessionFailureFact } from '../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../shared/agent-session/failures/agent-session-failure-words'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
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
import {
  mergeReadonlyAllowedDirs,
  type RegisteredReadableWorkspace
} from '../bots/pelago-registered-workspaces'
import { evaluateLayeredBotBudgetStatus } from '../bots/pelago-model-routing/pelago-layered-budget'
import { getHostModelFabricService } from '../model-fabric/model-fabric-runtime-service'
import type {
  AgentSessionDispatchOutcome,
  StructuredAgentSessionLifecycleEvent
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import {
  formatPelagoDirectModelOptionId,
  listPelagoDirectModelOptions,
  resolvePelagoDirectSelection
} from './pelago-direct-model-catalog'
import { discoverPelagoDirectSkills } from './pelago-direct-skills'

export function buildDirectEndedLifecycleEvent(args: {
  sessionId: string
  fence: number
  generation: string
  requested: boolean
  reason: string
}): StructuredAgentSessionLifecycleEvent {
  return {
    type: 'ended', sessionId: args.sessionId, reason: args.reason,
    cause: args.requested ? 'requested-close' : 'unexpected-exit',
    processExit: { root: 'exited', workload: 'exited' },
    fence: args.fence, acquisitionGeneration: args.generation, observedAt: Date.now()
  }
}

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

export function createCompactionNoticeGate(): (floorKey: string, count: number) => boolean {
  let prev: { floor: string; count: number } | null = null
  return (floorKey, count) => {
    if (count <= 0) {
      return false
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
): (() => string | null) | undefined {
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
  return () => {
    const status = evaluateLayeredBotBudgetStatus({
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
  initialBot:
    | (Pick<Bot, 'id' | 'paused'> &
        Partial<Pick<Bot, 'inheritSharedSkills' | 'inheritSharedMemory'>>)
    | null
  actsForOwner: boolean
  signal?: AbortSignal
  sources: StructuredAgentLaunchSources
  listRegisteredWorkspaces?: () => Promise<readonly RegisteredReadableWorkspace[]>
  botsRoot?: string
}): Promise<{
  readOnlyMode: ReadOnlySessionMode | null
  standingInstructions: string | null
  botToolsToken: string | undefined
  readonlyAllowedDirs: string[]
  readonlyAllowedWorkspaces: readonly RegisteredReadableWorkspace[]
}> {
  await args.sources.prepareLaunch?.(args.record, args.launchDirectory)
  const readOnlyMode = args.sources.readOnlySession?.(args.sessionId) ?? null
  let skillsPrompt: string | null = null
  let readonlyAllowedDirs: string[] = []
  let readonlyAllowedWorkspaces: readonly RegisteredReadableWorkspace[] = []
  if (!toolFreeSession(readOnlyMode)) {
    const linked = args.sources.resolveLinkedSkills
      ? await args.sources.resolveLinkedSkills(args.record)
      : { root: null, projects: [] }
    const discovered = await discoverPelagoDirectSkills({
      launchDirectory: args.launchDirectory,
      initialBot: args.initialBot,
      linkedProjects: linked.projects,
      botsRoot: args.botsRoot
    })
    skillsPrompt = discovered.skillsPrompt
    readonlyAllowedDirs = discovered.readonlyAllowedDirs
    if (args.initialBot !== null && args.actsForOwner === true && args.listRegisteredWorkspaces) {
      readonlyAllowedWorkspaces = await args.listRegisteredWorkspaces().catch(() => [])
      readonlyAllowedDirs = mergeReadonlyAllowedDirs(readonlyAllowedDirs, readonlyAllowedWorkspaces)
    }
  }
  const standingInstructions =
    (await args.sources.resolveInstructions?.(
      args.record,
      args.launchDirectory,
      skillsPrompt,
      true
    )) ?? null
  let botToolsToken: string | undefined
  if (
    !args.signal?.aborted && args.initialBot !== null && !args.initialBot.paused &&
    args.actsForOwner === true && readOnlyMode === null && args.sources.resolveToolServers
  ) {
    try {
      const tools = await args.sources.resolveToolServers(args.record, args.launchDirectory, false, args.spawnToken)
      botToolsToken =
        (tools?.env ? readInjectedBotToken(tools.env) : undefined) ??
        (tools?.commandEnv ? readInjectedBotToken(tools.commandEnv) : undefined)
    } catch (error) {
      console.warn('[pelago-direct] bot tools token could not be resolved; continuing without bot CLI token', error)
    }
  }
  return { readOnlyMode, standingInstructions, botToolsToken, readonlyAllowedDirs, readonlyAllowedWorkspaces }
}

/** CLI-free short text generation (e.g., automatic chat naming) over Model Fabric `completeIrText`. */
export async function generateDirectShortText(input: {
  prompt: string
  shouldExecute?: () => boolean
  botId?: string
  explicitUserModelOption?: string
  recordModelFabric?: AgentSessionRecord['modelFabric']
  botModelFabric?: Bot['modelFabric']
  savedModelOption?: string
  globalDefaultModelFabric?: ModelFabricSelectionRef | null
}): Promise<string | null> {
  if (input.shouldExecute && !input.shouldExecute()) {
    return null
  }
  const resolved = await resolvePelagoDirectSelection(input)
  if (!resolved) {
    return null
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort('generate-text-timeout'), 15_000)
  timer.unref()
  try {
    const res = await getHostModelFabricService().completeIrText(
      {
        sessionId: `pd-name:${randomUUID()}`, ...(input.botId ? { botId: input.botId } : {}),
        agent: 'pelago-direct', selection: resolved.selection, routingSource: 'pelago-direct-naming', signal: controller.signal
      },
      {
        model: resolved.selection.modelId, system: [], tools: [], maxTokens: 120, stream: false,
        messages: [{ role: 'user', parts: [{ kind: 'text', text: input.prompt }] }]
      }
    )
    return res.text.trim() || null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}
