// In-process `StructuredAgentRuntimeAdapter` implementation for Pelago Direct (zero child CLI spawned).
import { randomUUID } from 'node:crypto'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { parseExecutionHostId, UNRESOLVED_OWNER_HOST_ID } from '../../shared/execution-host/execution-host'
import type { AgentSessionExecutionLocation } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { registerSessionWorkspaceBridge, unregisterSessionWorkspaceBridge } from './workspace-bridge/direct-workspace-bridge'
import { createDirectWorkspaceBridgeForRecord } from './workspace-bridge/local-workspace-bridge'
import type { AgentSessionAcquisition, StructuredAgentSessionAcquireInput, StructuredAgentSessionAdapter } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { AgentSessionPreSpawnError } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { StructuredAgentRuntimeAdapter } from '../runtime/agent-session/installation/structured-agent-runtime-registration-types'
import { resolveAgentSessionLaunchDirectory } from '../runtime/agent-session/launch/agent-session-launch-directory'
import { collectActiveModelFabricVaultSecrets, listPelagoDirectModelOptions } from './pelago-direct-model-catalog'
import { createDirectActsForOwnerReader, withDirectBotTokenSecret } from './pelago-direct-bot-token'
import { runPelagoDirectManualCompaction } from './pelago-direct-manual-compaction'
import { PelagoDirectSession } from './pelago-direct-session-state'
import { generateDirectShortText, prepareDirectSessionLaunchContext } from './pelago-direct-session-turn-helpers'
import { refreshDirectStandingInstructions } from './pelago-direct-standing-instructions'
import type { PelagoDirectAdapterDeps } from './pelago-direct-session-types'

export type { PelagoDirectAdapterDeps }

export function supportsPelagoDirectLocation(location: AgentSessionExecutionLocation): boolean {
  const parsed = parseExecutionHostId(location.executionHostId)
  return parsed !== null && parsed.id !== UNRESOLVED_OWNER_HOST_ID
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
        { resolveWorkspacePath: this.deps.sources.resolveWorkspacePath, store: this.deps.sources.store },
        record
      )
      const bridge = createDirectWorkspaceBridgeForRecord(record, launchDirectory)
      if (bridge.kind !== 'local' || record.workspaceTarget) {
        await bridge.assertDirectoryExists(startAbort.signal)
      }
      registerSessionWorkspaceBridge(id, bridge)
      const initialBot = this.deps.readBotForSession?.(id, record) ?? null
      const isBotHomeSession = this.deps.isBotHome
        ? this.deps.isBotHome(record.location.workspaceId)
        : initialBot !== null && !record.personaBotId
      const initialBotId = isBotHomeSession ? (initialBot?.id ?? null) : null
      const readBot = (): Bot | null =>
        this.deps.readBotForSession?.(id, this.deps.readRecord(id)) ?? null
      const readActsForOwner = createDirectActsForOwnerReader({
        sessionId: id,
        initialBotId,
        readLiveBot: isBotHomeSession ? readBot : () => null,
        readSessionActsForOwner: this.deps.readSessionActsForOwner
      })
      const launchCtx = await prepareDirectSessionLaunchContext({
        sessionId: id, record, launchDirectory, spawnToken: input.spawnToken, initialBot,
        isBotHomeSession,
        actsForOwner: readActsForOwner(), signal: startAbort.signal,
        sources: this.deps.sources, listDepartments: this.deps.listDepartments,
        listRegisteredWorkspaces: this.deps.listRegisteredWorkspaces
      })
      const { readOnlyMode, standingInstructions, botToolsToken, readonlyAllowedDirs, writableAllowedDirs, readonlyAllowedWorkspaces } = launchCtx
      if (startAbort.signal.aborted) {
        throw new AgentSessionPreSpawnError(new Error('Pelago Direct closed while starting'))
      }
      const generation = randomUUID()
      const processIdentity = { pid: process.pid, hostId: input.identity.hostId, spawnToken: input.spawnToken, processStartTimeMs: null }
      const { isAttachmentUploadClaimed: checkUploadClaimed, ...restDeps } = this.deps
      const session = new PelagoDirectSession({
        ...restDeps,
        sessionId: id,
        fence: input.fence,
        spawnToken: input.spawnToken,
        generation,
        launchDirectory,
        sink,
        reads: () => this.deps.reads(id),
        readRecord: () => this.deps.readRecord(id),
        readBot,
        initialBotId,
        isBotHomeSession,
        ...(botToolsToken ? { botToolsToken } : {}),
        ...(checkUploadClaimed
          ? { isAttachmentUploadClaimed: (uploadId: string) => checkUploadClaimed(id, uploadId) }
          : {}),
        readActsForOwner,
        readOnlyMode,
        standingInstructions,
        refreshStandingInstructions: (turnActsForOwner?: boolean) =>
          refreshDirectStandingInstructions({
            sessionId: id, record: this.deps.readRecord(id) ?? record, launchDirectory, readOnlyMode,
            liveBot: readBot(), isBotHomeSession,
            actsForOwner:
              turnActsForOwner === undefined
                ? readActsForOwner()
                : turnActsForOwner && readActsForOwner(),
            fallbackStandingInstructions: standingInstructions,
            fallbackReadonlyAllowedDirs: readonlyAllowedDirs,
            fallbackWritableAllowedDirs: writableAllowedDirs,
            fallbackReadonlyAllowedWorkspaces: readonlyAllowedWorkspaces,
            sources: this.deps.sources, listBots: this.deps.listBots, listDepartments: this.deps.listDepartments,
            listRegisteredWorkspaces: this.deps.listRegisteredWorkspaces, readUiLanguage: this.deps.readUiLanguage
          }),
        readonlyAllowedDirs,
        writableAllowedDirs,
        readonlyAllowedWorkspaces,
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
        unregisterSessionWorkspaceBridge(id)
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

  compact: NonNullable<StructuredAgentSessionAdapter['compact']> = (input) =>
    runPelagoDirectManualCompaction(this.requireLive(input.sessionId, input.fence), input.command)

  answerPrompt: StructuredAgentSessionAdapter['answerPrompt'] = (input) =>
    this.requireLive(input.sessionId, input.fence).answerPrompt(input.itemId, input.response, input.commit)

  routePromptCancel: NonNullable<StructuredAgentSessionAdapter['routePromptCancel']> = (input) =>
    input.prompt.kind === 'question' ? { kind: 'stop' } : { kind: 'dismiss' }

  dismissPrompt: NonNullable<StructuredAgentSessionAdapter['dismissPrompt']> = (input) =>
    this.requireLive(input.sessionId, input.fence).dismissPrompt(input.itemId, input.commit, input.answer !== false)

  supportsTurnInterrupt = (): boolean => true
  interruptTurn: NonNullable<StructuredAgentSessionAdapter['interruptTurn']> = async (input) =>
    this.requireLive(input.sessionId, input.fence).interruptActiveTurn(input.turnId)
  cancelTurn: StructuredAgentSessionAdapter['cancelTurn'] = async (input) =>
    this.requireLive(input.sessionId, input.fence).interruptActiveTurn(input.turnId)

  awaitStoppedRequestEnd: NonNullable<StructuredAgentSessionAdapter['awaitStoppedRequestEnd']> = async (id, stoppedAt) => {
    await this.sessions.get(id)?.awaitTurnEnd(Math.max(200, stoppedAt + 2_000 - Date.now()))
  }

  setOption: StructuredAgentSessionAdapter['setOption'] = async (input) =>
    this.requireLive(input.sessionId, input.fence).setOption(input.key, input.value)
  canSetOptionWhileIdle = (): boolean => true

  applyPermissionMode: NonNullable<StructuredAgentSessionAdapter['applyPermissionMode']> = async (input) => {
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

  revokeSessionPermissions: NonNullable<StructuredAgentSessionAdapter['revokeSessionPermissions']> = (
    id
  ) => ({
    revokedCount: this.sessions.get(id)?.revokeToolPermissions() ?? 0
  })

  /** Live `/mcp` status & reconnect handler for Pelago Direct sessions. */
  manageMcp: NonNullable<StructuredAgentSessionAdapter['manageMcp']> = async (
    record,
    operation
  ) => {
    const session = this.sessions.get(record.sessionId)
    if (!session || session.closed) {
      return { status: 'not-running' }
    }
    const baseSecrets =
      operation.action === 'reconnect'
        ? await collectActiveModelFabricVaultSecrets().catch(() => [])
        : []
    const vaultSecrets = withDirectBotTokenSecret(baseSecrets, session.deps.botToolsToken)
    const isHome = session.deps.isBotHomeSession === true
    return session.mcpBridge.manageMcp(operation, {
      bot: isHome ? session.deps.readBot() : null,
      readBot: isHome ? session.deps.readBot : undefined,
      readActsForOwner: session.deps.readActsForOwner,
      listDepartments: session.deps.listDepartments,
      worktreeId: record.location.workspaceId,
      readOnlyMode: session.deps.readOnlyMode,
      vaultSecrets
    })
  }

  /** CLI-free independent text generation (e.g. automatic chat naming) over Model Fabric `completeIrText`. */
  generateText: NonNullable<StructuredAgentSessionAdapter['generateText']> = (input) => {
    const sid = input.sessionId
    const rec = sid ? this.deps.readRecord(sid) : null
    const bot = sid && rec ? (this.deps.readBotForSession?.(sid, rec) ?? null) : null
    return generateDirectShortText({
      ...input, botId: bot?.id, explicitUserModelOption: sid ? this.sessions.get(sid)?.selected.get('model') : undefined,
      recordModelFabric: rec?.modelFabric, botModelFabric: bot?.modelFabric, savedModelOption: rec?.options?.model,
      globalDefaultModelFabric: this.deps.readGlobalDefaultModelFabric?.()
    })
  }

  holdsDispatch = (id: string): boolean => this.sessions.get(id)?.holdsDispatch ?? false
  heldSends = (id: string): ReadonlySet<string> | undefined => this.sessions.get(id)?.heldSends
  liveTurnId = (id: string): string | null | undefined => this.sessions.get(id)?.liveTurnId
  steeringMode = (id: string): 'inject' | 'queue' | undefined => this.sessions.get(id)?.steeringMode
  confirmIdle = async (id: string): Promise<'idle' | 'busy' | 'unknown'> =>
    !this.sessions.get(id) || this.sessions.get(id)!.closed || !this.sessions.get(id)!.holdsDispatch
      ? 'idle'
      : 'busy'
  holdsLiveProviderProcess = (id: string, generation: string): boolean =>
    this.sessions.get(id)?.deps.generation === generation && !this.sessions.get(id)?.closed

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
      unregisterSessionWorkspaceBridge(id)
      return false
    }
    try {
      await session.close(requested, reason)
      return this.sessions.delete(id)
    } finally {
      unregisterSessionWorkspaceBridge(id)
    }
  }

  private requireLive(id: string, fence: number): PelagoDirectSession {
    const session = this.sessions.get(id)
    if (!session || session.deps.fence !== fence || session.closed || !session.opened) {
      throw new Error('Pelago Direct session is not live under this fence')
    }
    return session
  }
}
