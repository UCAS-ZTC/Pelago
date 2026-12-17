import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'

vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        listConversations: () => [],
        listRecords: () => [],
        getConversation: (sessionId: string) =>
          sessionId === 'sess-bot-a'
            ? { location: { workspaceId: 'folder:fw-bot-a' } }
            : sessionId === 'sess-bot-b'
              ? { location: { workspaceId: 'folder:fw-bot-b' } }
              : undefined
      }
    }
  })
}))

import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { BOT_METHODS } from '../methods/bots'
import { BOT_MEMORY_METHODS } from '../methods/bots-memory'
import {
  attachBotCliAuthToContext,
  clearRuntimeMetadataForBotCli,
  getActiveBotCliAuth,
  mintBotCliAuthToken,
  normalizeUserDataKey,
  provisionBotCliRuntimeProfile,
  registerRuntimeMetadataForBotCli,
  revokeBotCliAuthSession,
  runWithBotCliAuth,
  verifyBotCliAuthToken
} from './bot-cli-auth-tokens'
import { prependOrcaCliDirToChildPath } from '../../../cli/launchers/orca-cli-child-path'
import {
  getBotCliDeniedProfileDir,
  sealSharedToolProcessChild,
  sealStructuredSessionChild
} from '../../agent-session/environment/structured-session-child-env'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import { RuntimeRpcRequestAdmission } from './runtime-rpc-request-admission'

const tempDirs: string[] = []
const registeredPaths: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-botcli-sec-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (registeredPaths.length > 0) {
    clearRuntimeMetadataForBotCli(registeredPaths.pop()!)
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeBot(id: string, name: string, chatSessionId: string): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1
  }
}

describe('bot-cli transport auth security, bots.delete ownerOnly, and bots.memory self-only isolation', () => {
  it('prevents isLocalHumanCliCaller bypass even when a bot child clears ORCA_AGENT_SESSION_ID and ORCA_BOT_TOOLS_TOKEN', () => {
    const userDataPath = makeTempDir()
    registeredPaths.push(userDataPath)
    const ownerToken = 'owner-runtime-token-local-0001'
    registerRuntimeMetadataForBotCli(userDataPath, {
      runtimeId: 'rt-test-1',
      transports: [{ kind: 'named-pipe', endpoint: '\\\\.\\pipe\\pelago-test-pipe' }],
      authToken: ownerToken,
      pid: process.pid,
      startedAt: 1
    })

    // Provision isolated bot-cli runtime profile -> contains bot-scoped token, NEVER the owner token
    const provisioned = provisionBotCliRuntimeProfile(userDataPath, 'sess-bot-a')
    expect(provisioned).not.toBeNull()
    const botRuntimeJson = JSON.parse(
      readFileSync(join(provisioned!.profileDir, 'orca-runtime.json'), 'utf8')
    ) as { authToken: string }
    expect(botRuntimeJson.authToken).toBe(provisioned!.token)
    expect(botRuntimeJson.authToken).not.toBe(ownerToken)
    expect(botRuntimeJson.authToken.startsWith('orca_botcli_')).toBe(true)

    const verifiedBotAuth = verifyBotCliAuthToken(botRuntimeJson.authToken)
    expect(verifiedBotAuth).toEqual({ kind: 'session', sessionId: 'sess-bot-a' })

    const botA = makeBot('bot-a', 'Alpha', 'sess-bot-a')
    const fakeRuntime = {
      bots: { enabled: () => true, list: () => [botA] },
      lookAround: { botOfLook: () => null },
      getSessionTabBySessionId: () => undefined,
      getSession: () => undefined
    }
    const cliContext = {
      runtime: fakeRuntime,
      caller: { kind: 'local-cli' as const }
    }

    // With bot-cli auth bound at transport layer, clearing BOTH callerSessionId & botToken STILL resolves botA and NEVER passes isLocalHumanCliCaller!
    runWithBotCliAuth(verifiedBotAuth, () => {
      const resolved = resolveCallerBotFromRpc(cliContext as never, {})
      expect(resolved.isBotCli).toBe(true)
      expect(resolved.callerBot?.id).toBe('bot-a')
      expect(resolved.verifiedSessionId).toBe('sess-bot-a')
      expect(isLocalHumanCliCaller(cliContext as never, {}, resolved)).toBe(false)
    })

    // Real human terminal CLI (no bot-cli auth, no callerSessionId, no pairedDeviceId) STILL works!
    const humanResolved = resolveCallerBotFromRpc(cliContext as never, {})
    expect(Boolean(humanResolved.isBotCli)).toBe(false)
    expect(isLocalHumanCliCaller(cliContext as never, {}, humanResolved)).toBe(true)

    // Revoking the session immediately invalidates its bot-cli token
    revokeBotCliAuthSession('sess-bot-a')
    expect(verifyBotCliAuthToken(botRuntimeJson.authToken)).toBeNull()
  })

  it('authenticates bot-cli tokens in RuntimeRpcRequestAdmission, binds AsyncLocalStorage, and strips pairingAdmin', async () => {
    const userDataPath = makeTempDir()
    registeredPaths.push(userDataPath)
    let seenAuth: unknown = null
    let seenPairingAdmin: unknown = 'unset'
    const fakeDispatcher = {
      dispatch: vi.fn(async (_req: unknown, opts: { pairingAdmin?: unknown }) => {
        seenAuth = getActiveBotCliAuth()
        seenPairingAdmin = opts.pairingAdmin
        return { id: '1', ok: true, result: {} }
      })
    }
    const fakeAdmission = Object.create(RuntimeRpcRequestAdmission.prototype) as {
      authToken: string
      dispatcher: typeof fakeDispatcher
      idleStopFenced: boolean
      candidateFenced: boolean
      admitLongPoll: () => null
      releaseLongPoll: () => void
      ownerPairingAdmin: () => { admin: true }
      handleMessage: (raw: string) => Promise<unknown>
    }
    fakeAdmission.authToken = 'owner-socket-token-999'
    fakeAdmission.dispatcher = fakeDispatcher
    fakeAdmission.idleStopFenced = false
    fakeAdmission.candidateFenced = false
    fakeAdmission.admitLongPoll = () => null
    fakeAdmission.releaseLongPoll = () => {}
    fakeAdmission.ownerPairingAdmin = () => ({ admin: true })

    const { token: botToken } = mintBotCliAuthToken('sess-bot-adm', userDataPath)
    await fakeAdmission.handleMessage(
      JSON.stringify({ id: '1', method: 'pairing.create', authToken: botToken })
    )
    expect(seenAuth).toEqual({ kind: 'session', sessionId: 'sess-bot-adm' })
    expect(seenPairingAdmin).toBeUndefined()

    // Owner token still receives pairingAdmin and null botCliAuth
    await fakeAdmission.handleMessage(
      JSON.stringify({ id: '2', method: 'pairing.create', authToken: 'owner-socket-token-999' })
    )
    expect(seenAuth).toBeNull()
    expect(seenPairingAdmin).toEqual({ admin: true })
  })

  it('requires ownerOnly for bots.delete and enforces self-only + accurate bot attribution on bots.memory.*', async () => {
    const botA = makeBot('bot-a', 'Alpha', 'sess-bot-a')
    const botB = makeBot('bot-b', 'Beta', 'sess-bot-b')
    const forgetMock = vi.fn(async () => true)
    const changeMock = vi.fn(async () => {})
    const undoMock = vi.fn(async () => true)
    const deleteMock = vi.fn(async () => ({ deleted: true }))
    const runtime = {
      bots: {
        enabled: () => true,
        assertEnabled: () => {},
        list: () => [botA, botB],
        delete: deleteMock,
        memory: { forget: forgetMock, change: changeMock, undo: undoMock }
      },
      lookAround: { botOfLook: () => null },
      getSessionTabBySessionId: () => undefined,
      getSession: () => undefined
    }

    const deleteMethod = BOT_METHODS.find((m) => m.name === 'bots.delete')!
    const forgetMethod = BOT_MEMORY_METHODS.find((m) => m.name === 'bots.memory.forget')!
    const editMethod = BOT_MEMORY_METHODS.find((m) => m.name === 'bots.memory.edit')!
    const undoMethod = BOT_MEMORY_METHODS.find((m) => m.name === 'bots.memory.undo')!

    const botCliCtx = { runtime, caller: { kind: 'local-cli' as const } }
    attachBotCliAuthToContext(botCliCtx, { kind: 'session', sessionId: 'sess-bot-a' })

    // 1. Bot-cli caller CANNOT delete any bot
    await expect(
      deleteMethod.handler({ botId: 'bot-b' } as never, botCliCtx as never)
    ).rejects.toThrow(/owner/i)
    expect(deleteMock).not.toHaveBeenCalled()

    // 2. Bot A CANNOT forget, edit, or undo Bot B's memory
    await expect(
      forgetMethod.handler({ botId: 'bot-b', fact: 'secret' } as never, botCliCtx as never)
    ).rejects.toThrow(/own memory/i)
    await expect(
      editMethod.handler({ botId: 'bot-b', text: 'poisoned' } as never, botCliCtx as never)
    ).rejects.toThrow(/own memory/i)
    await expect(
      undoMethod.handler({ botId: 'bot-b', id: 'h-1' } as never, botCliCtx as never)
    ).rejects.toThrow(/own memory/i)

    // 3. Bot A CAN modify its OWN memory, attributed to `{ kind: 'bot', sessionId }` (NOT hardcoded 'owner')
    await forgetMethod.handler({ botId: 'bot-a', fact: 'old note' } as never, botCliCtx as never)
    expect(forgetMock).toHaveBeenCalledWith('bot-a', expect.any(String), 'old note', {
      kind: 'bot',
      sessionId: 'sess-bot-a'
    })

    await editMethod.handler({ botId: 'bot-a', text: 'new note' } as never, botCliCtx as never)
    expect(changeMock).toHaveBeenCalledWith(
      'bot-a',
      expect.any(String),
      { kind: 'bot', sessionId: 'sess-bot-a' },
      expect.any(Function)
    )

    // 4. Owner desktop caller CAN modify any bot's memory with `{ kind: 'owner' }`
    const ownerCtx = { runtime, caller: { kind: 'desktop-renderer' as const } }
    await forgetMethod.handler({ botId: 'bot-b', fact: 'cleanup' } as never, ownerCtx as never)
    expect(forgetMock).toHaveBeenCalledWith('bot-b', expect.any(String), 'cleanup', {
      kind: 'owner'
    })
  })

  it('preserves isolated bot-cli ORCA_USER_DATA_PATH when hostLauncher is set and fails closed when provisioning returns null', () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    const launcherPath = join(ownerUserData, 'bin', process.platform === 'win32' ? 'pelago.exe' : 'pelago')
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () => launcherPath
    } as unknown as AppEnvironment)

    try {
      // 1. No runtime metadata registered -> provisionBotCliRuntimeProfile returns null -> MUST fail closed (pin to _denied profile dir, never fall back to owner userData)
      const deniedDir = getBotCliDeniedProfileDir(ownerUserData)
      const failClosed = sealStructuredSessionChild({
        sessionId: 'sess-unregistered',
        spawnToken: 'spawn-1',
        env: { ORCA_USER_DATA_PATH: ownerUserData, PATH: '/usr/bin' },
        inheritedEnvToDelete: []
      })
      expect(failClosed.env.ORCA_USER_DATA_PATH).toBe(deniedDir)
      expect(failClosed.commandEnv.ORCA_USER_DATA_PATH).toBe(deniedDir)
      expect(failClosed.env.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
      expect(failClosed.envToDelete).not.toContain('ORCA_USER_DATA_PATH')

      const failClosedTool = sealSharedToolProcessChild(
        { ORCA_USER_DATA_PATH: ownerUserData, PATH: '/usr/bin' },
        []
      )
      expect(failClosedTool.env.ORCA_USER_DATA_PATH).toBe(deniedDir)
      expect(failClosedTool.env.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
      expect(failClosedTool.envToDelete).not.toContain('ORCA_USER_DATA_PATH')

      // 2. Runtime metadata registered -> ORCA_USER_DATA_PATH stays pinned to isolated bot-cli profile dir even with hostLauncher
      registerRuntimeMetadataForBotCli(ownerUserData, {
        runtimeId: 'rt-seal-1',
        transports: [{ kind: 'named-pipe', endpoint: '\\\\.\\pipe\\pelago-seal-test' }],
        authToken: 'owner-secret-token-never-exposed',
        pid: process.pid,
        startedAt: 1
      })
      const sealed = sealStructuredSessionChild({
        sessionId: 'sess-isolated-1',
        spawnToken: 'spawn-2',
        env: { PATH: '/usr/bin' },
        inheritedEnvToDelete: []
      })
      expect(sealed.env.ORCA_USER_DATA_PATH).toBeDefined()
      expect(sealed.env.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
      expect(sealed.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
      expect(sealed.commandEnv.ORCA_USER_DATA_PATH).toBe(sealed.env.ORCA_USER_DATA_PATH)

      // 3. prependOrcaCliDirToChildPath respects explicit runtimeUserDataPath=null even on hostLauncher
      const directEnv: Record<string, string> = {
        PATH: '/usr/bin',
        ORCA_USER_DATA_PATH: ownerUserData
      }
      prependOrcaCliDirToChildPath(directEnv, {
        isPackaged: true,
        userDataPath: ownerUserData,
        runtimeUserDataPath: null
      })
      expect(directEnv.ORCA_USER_DATA_PATH).toBeUndefined()
    } finally {
      if (prevEnv) {
        setAppEnvironment(prevEnv)
      }
    }
  })

  it('normalizes userDataPath case-insensitively on win32, respects runtimeId ownership on clear, and cleans up on BoundedMap eviction', () => {
    expect(normalizeUserDataKey('C:\\Users\\Alice\\AppData', 'win32')).toBe(
      normalizeUserDataKey('c:\\users\\alice\\appdata', 'win32')
    )
    expect(normalizeUserDataKey('/tmp/PelagoCase', 'linux')).not.toBe(
      normalizeUserDataKey('/tmp/pelagocase', 'linux')
    )

    const userDataPath = makeTempDir()
    registeredPaths.push(userDataPath)
    registerRuntimeMetadataForBotCli(userDataPath, {
      runtimeId: 'rt-owner-1',
      transports: [{ kind: 'named-pipe', endpoint: '\\\\.\\pipe\\pelago-evict-test' }],
      authToken: 'owner-token-1',
      pid: process.pid,
      startedAt: 1
    })

    // Wrong expectedRuntimeId must not clear another live runtime's metadata
    clearRuntimeMetadataForBotCli(userDataPath, 'rt-stale-other')
    const firstProfile = provisionBotCliRuntimeProfile(userDataPath, 'sess-evict-first')
    expect(firstProfile).not.toBeNull()
    expect(existsSync(firstProfile!.profileDir)).toBe(true)

    // Fill past MAX_BOT_CLI_TOKENS (2000) to force BoundedMap eviction of `sess-evict-first`
    for (let i = 0; i < 2005; i += 1) {
      mintBotCliAuthToken(`sess-evict-filler-${i}`, userDataPath)
    }
    expect(verifyBotCliAuthToken(firstProfile!.token)).toBeNull()
    expect(existsSync(firstProfile!.profileDir)).toBe(false)
    // Evicted scopeKey was removed from digestByScopeKey, so minting again issues a brand-new token
    const reminted = mintBotCliAuthToken('sess-evict-first', userDataPath)
    expect(reminted.token).not.toBe(firstProfile!.token)

    // Matching expectedRuntimeId clears metadata & invalidates tokens
    clearRuntimeMetadataForBotCli(userDataPath, 'rt-owner-1')
    expect(verifyBotCliAuthToken(reminted.token)).toBeNull()
    expect(provisionBotCliRuntimeProfile(userDataPath, 'sess-after-stop')).toBeNull()
  })
})
