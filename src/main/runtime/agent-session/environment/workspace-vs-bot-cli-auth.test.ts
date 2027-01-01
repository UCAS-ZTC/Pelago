// Regression tests for D027, D039, D043, D028, and D086 (least-privilege workspace token rework):
// - Normal workspace structured chats (external CLI & Pelago Direct) receive an isolated `kind: 'workspace'`
//   bot-cli profile directory (NEVER host userDataPath or owner authToken).
// - Only verified non-employee, non-group, non-look-around/tidy-up, non-pipeline, non-persona,
//   non-structured-worker (live & post-restart persisted) chats get `kind: 'workspace'`; uncertain fails closed.
// - `workspace` token adds ONLY `desktop-control` (gated by `computerUseEnabled`) and plain-env stdio MCP;
//   skills-admin, settings-write, host-admin, accounts-admin, pairing-admin remain denied.
// - Codex & ACP share processes across normal workspace chats via the shared workspace profile directory
//   while keeping employees and structured workers strictly partitioned.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../../shared/app-lifecycle/app-environment'
import { RUNTIME_SOURCE_PROFILE_PATH_ENV } from '../../../../shared/remote-runtime/host-catalog/runtime-source-env'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { OrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import { codexSharedServerSpec } from '../../../codex/app-server/shared-servers/codex-shared-server-key'
import { acpSharedServerSpec } from '../../../acp/shared-server/acp-shared-server-key'
import { isBotOwnedStructuredSession } from '../../../bots/bot-structured-session-wiring-helpers'
import { COMPUTER_METHODS } from '../../rpc/methods/computer/computer'
import { MCP_SERVER_METHODS } from '../../rpc/methods/mcp-servers'
import { botToolsPath } from '../../../bots/bot-tools-path'
import { RpcDispatcher } from '../../rpc/dispatcher'
import { defineMethod } from '../../rpc/core'
import { RuntimeRpcRequestAdmission } from '../../rpc/server/runtime-rpc-request-admission'
import {
  clearRuntimeMetadataForBotCli,
  registerRuntimeMetadataForBotCli,
  verifyBotCliAuthToken
} from '../../rpc/server/bot-cli-auth-tokens'
import {
  structuredWorkerIdentities,
  structuredWorkerProcessIncarnation
} from '../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { buildSealedDirectShellEnv } from '../../../pelago-direct/pelago-direct-shell-env'
import { composeStructuredLaunch } from '../launch/structured-agent-launch-composition'
import {
  getBotCliDeniedProfileDir,
  sealStructuredSessionChild
} from './structured-session-child-env'
import { CODEX_STRUCTURED_AGENT } from '../../../codex/structured/launch/codex-structured-agent-definition'

vi.mock('../../../computer/sidecar-transport/sidecar-client', () => ({
  callComputerSidecarCapabilities: vi.fn(async () => ({ supported: true })),
  callComputerSidecarListApps: vi.fn(async () => ({ apps: [] })),
  callComputerSidecarLaunchApp: vi.fn(async () => ({ launched: true })),
  callComputerSidecarListWindows: vi.fn(async () => ({ windows: [{ id: 'w1', title: 'Editor' }] })),
  callComputerSidecarSnapshot: vi.fn(async () => ({})),
  callComputerSidecarAction: vi.fn(async () => ({ ok: true }))
}))

const tempDirs: string[] = []
const registeredPaths: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-ws-vs-bot-'))
  tempDirs.push(dir)
  return dir
}

const TEST_DEFINITION = CODEX_STRUCTURED_AGENT

function makeRecord(sessionId: string, workspaceId: string, personaBotId?: string): AgentSessionRecord {
  return {
    sessionId,
    provider: 'codex',
    location: { executionHostId: 'local', wslDistro: null, workspaceId },
    accountHome: { variable: 'CODEX_HOME', path: '/home/u/.codex' },
    providerHandleChain: [],
    lease: { runtimeFence: 1, claimStatus: 'released', ownerProcess: null },
    ...(personaBotId ? { personaBotId } : {})
  } as unknown as AgentSessionRecord
}

function makeFakeAdmission(ownerToken: string, computerUseEnabled: boolean) {
  const adminStubs = [
    defineMethod({
      name: 'test.skillsAdmin',
      permission: 'skills-admin',
      params: null,
      handler: async () => ({ ok: true })
    }),
    defineMethod({
      name: 'test.settingsWrite',
      permission: 'settings-write',
      params: null,
      handler: async () => ({ ok: true })
    }),
    defineMethod({
      name: 'test.hostAdmin',
      permission: 'host-admin',
      params: null,
      handler: async () => ({ ok: true })
    }),
    defineMethod({
      name: 'test.accountsAdmin',
      permission: 'accounts-admin',
      params: null,
      handler: async () => ({ ok: true })
    }),
    defineMethod({
      name: 'test.pairingAdmin',
      permission: 'pairing-admin',
      params: null,
      handler: async () => ({ ok: true })
    })
  ]

  const dispatcher = new RpcDispatcher({
    runtime: {
      getRuntimeId: () => 'rt-ws-vs-bot',
      requireStore: () => ({ getSettings: () => ({ computerUseEnabled }) }),
      bots: { enabled: () => true, list: () => [] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null }
    } as never,
    methods: [...COMPUTER_METHODS, ...MCP_SERVER_METHODS, ...adminStubs]
  })

  const admission = Object.create(RuntimeRpcRequestAdmission.prototype) as {
    authToken: string
    dispatcher: RpcDispatcher
    runtime: { getRuntimeId: () => string }
    idleStopFenced: boolean
    candidateFenced: boolean
    admitLongPoll: () => null
    releaseLongPoll: () => void
    ownerPairingAdmin: () => undefined
    handleMessage: (
      raw: string
    ) => Promise<{ ok: boolean; error?: { code: string; message: string }; result?: unknown }>
  }
  admission.authToken = ownerToken
  admission.dispatcher = dispatcher
  admission.runtime = { getRuntimeId: () => 'rt-ws-vs-bot' }
  admission.idleStopFenced = false
  admission.candidateFenced = false
  admission.admitLongPoll = () => null
  admission.releaseLongPoll = () => {}
  admission.ownerPairingAdmin = () => undefined
  return admission
}

afterEach(() => {
  while (registeredPaths.length > 0) {
    clearRuntimeMetadataForBotCli(registeredPaths.pop()!)
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('least-privilege workspace CLI token vs employee/worker isolation, pooling, and env scrubbing', () => {
  it('isolates normal workspace chats under kind:workspace (never host userData/owner token), gates desktop-control on computerUseEnabled, and denies all admin tiers (D027/D039/D043/D095)', async () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const ownerToken = ['owner', 'runtime', 'token', 'ws', '001'].join('-')
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () =>
        join(ownerUserData, 'bin', process.platform === 'win32' ? 'pelago.exe' : 'pelago')
    } as unknown as AppEnvironment)

    try {
      const { writeRuntimeMetadata } = await import('../../rpc/server/runtime-metadata')
      const meta = {
        runtimeId: 'rt-ws-vs-bot',
        pid: process.pid,
        transports: [{ kind: 'named-pipe' as const, endpoint: '\\\\.\\pipe\\pelago-ws-vs-bot' }],
        authToken: ownerToken,
        startedAt: 1_700_000_000_000
      }
      writeRuntimeMetadata(ownerUserData, meta)
      registerRuntimeMetadataForBotCli(ownerUserData, meta)

      const records = new Map<string, AgentSessionRecord>([
        ['sess-workspace-1', makeRecord('sess-workspace-1', 'repo:worktree-1')],
        ['sess-bot-home-1', makeRecord('sess-bot-home-1', 'folder:fw-bot-a')],
        ['sess-bot-persona-1', makeRecord('sess-bot-persona-1', 'repo:worktree-1', 'bot-a')]
      ])

      const resolveLaunch = composeStructuredLaunch(
        TEST_DEFINITION,
        {
          store: {
            getRecord: (id: string) => records.get(id) ?? null,
            pinLaunchDirectory: vi.fn(),
            selectWritableRecord: (id: string) => {
              const rec = records.get(id)
              return rec ? { kind: 'writable', record: rec } : { kind: 'missing' }
            },
            requireWritableRecord: (id: string) => records.get(id)!
          },
          resolveWorkspacePath: async (id) => `/repos/${id}`,
          resolveBaseEnvironment: async () => ({ PATH: '/usr/bin', CODEX_HOME: '/home/u/.codex' }),
          resolveAgentEnvironment: async () => ({ PATH: '/usr/bin', CODEX_HOME: '/home/u/.codex' }),
          isBotSession: (rec: AgentSessionRecord) =>
            rec.location.workspaceId === 'folder:fw-bot-a' || Boolean(rec.personaBotId)
        } as never,
        async (basis) => ({
          launch: { command: '/usr/local/bin/codex', args: ['app-server'] },
          env: await basis.environment(),
          inheritedEnvToDelete: []
        })
      )

      const wsLaunch = await resolveLaunch({
        identity: { sessionId: 'sess-workspace-1' } as never,
        spawnToken: 'spawn-ws-1'
      })
      const botHomeLaunch = await resolveLaunch({
        identity: { sessionId: 'sess-bot-home-1' } as never,
        spawnToken: 'spawn-bot-1'
      })
      const botPersonaLaunch = await resolveLaunch({
        identity: { sessionId: 'sess-bot-persona-1' } as never,
        spawnToken: 'spawn-bot-2'
      })

      // EVERY structured session MUST use an isolated bot-cli profile dir; NONE may get host userData!
      expect(wsLaunch.env.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
      expect(wsLaunch.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
      expect(botHomeLaunch.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
      expect(botPersonaLaunch.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
      expect(wsLaunch.env.ORCA_USER_DATA_PATH).not.toBe(botHomeLaunch.env.ORCA_USER_DATA_PATH)

      const wsRuntimeJson = JSON.parse(
        readFileSync(join(wsLaunch.env.ORCA_USER_DATA_PATH!, 'orca-runtime.json'), 'utf8')
      ) as { authToken: string }
      const botRuntimeJson = JSON.parse(
        readFileSync(join(botHomeLaunch.env.ORCA_USER_DATA_PATH!, 'orca-runtime.json'), 'utf8')
      ) as { authToken: string }

      // Workspace token is an isolated bot-cli token with kind:'workspace', NEVER the owner token!
      expect(wsRuntimeJson.authToken).not.toBe(ownerToken)
      expect(wsRuntimeJson.authToken.startsWith('orca_botcli_')).toBe(true)
      expect(verifyBotCliAuthToken(wsRuntimeJson.authToken)).toEqual({
        kind: 'workspace',
        sessionId: null
      })
      expect(verifyBotCliAuthToken(botRuntimeJson.authToken)).toEqual({
        kind: 'session',
        sessionId: 'sess-bot-home-1'
      })

      const admissionEnabled = makeFakeAdmission(ownerToken, true)
      const admissionDisabled = makeFakeAdmission(ownerToken, false)

      // Normal workspace chat succeeds on computer.listWindows ONLY when Computer Use is enabled.
      const wsRes = await admissionEnabled.handleMessage(
        JSON.stringify({
          id: 'req-ws-1',
          method: 'computer.listWindows',
          params: { app: 'Editor' },
          authToken: wsRuntimeJson.authToken
        })
      )
      expect(wsRes.ok).toBe(true)

      // When Computer Use switch is OFF, workspace token is refused.
      const wsDisabledRes = await admissionDisabled.handleMessage(
        JSON.stringify({
          id: 'req-ws-off-1',
          method: 'computer.listWindows',
          params: { app: 'Editor' },
          authToken: wsRuntimeJson.authToken
        })
      )
      expect(wsDisabledRes.ok).toBe(false)

      // Company employee chat is strictly blocked from computer.listWindows even when Computer Use is enabled.
      const botRes = await admissionEnabled.handleMessage(
        JSON.stringify({
          id: 'req-bot-1',
          method: 'computer.listWindows',
          params: { app: 'Editor' },
          authToken: botRuntimeJson.authToken
        })
      )
      expect(botRes.ok).toBe(false)
      expect(botRes.error?.code).toBe('forbidden')

      // skills-admin, settings-write, host-admin, accounts-admin, pairing-admin are ALL denied to workspace token.
      for (const method of [
        'test.skillsAdmin',
        'test.settingsWrite',
        'test.hostAdmin',
        'test.accountsAdmin',
        'test.pairingAdmin'
      ]) {
        const res = await admissionEnabled.handleMessage(
          JSON.stringify({ id: `req-deny-${method}`, method, authToken: wsRuntimeJson.authToken })
        )
        expect(res.ok, `${method} must be denied to workspace token`).toBe(false)
        expect(res.error?.code, `${method} must return forbidden`).toBe('forbidden')
      }

      // Normal workspace chat can connect plain-env local stdio MCP servers via mcpServers.connect (D095),
      // while vault-referenced non-shared stdio servers are refused and employee sessions stay blocked.
      const hostMcpDir = join(ownerUserData, 'mcp-servers')
      const toolsFile = botToolsPath(hostMcpDir)
      mkdirSync(dirname(toolsFile), { recursive: true })
      writeFileSync(
        toolsFile,
        JSON.stringify({
          servers: [
            {
              id: 'srv-local-env-1',
              name: 'local-tool',
              command: 'node',
              args: ['tool.js'],
              env: { API_TOKEN: ['local', 'mcp', 'secret', '001'].join('-') }
            },
            {
              id: 'bad',
              name: 'vault-unshared-tool',
              command: 'node',
              args: ['vault.js'],
              env: { API_TOKEN: '${vault:prod-key}' }
            }
          ]
        })
      )
      const wsMcpRes = await admissionEnabled.handleMessage(
        JSON.stringify({
          id: 'req-ws-mcp-1',
          method: 'mcpServers.connect',
          params: {
            id: 'srv-local-env-1',
            agent: 'codex',
            workspaceId: null,
            callerSessionId: 'sess-workspace-1'
          },
          authToken: wsRuntimeJson.authToken
        })
      )
      expect(wsMcpRes.ok).toBe(true)
      expect(wsMcpRes.result).toMatchObject({ on: true, command: 'node', args: ['tool.js'] })

      const wsVaultMcpRes = await admissionEnabled.handleMessage(
        JSON.stringify({
          id: 'req-ws-mcp-vault',
          method: 'mcpServers.connect',
          params: {
            id: 'bad',
            agent: 'codex',
            workspaceId: null,
            callerSessionId: 'sess-workspace-1'
          },
          authToken: wsRuntimeJson.authToken
        })
      )
      expect(wsVaultMcpRes.ok).toBe(false)

      const botMcpRes = await admissionEnabled.handleMessage(
        JSON.stringify({
          id: 'req-bot-mcp-1',
          method: 'mcpServers.connect',
          params: {
            id: 'srv-local-env-1',
            agent: 'codex',
            workspaceId: null,
            callerSessionId: 'sess-bot-home-1'
          },
          authToken: botRuntimeJson.authToken
        })
      )
      expect(botMcpRes.ok).toBe(false)
    } finally {
      if (prevEnv) {
        setAppEnvironment(prevEnv)
      }
    }
  })

  it('denies workspace token to live AND post-restart persisted structured workers, group members, pipeline steps, and uncertain sessions', async () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () =>
        join(ownerUserData, 'bin', process.platform === 'win32' ? 'pelago.exe' : 'pelago')
    } as unknown as AppEnvironment)

    const liveWorkerSession = 'orca_sess_11111111-1111-4111-8111-111111111111' as OrcaSessionId
    const restartedWorkerSession = 'orca_sess_22222222-2222-4222-8222-222222222222' as OrcaSessionId
    const liveWorkerHandle = 'worker_live_001'
    try {
      registerRuntimeMetadataForBotCli(ownerUserData, {
        runtimeId: 'rt-worker-iso',
        pid: process.pid,
        transports: [{ kind: 'named-pipe', endpoint: '\\\\.\\pipe\\pelago-worker-iso' }],
        authToken: ['owner', 'worker', 'iso', '001'].join('-'),
        startedAt: 1_700_000_000_000
      })

      // Register a live structured worker in memory; sealStructuredSessionChild MUST force 'bot' even if workspace requested.
      structuredWorkerIdentities.register({
        handle: liveWorkerHandle,
        paneKey: 'pane:worker-live',
        sessionId: liveWorkerSession,
        processIncarnation: structuredWorkerProcessIncarnation(liveWorkerSession),
        worktreeId: 'repo:worktree-w1',
        hostScope: { kind: 'local', hostId: 'local' },
        agent: 'codex'
      })
      const liveWorkerSealed = sealStructuredSessionChild({
        sessionId: liveWorkerSession,
        spawnToken: 'spawn-live-w',
        env: { PATH: '/usr/bin' },
        inheritedEnvToDelete: [],
        cliAuthMode: 'workspace'
      })
      const liveWorkerMeta = JSON.parse(
        readFileSync(join(liveWorkerSealed.env.ORCA_USER_DATA_PATH!, 'orca-runtime.json'), 'utf8')
      ) as { authToken: string }
      expect(verifyBotCliAuthToken(liveWorkerMeta.authToken)).toEqual({
        kind: 'session',
        sessionId: liveWorkerSession
      })

      // Post-restart persisted structured worker: NOT in structuredWorkerIdentities memory,
      // ONLY recorded in durable orchestration DB (`hasRecordedStructuredWorkerSession`).
      const recordedIncarnation = structuredWorkerProcessIncarnation(restartedWorkerSession)
      const persistedDb = {
        getWorkerTerminalResourceByProcessIncarnation: () => undefined,
        hasRecordedStructuredWorkerSession: (session: string, proc: string) =>
          session === restartedWorkerSession && proc === recordedIncarnation
      }
      const noLookAround = {
        botOfLook: () => null,
        botOfTidyUp: () => null,
        lookTurnIsQuiet: () => false,
        update: vi.fn()
      }
      expect(
        isBotOwnedStructuredSession(
          {
            sessionId: restartedWorkerSession,
            location: { workspaceId: 'repo:worktree-w2' } as AgentSessionRecord['location']
          },
          {
            lookAround: noLookAround,
            isSessionBotOwned: () => false,
            getOrchestrationDb: () => persistedDb as never
          },
          () => false
        )
      ).toBe(true)

      // Missing/unavailable orchestration DB fails closed to true (treated as employee/bot).
      expect(
        isBotOwnedStructuredSession(
          {
            sessionId: 'sess-uncertain-1',
            location: { workspaceId: 'repo:worktree-u1' } as AgentSessionRecord['location']
          },
          {
            lookAround: noLookAround,
            isSessionBotOwned: undefined
          },
          () => false
        )
      ).toBe(true)

      // Pelago Direct buildSealedDirectShellEnv with cliAuthMode:'workspace' also uses isolated workspace profile, NEVER host userData!
      const directWsEnv = await buildSealedDirectShellEnv({
        sessionId: 'sess-direct-ws-1',
        spawnToken: 'spawn-direct-ws-1',
        cliAuthMode: 'workspace',
        baseEnv: { PATH: '/usr/bin' }
      })
      expect(directWsEnv.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
      expect(directWsEnv.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
      const directWsMeta = JSON.parse(
        readFileSync(join(directWsEnv.ORCA_USER_DATA_PATH!, 'orca-runtime.json'), 'utf8')
      ) as { authToken: string }
      expect(verifyBotCliAuthToken(directWsMeta.authToken)).toEqual({
        kind: 'workspace',
        sessionId: null
      })

      // Unregistered runtime metadata MUST fail closed to _denied even on cliAuthMode:'workspace'!
      clearRuntimeMetadataForBotCli(ownerUserData)
      const failClosedWs = sealStructuredSessionChild({
        sessionId: 'sess-ws-unreg',
        spawnToken: 'spawn-ws-unreg',
        env: { PATH: '/usr/bin', ORCA_USER_DATA_PATH: ownerUserData },
        inheritedEnvToDelete: [],
        cliAuthMode: 'workspace'
      })
      expect(failClosedWs.env.ORCA_USER_DATA_PATH).toBe(getBotCliDeniedProfileDir(ownerUserData))
    } finally {
      structuredWorkerIdentities.forget(liveWorkerHandle)
      if (prevEnv) {
        setAppEnvironment(prevEnv)
      }
    }
  })

  it('shares Codex and ACP server pools across normal workspace chats using the shared workspace profile without sharing with employees or workers (D028)', async () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () =>
        join(ownerUserData, 'bin', process.platform === 'win32' ? 'pelago.exe' : 'pelago')
    } as unknown as AppEnvironment)

    try {
      registerRuntimeMetadataForBotCli(ownerUserData, {
        runtimeId: 'rt-pool-1',
        pid: process.pid,
        transports: [{ kind: 'named-pipe', endpoint: '\\\\.\\pipe\\pelago-pool-1' }],
        authToken: ['owner', 'pool', 'token', '001'].join('-'),
        startedAt: 1_700_000_000_000
      })

      const records = new Map<string, AgentSessionRecord>([
        ['ws-chat-1', makeRecord('ws-chat-1', 'repo:wt-1')],
        ['ws-chat-2', makeRecord('ws-chat-2', 'repo:wt-2')],
        ['emp-a-chat', makeRecord('emp-a-chat', 'folder:fw-a')],
        ['emp-b-chat', makeRecord('emp-b-chat', 'folder:fw-b')]
      ])

      const resolveLaunch = composeStructuredLaunch(
        TEST_DEFINITION,
        {
          store: {
            getRecord: (id: string) => records.get(id) ?? null,
            pinLaunchDirectory: vi.fn(),
            selectWritableRecord: (id: string) => {
              const rec = records.get(id)
              return rec ? { kind: 'writable', record: rec } : { kind: 'missing' }
            },
            requireWritableRecord: (id: string) => records.get(id)!
          },
          resolveWorkspacePath: async (id) => `/repos/${id}`,
          resolveBaseEnvironment: async () => ({
            PATH: '/usr/bin',
            CODEX_HOME: '/home/u/.codex',
            HOME: ownerUserData
          }),
          resolveAgentEnvironment: async () => ({
            PATH: '/usr/bin',
            CODEX_HOME: '/home/u/.codex',
            HOME: ownerUserData
          }),
          isBotSession: (rec: AgentSessionRecord) => rec.location.workspaceId.startsWith('folder:fw-')
        } as never,
        async (basis) => ({
          launch: { command: '/usr/local/bin/codex', args: ['app-server'] },
          env: await basis.environment(),
          inheritedEnvToDelete: []
        })
      )

      const ws1 = await resolveLaunch({ identity: { sessionId: 'ws-chat-1' } as never, spawnToken: 's1' })
      const ws2 = await resolveLaunch({ identity: { sessionId: 'ws-chat-2' } as never, spawnToken: 's2' })
      const empA = await resolveLaunch({ identity: { sessionId: 'emp-a-chat' } as never, spawnToken: 's3' })
      const empB = await resolveLaunch({ identity: { sessionId: 'emp-b-chat' } as never, spawnToken: 's4' })

      // Both workspace chats share the exact same isolated workspace profile dir (NOT host userData).
      expect(ws1.env.ORCA_USER_DATA_PATH).toBe(ws2.env.ORCA_USER_DATA_PATH)
      expect(ws1.env.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
      expect(ws1.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')

      const codexWs1 = await codexSharedServerSpec(
        { command: '/usr/local/bin/codex', args: ['app-server'], cwd: ws1.cwd, env: ws1.env, envToDelete: ws1.envToDelete },
        [],
        'codex-cli 0.167.0'
      )
      const codexWs2 = await codexSharedServerSpec(
        { command: '/usr/local/bin/codex', args: ['app-server'], cwd: ws2.cwd, env: ws2.env, envToDelete: ws2.envToDelete },
        [],
        'codex-cli 0.167.0'
      )
      const codexEmpA = await codexSharedServerSpec(
        { command: '/usr/local/bin/codex', args: ['app-server'], cwd: empA.cwd, env: empA.env, envToDelete: empA.envToDelete },
        [],
        'codex-cli 0.167.0'
      )
      const codexEmpB = await codexSharedServerSpec(
        { command: '/usr/local/bin/codex', args: ['app-server'], cwd: empB.cwd, env: empB.env, envToDelete: empB.envToDelete },
        [],
        'codex-cli 0.167.0'
      )

      expect(codexWs1.key).toBe(codexWs2.key)
      expect(codexEmpA.key).not.toBe(codexWs1.key)
      expect(codexEmpA.key).not.toBe(codexEmpB.key)

      const acpWs1 = await acpSharedServerSpec({
        launch: { command: 'agy', args: ['acp'], cwd: ws1.cwd, env: ws1.env, envToDelete: ws1.envToDelete },
        sharedToolProvider: 'antigravity',
        version: '1.5.22'
      })
      const acpWs2 = await acpSharedServerSpec({
        launch: { command: 'agy', args: ['acp'], cwd: ws2.cwd, env: ws2.env, envToDelete: ws2.envToDelete },
        sharedToolProvider: 'antigravity',
        version: '1.5.22'
      })
      const acpEmpA = await acpSharedServerSpec({
        launch: { command: 'agy', args: ['acp'], cwd: empA.cwd, env: empA.env, envToDelete: empA.envToDelete },
        sharedToolProvider: 'antigravity',
        version: '1.5.22'
      })
      const acpEmpB = await acpSharedServerSpec({
        launch: { command: 'agy', args: ['acp'], cwd: empB.cwd, env: empB.env, envToDelete: empB.envToDelete },
        sharedToolProvider: 'antigravity',
        version: '1.5.22'
      })
      expect(acpWs1.key).toBe(acpWs2.key)
      expect(acpWs1.launch.env?.ORCA_USER_DATA_PATH).toBe(ws1.env.ORCA_USER_DATA_PATH)
      expect(acpWs1.launch.env?.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
      expect(acpEmpA.key).not.toBe(acpWs1.key)
      expect(acpEmpA.key).not.toBe(acpEmpB.key)
    } finally {
      if (prevEnv) {
        setAppEnvironment(prevEnv)
      }
    }
  })

  it('strips inherited ORCA_RUNTIME_SOURCE_PROFILE_PATH and case-variant ORCA_USER_DATA_PATH keys on both bot and workspace seals (D086)', () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    const prevSourceProfile = process.env[RUNTIME_SOURCE_PROFILE_PATH_ENV]
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () =>
        join(ownerUserData, 'bin', process.platform === 'win32' ? 'pelago.exe' : 'pelago')
    } as unknown as AppEnvironment)

    try {
      registerRuntimeMetadataForBotCli(ownerUserData, {
        runtimeId: 'rt-scrub-1',
        pid: process.pid,
        transports: [{ kind: 'named-pipe', endpoint: '\\\\.\\pipe\\pelago-scrub-1' }],
        authToken: ['owner', 'scrub', 'token', '001'].join('-'),
        startedAt: 1_700_000_000_000
      })
      process.env[RUNTIME_SOURCE_PROFILE_PATH_ENV] = ownerUserData

      for (const mode of ['bot', 'workspace'] as const) {
        const sealed = sealStructuredSessionChild({
          sessionId: `sess-scrub-${mode}`,
          spawnToken: `spawn-scrub-${mode}`,
          cliAuthMode: mode,
          env: {
            PATH: '/usr/bin',
            orca_user_data_path: ownerUserData
          },
          inheritedEnvToDelete: []
        })

        expect(sealed.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
        expect(sealed.env.ORCA_USER_DATA_PATH).not.toBe(ownerUserData)
        expect('orca_user_data_path' in sealed.env).toBe(false)
        expect(sealed.envToDelete).toContain(RUNTIME_SOURCE_PROFILE_PATH_ENV)
        expect(sealed.env[RUNTIME_SOURCE_PROFILE_PATH_ENV]).toBeUndefined()
      }
    } finally {
      if (prevSourceProfile === undefined) {
        delete process.env[RUNTIME_SOURCE_PROFILE_PATH_ENV]
      } else {
        process.env[RUNTIME_SOURCE_PROFILE_PATH_ENV] = prevSourceProfile
      }
      if (prevEnv) {
        setAppEnvironment(prevEnv)
      }
    }
  })
})
