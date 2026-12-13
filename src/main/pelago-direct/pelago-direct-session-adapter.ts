// In-process `StructuredAgentRuntimeAdapter` implementation for Pelago Direct (zero child CLI spawned).
import { randomUUID } from 'node:crypto'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type {
  AgentSessionExecutionLocation,
  AgentSessionRecord
} from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import type {
  PelagoModelBudget,
  PelagoRoutableTier
} from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { toolFreeSession } from '../bots/bot-look-around-policy'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import { linkedSkillsSection } from '../native-chat/native-chat-skill-roots'
import type {
  AgentSessionAcquisition,
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionAdapter,
  StructuredAgentSessionLifecycleEvent
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { AgentSessionPreSpawnError } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { StructuredAgentRuntimeAdapter } from '../runtime/agent-session/installation/structured-agent-runtime-registration-types'
import { resolveAgentSessionLaunchDirectory } from '../runtime/agent-session/launch/agent-session-launch-directory'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import {
  collectActiveModelFabricVaultSecrets,
  listPelagoDirectModelOptions
} from './pelago-direct-model-catalog'
import { PelagoDirectSession } from './pelago-direct-session-state'
import { generateDirectShortText } from './pelago-direct-session-turn-helpers'

export function supportsPelagoDirectLocation(location: AgentSessionExecutionLocation): boolean {
  // Require native local host (refuse WSL workspaces cleanly rather than running Windows PowerShell).
  return isNativeLocalLocation(location)
}

export type PelagoDirectAdapterDeps = {
  sources: StructuredAgentLaunchSources
  reads: (
    sessionId: string
  ) => Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>
  readRecord: (sessionId: string) => AgentSessionRecord | null
  readBotForSession?: (sessionId: string, record: AgentSessionRecord | null) => Bot | null
  readGlobalDefaultModelFabric?: () => ModelFabricSelectionRef | null
  resolveBotBudget?: (bot: Bot) => Promise<PelagoModelBudget | undefined>
  resolveBotAllowedTiers?: (bot: Bot) => Promise<readonly PelagoRoutableTier[]>
  readSessionActsForOwner?: (sessionId: string) => boolean
  saveVerifiedArtifact?: (artifact: PelagoVerifiedArtifact) => Promise<PelagoVerifiedArtifact>
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
}

export class PelagoDirectSessionAdapter implements StructuredAgentRuntimeAdapter {
  private readonly sessions = new Map<string, PelagoDirectSession>()
  private readonly acquiring = new Map<string, AbortController>()

  constructor(private readonly deps: PelagoDirectAdapterDeps) {}

  supportsLocation = supportsPelagoDirectLocation
  supportsCreate: NonNullable<StructuredAgentSessionAdapter['supportsCreate']> = (
    location,
    agent
  ) => agent === 'pelago-direct' && this.supportsLocation(location)

  async acquire(input: StructuredAgentSessionAcquireInput): Promise<AgentSessionAcquisition> {
    const id = input.identity.sessionId
    if (this.acquiring.has(id) || this.sessions.has(id)) {
      throw new AgentSessionPreSpawnError(new Error('Pelago Direct session already active'))
    }
    const startAbort = new AbortController()
    const onInputAbort = (): void => startAbort.abort(input.signal?.reason)
    input.signal?.addEventListener('abort', onInputAbort, { once: true })
    if (input.signal?.aborted) {
      startAbort.abort(input.signal.reason)
    }
    this.acquiring.set(id, startAbort)
    let spawnedNotified = false
    try {
      if (startAbort.signal.aborted) {
        throw new AgentSessionPreSpawnError(new Error('Pelago Direct closed while starting'))
      }
      const sink = input.events
      if (!sink) {
        throw new AgentSessionPreSpawnError(new Error('Pelago Direct requires an event sink'))
      }
      const record = this.deps.readRecord(id)
      if (!record) {
        throw new AgentSessionPreSpawnError(new Error('Session record not found'))
      }
      const launchDirectory = await resolveAgentSessionLaunchDirectory(
        {
          resolveWorkspacePath: this.deps.sources.resolveWorkspacePath,
          store: this.deps.sources.store
        },
        record
      )
      await this.deps.sources.prepareLaunch?.(record, launchDirectory)
      const readOnlyMode = this.deps.sources.readOnlySession?.(id) ?? null
      let skillsPrompt: string | null = null
      if (!toolFreeSession(readOnlyMode) && this.deps.sources.resolveLinkedSkills) {
        const linked = await this.deps.sources.resolveLinkedSkills(record)
        skillsPrompt = linkedSkillsSection(linked.projects, linked.projects)
      }
      const standingInstructions =
        (await this.deps.sources.resolveInstructions?.(
          record,
          launchDirectory,
          skillsPrompt,
          true
        )) ?? null
      if (startAbort.signal.aborted) {
        throw new AgentSessionPreSpawnError(new Error('Pelago Direct closed while starting'))
      }
      const generation = randomUUID()
      const processIdentity = {
        pid: process.pid,
        hostId: input.identity.hostId,
        spawnToken: input.spawnToken,
        processStartTimeMs: null
      }
      const initialBotId = this.deps.readBotForSession?.(id, record)?.id ?? null
      const session = new PelagoDirectSession({
        ...this.deps,
        sessionId: id,
        fence: input.fence,
        spawnToken: input.spawnToken,
        generation,
        launchDirectory,
        sink,
        reads: () => this.deps.reads(id),
        readRecord: () => this.deps.readRecord(id),
        readBot: () => this.deps.readBotForSession?.(id, this.deps.readRecord(id)) ?? null,
        initialBotId,
        readActsForOwner: () => {
          const liveBot = this.deps.readBotForSession?.(id, this.deps.readRecord(id)) ?? null
          if (initialBotId !== null && (!liveBot || liveBot.id !== initialBotId)) {
            return false
          }
          return this.deps.readSessionActsForOwner
            ? this.deps.readSessionActsForOwner(id)
            : initialBotId === null && liveBot === null
        },
        readOnlyMode,
        standingInstructions,
        initialOptions: input.options ?? {},
        initialPermissionMode: input.permissionMode
      })
      this.sessions.set(id, session)
      await input.onSpawned?.(processIdentity)
      spawnedNotified = true
      if (startAbort.signal.aborted) {
        await session.close(false, 'Pelago Direct aborted during start')
        throw new Error('Pelago Direct closed while starting')
      }
      return { process: processIdentity, acquisitionGeneration: generation }
    } catch (error) {
      if (!spawnedNotified) {
        this.sessions.delete(id)
        throw error instanceof AgentSessionPreSpawnError
          ? error
          : new AgentSessionPreSpawnError(error)
      }
      throw error
    } finally {
      input.signal?.removeEventListener('abort', onInputAbort)
      this.acquiring.delete(id)
    }
  }

  open: StructuredAgentSessionAdapter['open'] = async (input) => {
    const session = this.sessions.get(input.sessionId)
    if (
      !session ||
      session.deps.fence !== input.fence ||
      session.deps.generation !== input.acquisitionGeneration
    ) {
      throw new Error('Pelago Direct session changed before opening')
    }
    const latestPerm = input.permissionMode?.()
    if (latestPerm) {
      session.permissionChoice = latestPerm
    }
    return session.open()
  }

  dispatch: StructuredAgentSessionAdapter['dispatch'] = async (input) => {
    const session = this.requireLive(input.sessionId, input.fence)
    return session.dispatch({
      ...input,
      isCurrent: () =>
        this.sessions.get(input.sessionId) === session && (input.isCurrent?.() ?? true)
    })
  }

  answerPrompt: StructuredAgentSessionAdapter['answerPrompt'] = (input) =>
    this.requireLive(input.sessionId, input.fence).answerPrompt(
      input.itemId,
      input.response,
      input.commit
    )

  routePromptCancel: NonNullable<StructuredAgentSessionAdapter['routePromptCancel']> = (input) =>
    input.prompt.kind === 'question' ? { kind: 'stop' } : { kind: 'dismiss' }

  dismissPrompt: NonNullable<StructuredAgentSessionAdapter['dismissPrompt']> = (input) =>
    this.requireLive(input.sessionId, input.fence).dismissPrompt(
      input.itemId,
      input.commit,
      input.answer !== false
    )

  supportsTurnInterrupt = (): boolean => true
  interruptTurn: NonNullable<StructuredAgentSessionAdapter['interruptTurn']> = async (input) =>
    this.requireLive(input.sessionId, input.fence).interruptActiveTurn(input.turnId)
  cancelTurn: StructuredAgentSessionAdapter['cancelTurn'] = async (input) =>
    this.requireLive(input.sessionId, input.fence).interruptActiveTurn(input.turnId)

  awaitStoppedRequestEnd: NonNullable<StructuredAgentSessionAdapter['awaitStoppedRequestEnd']> =
    async (id, stoppedAt) => {
      await this.sessions.get(id)?.awaitTurnEnd(Math.max(200, stoppedAt + 2_000 - Date.now()))
    }

  setOption: StructuredAgentSessionAdapter['setOption'] = async (input) =>
    this.requireLive(input.sessionId, input.fence).setOption(input.key, input.value)
  canSetOptionWhileIdle = (): boolean => true

  applyPermissionMode: NonNullable<StructuredAgentSessionAdapter['applyPermissionMode']> = async (
    input
  ) => {
    this.requireLive(input.sessionId, input.fence).permissionChoice = input.mode
  }
  runningPermissionMode = (id: string): AgentChatPermissionChoice | undefined =>
    this.sessions.get(id)?.permissionChoice

  readOptions: NonNullable<StructuredAgentSessionAdapter['readOptions']> = async (input) => {
    const session = this.requireLive(input.sessionId, input.fence)
    const { models } = await listPelagoDirectModelOptions(
      this.deps.readGlobalDefaultModelFabric?.()
    )
    return { current: Object.fromEntries(session.selected), models }
  }

  /** Live `/mcp` status & reconnect handler for Pelago Direct sessions. */
  manageMcp: NonNullable<StructuredAgentSessionAdapter['manageMcp']> = async (
    record,
    operation
  ) => {
    const session = this.sessions.get(record.sessionId)
    if (!session || session.closed) {
      return { status: 'not-running' }
    }
    const vaultSecrets =
      operation.action === 'reconnect'
        ? await collectActiveModelFabricVaultSecrets().catch(() => [])
        : []
    return session.mcpBridge.manageMcp(operation, {
      bot: session.deps.readBot(),
      readBot: session.deps.readBot,
      readActsForOwner: session.deps.readActsForOwner,
      worktreeId: record.location.workspaceId,
      readOnlyMode: session.deps.readOnlyMode,
      vaultSecrets
    })
  }

  /** CLI-free independent text generation (e.g. automatic chat naming) over Model Fabric `completeIrText`. */
  generateText: NonNullable<StructuredAgentSessionAdapter['generateText']> = (input) =>
    generateDirectShortText({
      ...input,
      globalDefaultModelFabric: this.deps.readGlobalDefaultModelFabric?.()
    })

  holdsDispatch = (id: string): boolean => this.sessions.get(id)?.holdsDispatch ?? false
  heldSends = (id: string): ReadonlySet<string> | undefined => this.sessions.get(id)?.heldSends
  liveTurnId = (id: string): string | null | undefined => this.sessions.get(id)?.liveTurnId
  confirmIdle = async (id: string): Promise<'idle' | 'busy' | 'unknown'> => {
    const session = this.sessions.get(id)
    return !session || session.closed || !session.holdsDispatch ? 'idle' : 'busy'
  }
  holdsLiveProviderProcess = (id: string, generation: string): boolean => {
    const session = this.sessions.get(id)
    return Boolean(session && session.deps.generation === generation && !session.closed)
  }

  closeSession = (id: string): Promise<boolean> => this.closeAndRemove(id, true)
  forceCloseSession = (id: string): Promise<boolean> =>
    this.closeAndRemove(id, false, 'Pelago Direct event sink failed')
  disposeSession = (id: string): Promise<boolean> => this.closeAndRemove(id, true)
  releaseAcquisition = (input: { sessionId: string }): Promise<boolean> =>
    this.closeAndRemove(input.sessionId, true)
  hasOwnedAcquisition = (id: string): boolean => this.sessions.has(id) || this.acquiring.has(id)

  acknowledgeSessionRelease(id: string): void {
    if (this.sessions.get(id)?.closed) {
      this.sessions.delete(id)
    }
  }

  async closeAll(): Promise<void> {
    for (const ctrl of this.acquiring.values()) {
      ctrl.abort('adapter-close-all')
    }
    await Promise.all(Array.from(this.sessions.keys(), (id) => this.closeAndRemove(id, true)))
  }

  private async closeAndRemove(id: string, requested: boolean, reason?: string): Promise<boolean> {
    this.acquiring.get(id)?.abort('session-close')
    const session = this.sessions.get(id)
    if (!session) {
      return false
    }
    await session.close(requested, reason)
    this.sessions.delete(id)
    return true
  }

  private requireLive(id: string, fence: number): PelagoDirectSession {
    const session = this.sessions.get(id)
    if (!session || session.deps.fence !== fence || session.closed || !session.opened) {
      throw new Error('Pelago Direct session is not live under this fence')
    }
    return session
  }
}
