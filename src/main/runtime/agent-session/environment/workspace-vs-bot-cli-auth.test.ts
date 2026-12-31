// Regression tests for D027, D039, D043, D028, and D086:
// - Normal workspace structured chats keep workspace owner CLI permissions (incl. Computer Use & shared process pools).
// - Company employee chats remain strictly isolated under per-session bot-cli tokens and never share credentials.
// - Inherited ORCA_RUNTIME_SOURCE_PROFILE_PATH and case-variant ORCA_USER_DATA_PATH keys are scrubbed on bot seals.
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
import { codexSharedServerSpec } from '../../../codex/app-server/shared-servers/codex-shared-server-key'
import { acpSharedServerSpec } from '../../../acp/shared-server/acp-shared-server-key'
import { COMPUTER_METHODS } from '../../rpc/methods/computer/computer'
import { MCP_SERVER_METHODS } from '../../rpc/methods/mcp-servers'
import { botToolsPath } from '../../../bots/bot-tools-path'
import { RpcDispatcher } from '../../rpc/dispatcher'
import { RuntimeRpcRequestAdmission } from '../../rpc/server/runtime-rpc-request-admission'
import {
  clearRuntimeMetadataForBotCli,
  registerRuntimeMetadataForBotCli
} from '../../rpc/server/bot-cli-auth-tokens'
import { composeStructuredLaunch } from '../launch/structured-agent-launch-composition'
import { sealStructuredSessionChild } from './structured-session-child-env'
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
  const dispatcher = new RpcDispatcher({
    runtime: {
      getRuntimeId: () => 'rt-ws-vs-bot',
      requireStore: () => ({ getSettings: () => ({ computerUseEnabled }) }),
      bots: { enabled: () => true, list: () => [] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null }
    } as never,
    methods: [...COMPUTER_METHODS, ...MCP_SERVER_METHODS]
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
    handleMessage: (raw: string) => Promise<{ ok: boolean; error?: { code: string; message: string }; result?: unknown }>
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

describe('normal workspace chats vs company employee CLI auth, shared server pooling, and env scrubbing', () => {
  it('allows normal workspace chats to use Computer Use while keeping employee chats strictly isolated (D027/D039/D043)', async () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const ownerToken = ['owner', 'runtime', 'token', 'ws', '001'].join('-')
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () => join(ownerUserData, 'bin', process.platform === 'win32' ? 'pelago.exe' : 'pelago')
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

      // Normal workspace chat gets host userDataPath; both employee chats stay pinned to isolated bot-cli dirs.
      expect(wsLaunch.env.ORCA_USER_DATA_PATH).toBe(ownerUserData)
      expect(botHomeLaunch.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
      expect(botPersonaLaunch.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')

      const wsRuntimeJson = JSON.parse(
        readFileSync(join(wsLaunch.env.ORCA_USER_DATA_PATH!, 'orca-runtime.json'), 'utf8')
      ) as { authToken: string }
      const botRuntimeJson = JSON.parse(
        readFileSync(join(botHomeLaunch.env.ORCA_USER_DATA_PATH!, 'orca-runtime.json'), 'utf8')
      ) as { authToken: string }

      const admission = makeFakeAdmission(ownerToken, true)

      // Normal workspace chat succeeds on computer.listWindows when Computer Use is enabled.
      const wsRes = await admission.handleMessage(
        JSON.stringify({
          id: 'req-ws-1',
          method: 'computer.listWindows',
          params: { app: 'Editor' },
          authToken: wsRuntimeJson.authToken
        })
      )
      expect(wsRes.ok).toBe(true)

      // Company employee chat is strictly blocked from computer.listWindows even when Computer Use is enabled.
      const botRes = await admission.handleMessage(
        JSON.stringify({
          id: 'req-bot-1',
          method: 'computer.listWindows',
          params: { app: 'Editor' },
          authToken: botRuntimeJson.authToken
        })
      )
      expect(botRes.ok).toBe(false)
      expect(botRes.error?.code).toBe('forbidden')

      // Normal workspace chat can also connect non-shared stdio MCP servers carrying env vars via mcpServers.connect (D095),
      // whereas an employee bot-cli session is still blocked from reading secret env vars directly.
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
            }
          ]
        })
      )
      const wsMcpRes = await admission.handleMessage(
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

      const botMcpRes = await admission.handleMessage(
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

  it('shares Codex and ACP server pools across normal workspace chats without ever sharing processes across employees or privilege tiers (D028)', async () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () => join(ownerUserData, 'bin', process.platform === 'win32' ? 'pelago.exe' : 'pelago')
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
          resolveBaseEnvironment: async () => ({ PATH: '/usr/bin', CODEX_HOME: '/home/u/.codex', HOME: ownerUserData }),
          resolveAgentEnvironment: async () => ({ PATH: '/usr/bin', CODEX_HOME: '/home/u/.codex', HOME: ownerUserData }),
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

      // Two normal workspace chats share one Codex process; employees never share with workspace or each other.
      expect(codexWs1.key).toBe(codexWs2.key)
      expect(codexEmpA.key).not.toBe(codexWs1.key)
      expect(codexEmpA.key).not.toBe(codexEmpB.key)

      // Shared-tool-provider ACP servers also pool normal workspace chats together while isolating employees.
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
      expect(acpEmpA.key).not.toBe(acpWs1.key)
      expect(acpEmpA.key).not.toBe(acpEmpB.key)
    } finally {
      if (prevEnv) {
        setAppEnvironment(prevEnv)
      }
    }
  })

  it('strips inherited ORCA_RUNTIME_SOURCE_PROFILE_PATH and case-variant ORCA_USER_DATA_PATH keys on bot seals (D086)', () => {
    const ownerUserData = makeTempDir()
    registeredPaths.push(ownerUserData)
    const prevEnv: AppEnvironment | null = hasAppEnvironment() ? getAppEnvironment() : null
    const prevSourceProfile = process.env[RUNTIME_SOURCE_PROFILE_PATH_ENV]
    setAppEnvironment({
      isPackaged: () => true,
      getPath: () => ownerUserData,
      getCliLauncherPath: () => join(ownerUserData, 'bin', process.platform === 'win32' ? 'pelago.exe' : 'pelago')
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

      // Input env does NOT list ORCA_RUNTIME_SOURCE_PROFILE_PATH, and carries lowercase orca_user_data_path.
      const sealed = sealStructuredSessionChild({
        sessionId: 'sess-bot-scrub-1',
        spawnToken: 'spawn-scrub-1',
        env: {
          PATH: '/usr/bin',
          orca_user_data_path: ownerUserData
        },
        inheritedEnvToDelete: []
      })

      expect(sealed.env.ORCA_USER_DATA_PATH).toContain('bot-cli-sessions')
      expect('orca_user_data_path' in sealed.env).toBe(false)
      expect(sealed.envToDelete).toContain(RUNTIME_SOURCE_PROFILE_PATH_ENV)
      expect(sealed.env[RUNTIME_SOURCE_PROFILE_PATH_ENV]).toBeUndefined()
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
