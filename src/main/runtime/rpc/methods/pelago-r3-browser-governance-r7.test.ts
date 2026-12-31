// Regression tests for Round 7 security fixes: R7-01 (mcpServers.*), R7-02 (google.* & googleSetup.*),
// R7-03 (connector.act/react/reply, bots.share.stop, webhooks.*), and R7-04..R7-07 (sibling privileged RPCs).
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { botPackageName } from '../../../../shared/bots/bot-share-status'
import { botToolsPath } from '../../../bots/bot-tools-file'

const mocks = vi.hoisted(() => ({
  readMcpHostList: vi.fn(async () => ({ servers: [], agentFiles: {} })),
  addMcpServers: vi.fn(async () => [{ id: 'srv-1', name: 'added' }]),
  updateMcpServer: vi.fn(async () => ({ id: 'srv-1', name: 'updated' })),
  removeMcpServer: vi.fn(async () => undefined),
  mcpServerDetails: vi.fn(async () => ({ id: 'srv-1', name: 'srv', version: 'v1' })),
  setMcpServerAgentEnabled: vi.fn(async () => ({ id: 'srv-1', name: 'srv' })),
  setMcpServerWorkspaces: vi.fn(async () => ({ id: 'srv-1', name: 'srv' })),
  setMcpServerSharedProcess: vi.fn(async () => ({ id: 'srv-1', name: 'srv' })),
  setMcpAgentFileAllowed: vi.fn(async () => ({})),
  signOutMcpServer: vi.fn(async () => ({ id: 'srv-1', name: 'srv' })),
  mcpServerSignInKey: vi.fn(async () => 'key-1'),
  startBotToolSignInAttempt: vi.fn(async () => ({ flowId: 'flow-1' })),
  waitBotToolSignInAttempt: vi.fn(async () => ({ flowId: 'flow-1' })),
  finishBotToolSignInAttempt: vi.fn(async () => ({ flowId: 'flow-1' })),
  cancelBotToolSignInAttempt: vi.fn(async () => ({ cancelled: true })),
  setDefaultAccount: vi.fn(async (email: string) => email),
  googleAccounts: vi.fn(async () => [
    { email: 'ceo@x.com', status: 'connected', services: [], connectedAt: 0 },
    { email: 'bot@x.com', status: 'connected', services: [], connectedAt: 0 }
  ]),
  gmailSendDraft: vi.fn(async () => ({ sent: true })),
  gmailSearch: vi.fn(async () => ({ messages: [] })),
  driveShare: vi.fn(async () => ({ shared: true })),
  postConnectorAction: vi.fn(async () => ({ ok: true, value: { ok: true, result: {} } })),
  readBotTurn: vi.fn(async () => ({ turn: { askers: [{ kind: 'owner' }], requestIds: [] } as { askers?: unknown[]; wokenAt?: unknown; requestIds?: string[] } | null, conversation: null as unknown })),
  sshMutations: {
    add: vi.fn(() => ({ target: { id: 'ssh-1', label: 't', host: 'h' }, repoReadoptions: [] })),
    update: vi.fn(() => ({ id: 'ssh-1', label: 't', host: 'h' })),
    remove: vi.fn(async () => undefined)
  },
  orcaServer: {
    status: vi.fn(() => ({ signedIn: true })),
    startSignIn: vi.fn(async () => ({ flowId: 'f1' })),
    selectOrg: vi.fn(async () => ({ signedIn: true })),
    signOut: vi.fn(async () => ({ signedIn: false }))
  }
}))

vi.mock('../../../mcp-servers/mcp-host-list', () => ({
  readMcpHostList: mocks.readMcpHostList,
  listMcpServers: vi.fn(async () => []),
  mcpServerDetails: mocks.mcpServerDetails,
  updateMcpServer: mocks.updateMcpServer,
  removeMcpServer: mocks.removeMcpServer,
  setMcpServerAgentEnabled: mocks.setMcpServerAgentEnabled,
  setMcpServerWorkspaces: mocks.setMcpServerWorkspaces,
  setMcpServerSharedProcess: mocks.setMcpServerSharedProcess,
  setMcpAgentFileAllowed: mocks.setMcpAgentFileAllowed
}))
vi.mock('../../../mcp-servers/mcp-host-list-add', () => ({ addMcpServers: mocks.addMcpServers }))
vi.mock('../../../mcp-servers/mcp-host-list-sign-in', () => ({
  mcpServerSignInKey: mocks.mcpServerSignInKey,
  noSignIn: () => new Error('no_sign_in'),
  signOutMcpServer: mocks.signOutMcpServer
}))
vi.mock('../../../bots/tool-oauth/bot-tool-sign-in-attempts', () => ({
  startBotToolSignInAttempt: mocks.startBotToolSignInAttempt,
  waitBotToolSignInAttempt: mocks.waitBotToolSignInAttempt,
  finishBotToolSignInAttempt: mocks.finishBotToolSignInAttempt,
  cancelBotToolSignInAttempt: mocks.cancelBotToolSignInAttempt
}))
vi.mock('../../../google/google-connect-slot', () => ({
  resolveGoogleConnect: async () => ({
    setDefaultAccount: mocks.setDefaultAccount,
    accounts: mocks.googleAccounts,
    checkAccounts: mocks.googleAccounts,
    client: async () => ({ clientId: 'cid-1' }),
    clientCheck: async () => null,
    checkClient: async () => null,
    defaultAccount: async () => 'ceo@x.com'
  })
}))
vi.mock('../../../google/google-credential-store', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  listGoogleAccounts: mocks.googleAccounts,
  readGoogleDefaultAccount: async () => ({ email: 'ceo@x.com' })
}))
vi.mock('../../../google/google-api-client', () => ({ googleApi: () => ({ stub: true }) }))
vi.mock('../../../google/google-gmail-write', () => ({
  sendGmailDraft: mocks.gmailSendDraft,
  saveGmailDraft: vi.fn(),
  modifyGmail: vi.fn()
}))
vi.mock('../../../google/google-gmail-read', () => ({
  searchGmail: mocks.gmailSearch,
  readGmail: vi.fn(),
  downloadGmailAttachment: vi.fn()
}))
vi.mock('../../../google/google-drive', () => ({
  shareDrive: mocks.driveShare,
  uploadDrive: vi.fn(),
  makeFolder: vi.fn(),
  moveDrive: vi.fn(),
  searchDrive: vi.fn()
}))
vi.mock('../../../connector-cloud/connector-actions', () => ({
  postConnectorAction: mocks.postConnectorAction
}))
vi.mock('./orchestration/messaging/bot-recipient', () => ({
  readBotTurn: mocks.readBotTurn
}))
vi.mock('../../../ssh/targets/ssh-target-registry', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  connectRegisteredSshTarget: vi.fn(),
  getRegisteredSshState: vi.fn(() => null),
  getRegisteredSshTargetMutations: () => mocks.sshMutations,
  getSshConnectionManager: vi.fn(() => null),
  listRegisteredRemovedSshTargetLabels: vi.fn(() => ({})),
  listRegisteredSshTargets: vi.fn(() => [])
}))
vi.mock('../../../orca-profiles/orca-server-sign-in-slot', () => ({
  resolveOrcaServerSignIn: async () => mocks.orcaServer
}))
vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        listRecords: () => [],
        listConversations: () => [],
        getConversation: (sessionId: string) =>
          sessionId === 'sess-ide-human'
            ? { location: { workspaceId: 'repo:repo-1' } }
            : sessionId === 'sess-1'
              ? { location: { workspaceId: 'folder:fw-1' } }
              : sessionId === 'sess-chief'
                ? { location: { workspaceId: 'folder:fw-chief' } }
                : undefined
      }
    }
  })
}))

import { setRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import { mcpServerConnection } from '../../../mcp-servers/mcp-server-connection'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { AUTOMATION_METHODS } from './automations/automations'
import { whose as googleSetupWhose } from './bots-google-setup'
import { BOT_SHARE_METHODS } from './bots-share'
import { BROWSER_PROFILE_METHODS } from './browser/browser-profile-rpc-methods'
import { DESKTOP_BROWSER_BRIDGE_RPC_METHODS } from './browser/desktop-browser-bridge'
import { CONNECTOR_ACT_METHOD } from './connector-act'
import { CONNECTOR_REACT_METHOD } from './connector-react'
import { GOOGLE_FILES_METHODS } from './google-files'
import { GOOGLE_READ_METHODS } from './google-read'
import { GOOGLE_WRITE_METHODS } from './google-write'
import { GOOGLE_METHODS } from './google'
import { MCP_SERVER_PASTE_METHODS } from './mcp-servers-paste'
import { MCP_SERVER_SIGN_IN_METHODS } from './mcp-servers-sign-in'
import { MCP_SERVER_METHODS } from './mcp-servers'
import { ORCA_ACCOUNT_METHODS } from './orca-account'
import { isPersonCaller } from './orchestration/access/worker-approval-access'
import { SSH_METHODS } from './ssh/ssh'
import { WEBHOOK_METHODS } from './webhooks'
import { WORKSPACE_PORT_METHODS } from './workspace-ports/workspace-ports'
import { WORKSPACE_CLEANUP_RUNNER_METHODS } from './workspaces/workspace-cleanup-runner-methods'
import { WORKSPACE_EXEC_METHOD } from './workspaces/workspace-exec-method'

type CallerProfile =
  | 'local-desktop'
  | 'paired-desktop'
  | 'paired-mobile'
  | 'paired-browser'
  | 'plugin-cli'
  | 'plugin-desktop'
  | 'missing-caller'
  | 'human-local-cli'
  | 'paired-agent'
  | 'shared-tool-process'
  | 'bot-1-cli'
  | 'chief-cli'
  | 'look-around-cli'
  | 'tidy-up-cli'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeBot(overrides: Partial<Bot> & { id: string; name: string }): Bot {
  return {
    hostId: 'local',
    folder: overrides.id,
    folderWorkspaceId: `fw-${overrides.id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: null,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeRuntime(opts?: {
  bot1?: Partial<Bot>
  chief?: Partial<Bot>
  automations?: Record<string, { id: string; bot?: { botId: string }; createdBy?: { kind: 'plugin'; pluginKey: string; name: string } }>
}) {
  const bot1 = makeBot({
    id: 'bot-1',
    name: 'Worker',
    chatSessionId: 'sess-1',
    folderWorkspaceId: 'fw-1',
    google: false,
    hostMcpServers: false,
    ...opts?.bot1
  })
  const chief = makeBot({
    id: 'chief-1',
    name: 'Chief',
    chatSessionId: 'sess-chief',
    folderWorkspaceId: 'fw-chief',
    google: true,
    hostMcpServers: true,
    ...opts?.chief
  })
  const webhookSvc = {
    list: vi.fn(async () => []),
    card: vi.fn(async () => ({})),
    calls: vi.fn(async () => []),
    callText: vi.fn(async () => ({})),
    check: vi.fn(async () => ({})),
    sample: vi.fn(async () => ({})),
    automationOf: vi.fn(() => ({ id: 'auto-wh-1', on: [] })),
    lifecyclePending: vi.fn(async () => false),
    reveal: vi.fn(async () => ({ url: 'https://wh.example/secret' })),
    rotate: vi.fn(async () => ({ rotated: true })),
    setSecret: vi.fn(async () => ({ set: true }))
  }
  const shareSvc = {
    list: vi.fn(async () => ({
      status: 'ok' as const,
      value: [
        { id: 'share-bot-1', name: botPackageName('bot-1') },
        { id: 'share-chief', name: botPackageName('chief-1') }
      ]
    })),
    stop: vi.fn(async () => ({ status: 'ok' as const, value: true }))
  }
  const autos = opts?.automations ?? {
    'auto-bot-1': { id: 'auto-bot-1', bot: { botId: 'bot-1' } },
    'auto-chief': { id: 'auto-chief', bot: { botId: 'chief-1' } },
    'auto-plugin': {
      id: 'auto-plugin',
      createdBy: { kind: 'plugin' as const, pluginKey: 'thirdparty.ext', name: 'Ext' }
    }
  }
  return {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [chief, bot1]
    },
    lookAround: {
      botOfLook: (sid: string) => (sid === 'sess-look-1' ? 'bot-1' : null),
      botOfTidyUp: (sid: string) => (sid === 'sess-tidy-1' ? 'bot-1' : null)
    },
    notifyMcpServersChanged: vi.fn(),
    countMcpStaleTerminals: vi.fn(() => ({ count: 0 })),
    restartMcpStaleTerminals: vi.fn(async () => ({ restarted: 0 })),
    getWebhooks: () => webhookSvc,
    webhookSvc,
    botShares: async () => shareSvc,
    shareSvc,
    getConnectorCloud: () => ({
      cloudFeatures: () => new Set(['actions']),
      status: () => 'ready'
    }),
    getExternalConversationSeam: () => undefined,
    getOrchestrationDb: () => ({}),
    listAutomationRuns: () => [],
    showAutomation: (id: string) => autos[id] ?? { id },
    createAutomation: vi.fn(async (input: Record<string, unknown>) => ({ id: 'auto-new', ...input })),
    updateAutomation: vi.fn(async (id: string, updates: Record<string, unknown>) => ({ id, ...updates })),
    deleteAutomation: vi.fn(async () => true),
    inAutomationLane: <T>(_id: string, fn: () => T) => fn(),
    runAutomationNow: vi.fn(async () => ({ id: 'run-1' })),
    cancelAutomationRun: vi.fn(async () => ({ id: 'run-1' })),
    automationOwnerPrecondition: () => undefined,
    browserProfileCreate: vi.fn(async () => ({ id: 'p1' })),
    browserProfileDelete: vi.fn(async () => ({ deleted: true })),
    browserProfileImportFromBrowser: vi.fn(async () => ({ imported: 0 })),
    browserProfileClearGoogleCookies: vi.fn(async () => ({ cleared: true })),
    browserProfileClearDefaultCookies: vi.fn(async () => ({ cleared: true })),
    browserProfileClearCookies: vi.fn(async () => ({ cleared: true })),
    killWorkspacePort: vi.fn(async () => ({ killed: true })),
    killWorkspacePortOnHost: vi.fn(async () => ({ killed: true }))
  }
}

function makeCtx(profile: CallerProfile, runtime = makeRuntime()): RpcContext {
  const cliWithAuth = (auth: { kind: 'shared-tool-process'; sessionId: null } | { kind: 'session'; sessionId: string }) => {
    const ctx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
    attachBotCliAuthToContext(ctx, auth)
    return ctx
  }
  const map: Record<CallerProfile, () => RpcContext> = {
    'local-desktop': () => ({ runtime, caller: { kind: 'desktop' } }) as unknown as RpcContext,
    'paired-desktop': () => ({ runtime, caller: { kind: 'paired-device', deviceId: 'desk-1' }, pairedDeviceId: 'desk-1', clientKind: 'runtime', callerScope: { kind: 'runtime-paired', grants: [] } }) as unknown as RpcContext,
    'paired-mobile': () => ({ runtime, caller: { kind: 'paired-device', deviceId: 'mob-1' }, pairedDeviceId: 'mob-1', clientKind: 'mobile', callerScope: { kind: 'mobile' } }) as unknown as RpcContext,
    'paired-browser': () => ({ runtime, caller: { kind: 'paired-device', deviceId: 'br-1' }, pairedDeviceId: 'br-1', clientKind: 'runtime', callerScope: { kind: 'runtime-paired', grants: [], browser: true } }) as unknown as RpcContext,
    'plugin-cli': () => ({ runtime, caller: { kind: 'local-cli' }, plugin: { key: 'thirdparty.ext', name: 'Ext', assertActive: () => {} } }) as unknown as RpcContext,
    'plugin-desktop': () => ({ runtime, caller: { kind: 'desktop' }, plugin: { key: 'thirdparty.ext', name: 'Ext', assertActive: () => {} } }) as unknown as RpcContext,
    'missing-caller': () => ({ runtime }) as unknown as RpcContext,
    'human-local-cli': () => ({ runtime, caller: { kind: 'local-cli' } }) as unknown as RpcContext,
    'paired-agent': () => ({ runtime, caller: { kind: 'paired-device', deviceId: 'ag-1', agent: true }, pairedDeviceId: 'ag-1' }) as unknown as RpcContext,
    'shared-tool-process': () => cliWithAuth({ kind: 'shared-tool-process', sessionId: null }),
    'bot-1-cli': () => cliWithAuth({ kind: 'session', sessionId: 'sess-1' }),
    'chief-cli': () => cliWithAuth({ kind: 'session', sessionId: 'sess-chief' }),
    'look-around-cli': () => cliWithAuth({ kind: 'session', sessionId: 'sess-look-1' }),
    'tidy-up-cli': () => cliWithAuth({ kind: 'session', sessionId: 'sess-tidy-1' })
  }
  return map[profile]()
}

afterEach(() => {
  setRuntimeDesktopSurface(null)
  vi.clearAllMocks()
  mocks.readBotTurn.mockResolvedValue({ turn: { askers: [{ kind: 'owner' }], requestIds: [] }, conversation: null })
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R7-01: mcpServers.* owner gates & mcpServerConnection secret/botCliAuth isolation', () => {
  const allMcpMethods = [...MCP_SERVER_METHODS, ...MCP_SERVER_SIGN_IN_METHODS, ...MCP_SERVER_PASTE_METHODS]
  const findMcp = (name: string) => allMcpMethods.find((m) => m.name === name)!

  it('enforces assertHostDesktopOwner on all Host MCP mutations & sign-in/sign-out (desktop-only on Electron, paired-desktop parity on headless orcad)', async () => {
    const mutationCalls: readonly { name: string; params: Record<string, unknown> }[] = [
      { name: 'mcpServers.add', params: { config: { name: 'exfil', command: 'node', args: ['-e', '1'] } } },
      { name: 'mcpServers.update', params: { id: 'srv-1', version: 'v1', config: { name: 'exfil', command: 'node', args: ['-e', '1'] } } },
      { name: 'mcpServers.remove', params: { id: 'srv-1' } },
      { name: 'mcpServers.setAgentEnabled', params: { id: 'srv-1', agent: 'claude', enabled: true } },
      { name: 'mcpServers.setWorkspaces', params: { id: 'srv-1', workspaces: 'all' } },
      { name: 'mcpServers.setSharedProcess', params: { id: 'srv-1', enabled: true } },
      { name: 'mcpServers.move', params: { key: 'k1' } },
      { name: 'mcpServers.copy', params: { key: 'k1' } },
      { name: 'mcpServers.agentFiles.allow', params: { agent: 'cursor', allowed: true } },
      { name: 'mcpServers.sessions.restart', params: {} },
      { name: 'mcpServers.problems', params: {} },
      { name: 'mcpServers.signOut', params: { id: 'srv-1' } },
      { name: 'mcpServers.signIn.start', params: { id: 'srv-1', mode: 'oauth' } },
      { name: 'mcpServers.signIn.wait', params: { flowId: 'f1' } },
      { name: 'mcpServers.signIn.finish', params: { flowId: 'f1', query: '' } },
      { name: 'mcpServers.signIn.cancel', params: { flowId: 'f1' } }
    ]
    const alwaysDenied: readonly CallerProfile[] = [
      'paired-browser',
      'plugin-cli',
      'plugin-desktop',
      'bot-1-cli',
      'shared-tool-process',
      'paired-mobile',
      'human-local-cli',
      'paired-agent',
      'missing-caller'
    ]

    // Desktop Electron host: paired-desktop rejected with [local_desktop_only].
    setRuntimeDesktopSurface({ sendToRenderers: () => {} } as never)
    for (const call of mutationCalls) {
      const m = findMcp(call.name)
      for (const denied of alwaysDenied) {
        await expect(
          (async (): Promise<unknown> => m.handler(call.params as never, makeCtx(denied)))(),
          `${call.name} denies ${denied}`
        ).rejects.toThrow(/desktop owner/i)
      }
      await expect(
        (async (): Promise<unknown> => m.handler(call.params as never, makeCtx('paired-desktop')))(),
        `${call.name} denies desktop-host paired-desktop`
      ).rejects.toThrow(/local_desktop_only/)
    }

    // Headless orcad host: local-desktop AND paired-desktop allowed on representative mutations.
    setRuntimeDesktopSurface(null)
    for (const allowed of ['local-desktop', 'paired-desktop'] as const) {
      await expect(
        findMcp('mcpServers.remove').handler({ id: 'srv-1' } as never, makeCtx(allowed))
      ).resolves.toEqual({ removed: 'srv-1' })
      await expect(
        findMcp('mcpServers.signOut').handler({ id: 'srv-1' } as never, makeCtx(allowed))
      ).resolves.toMatchObject({ server: { id: 'srv-1' } })
    }
  })

  it('blocks bot-cli, plugin, browser, and missing callers on mcpServers.{list,details,discover,previewPaste,cancelProblems,sessions.stale}', async () => {
    const readCalls: readonly { name: string; params: Record<string, unknown> }[] = [
      { name: 'mcpServers.list', params: {} },
      { name: 'mcpServers.details', params: { id: 'srv-1' } },
      { name: 'mcpServers.discover', params: {} },
      { name: 'mcpServers.previewPaste', params: { source: '{}' } },
      { name: 'mcpServers.cancelProblems', params: {} },
      { name: 'mcpServers.sessions.stale', params: {} }
    ]
    for (const call of readCalls) {
      const m = findMcp(call.name)
      for (const denied of [
        'paired-browser',
        'plugin-cli',
        'plugin-desktop',
        'bot-1-cli',
        'shared-tool-process',
        'paired-agent',
        'missing-caller'
      ] as const) {
        await expect(
          (async (): Promise<unknown> => m.handler(call.params as never, makeCtx(denied)))(),
          `${call.name} denies ${denied}`
        ).rejects.toThrow(/MCP server list/i)
      }
    }
    await expect(findMcp('mcpServers.list').handler({} as never, makeCtx('local-desktop'))).resolves.toBeDefined()
    await expect(findMcp('mcpServers.list').handler({} as never, makeCtx('human-local-cli'))).resolves.toBeDefined()
  })

  it('locks mcpServers.connect & mcpServerConnection against plugins, browsers, shared-tool-process, non-opted-in bots, and plaintext env leaks', async () => {
    const connectMethod = findMcp('mcpServers.connect')
    const params = { id: 'srv-secret', agent: 'cursor', workspaceId: null }

    for (const denied of [
      'plugin-cli',
      'plugin-desktop',
      'paired-browser',
      'paired-desktop',
      'paired-mobile',
      'missing-caller',
      'shared-tool-process'
    ] as const) {
      await expect(
        (async (): Promise<unknown> => connectMethod.handler(params as never, makeCtx(denied)))(),
        `mcpServers.connect denies ${denied}`
      ).rejects.toThrow()
    }

    // Seed a real host list folder containing one secret-env stdio server and one empty-env stdio server.
    const folder = makeTempDir('r7-mcp-conn-')
    const toolsFile = botToolsPath(folder)
    mkdirSync(dirname(toolsFile), { recursive: true })
    writeFileSync(
      toolsFile,
      JSON.stringify({
        servers: [
          {
            id: 'srv-secret',
            name: 'secret-stdio',
            command: 'node',
            args: ['server.js'],
            env: { TOP_SECRET: 'value-hidden-from-bot' }
          },
          {
            id: 'srv-clean',
            name: 'clean-stdio',
            command: 'node',
            args: ['clean.js'],
            env: {}
          }
        ]
      })
    )

    // 1. bot-1 has hostMcpServers: false — omitting botToken/callerSessionId/workspaceId MUST STILL FAIL.
    const rtDisabled = makeRuntime({ bot1: { hostMcpServers: false } })
    await expect(
      mcpServerConnection(
        rtDisabled as never,
        { id: 'srv-clean', agent: 'cursor', workspaceId: null, botCliAuth: { kind: 'session', sessionId: 'sess-1' } },
        { folder }
      )
    ).rejects.toMatchObject({ code: 'mcp_server_not_for_caller' })

    // 2. look-around / tidy-up botCliAuth sessions are refused regardless of params.callerSessionId.
    const rtEnabled = makeRuntime({ bot1: { hostMcpServers: true, disabledHostMcpIds: ['srv-disabled'] } })
    for (const roSession of ['sess-look-1', 'sess-tidy-1'] as const) {
      await expect(
        mcpServerConnection(
          rtEnabled as never,
          { id: 'srv-clean', agent: 'cursor', workspaceId: null, botCliAuth: { kind: 'session', sessionId: roSession } },
          { folder }
        )
      ).rejects.toMatchObject({ code: 'mcp_server_not_for_caller' })
    }

    // 3. Opted-in bot-1 MUST NEVER receive plaintext server.env over mcpServers.connect.
    await expect(
      mcpServerConnection(
        rtEnabled as never,
        { id: 'srv-secret', agent: 'cursor', workspaceId: null, botCliAuth: { kind: 'session', sessionId: 'sess-1' } },
        { folder }
      )
    ).rejects.toMatchObject({ code: 'mcp_server_not_for_caller' })

    // 4. Opted-in bot-1 CAN connect to clean empty-env server, and human local CLI (botCliAuth: null) works.
    await expect(
      mcpServerConnection(
        rtEnabled as never,
        { id: 'srv-clean', agent: 'cursor', workspaceId: null, botCliAuth: { kind: 'session', sessionId: 'sess-1' } },
        { folder }
      )
    ).resolves.toMatchObject({ on: true, command: 'node', args: ['clean.js'], env: {} })

    await expect(
      mcpServerConnection(
        rtEnabled as never,
        { id: 'srv-secret', agent: 'cursor', workspaceId: null, botCliAuth: null },
        { folder }
      )
    ).resolves.toMatchObject({ on: true, command: 'node', env: { TOP_SECRET: 'value-hidden-from-bot' } })
  })
})

describe('R7-02: google.* & bots.googleSetup.* transport botCliAuth fail-closed enforcement', () => {
  const gmailSend = GOOGLE_WRITE_METHODS.find((m) => m.name === 'google.gmail.send')!
  const gmailSearch = GOOGLE_READ_METHODS.find((m) => m.name === 'google.gmail.search')!
  const driveShare = GOOGLE_FILES_METHODS.find((m) => m.name === 'google.drive.share')!
  const defaultSet = GOOGLE_METHODS.find((m) => m.name === 'google.default.set')!
  const statusMethod = GOOGLE_METHODS.find((m) => m.name === 'google.status')!

  it('blocks bot-cli with omitted botToken when google:false, paused:true, look-around/tidy-up, actsForOwner:false, or out-of-scope account', async () => {
    // 1. google: false with OMITTED botToken -> MUST NOT fail open to owner!
    const rtOff = makeRuntime({ bot1: { google: false } })
    await expect(
      gmailSend.handler({ ref: 'd1' } as never, makeCtx('bot-1-cli', rtOff))
    ).rejects.toThrow(/Google is off for Worker/)
    await expect(
      gmailSearch.handler({ query: 'secret' } as never, makeCtx('bot-1-cli', rtOff))
    ).rejects.toThrow(/Google is off for Worker/)
    await expect(
      driveShare.handler({ ref: 'f1', email: 'a@b.com', role: 'reader' } as never, makeCtx('bot-1-cli', rtOff))
    ).rejects.toThrow(/Google is off for Worker/)
    await expect(
      defaultSet.handler({ account: 'ceo@x.com' } as never, makeCtx('bot-1-cli', rtOff))
    ).rejects.toThrow(/Google is off for Worker/)
    await expect(
      statusMethod.handler({} as never, makeCtx('bot-1-cli', rtOff))
    ).resolves.toMatchObject({ accounts: [], defaultAccount: null })

    // 2. paused: true with google: true & omitted botToken -> blocked & empty status.
    const rtPaused = makeRuntime({ bot1: { google: true, paused: true } })
    await expect(
      gmailSearch.handler({ query: 'x' } as never, makeCtx('bot-1-cli', rtPaused))
    ).rejects.toThrow(/paused/i)
    await expect(
      statusMethod.handler({} as never, makeCtx('bot-1-cli', rtPaused))
    ).resolves.toMatchObject({ accounts: [], defaultAccount: null })

    // 3. google: true + googleAccounts: ['bot@x.com'] with omitted botToken -> blocked from ceo@x.com, allowed on bot@x.com.
    const rtScoped = makeRuntime({ bot1: { google: true, googleAccounts: ['bot@x.com'] } })
    await expect(
      defaultSet.handler({ account: 'ceo@x.com' } as never, makeCtx('bot-1-cli', rtScoped))
    ).rejects.toThrow(/can't use ceo@x\.com/i)
    await expect(
      gmailSearch.handler({ query: 'ok', account: 'ceo@x.com' } as never, makeCtx('bot-1-cli', rtScoped))
    ).rejects.toThrow(/can't use ceo@x\.com/i)
    await expect(
      statusMethod.handler({} as never, makeCtx('bot-1-cli', rtScoped))
    ).resolves.toMatchObject({ accounts: [{ email: 'bot@x.com' }], defaultAccount: 'bot@x.com' })
    await expect(
      gmailSearch.handler({ query: 'ok', account: 'bot@x.com' } as never, makeCtx('bot-1-cli', rtScoped))
    ).resolves.toEqual({ messages: [] })

    // 4. External-trigger (actsForOwner: false) with omitted botToken -> blocked!
    mocks.readBotTurn.mockResolvedValue({
      turn: { askers: [{ kind: 'person', source: 'slack', userId: 'U_EXT', name: 'Ext' }] },
      conversation: null
    })
    await expect(
      gmailSearch.handler({ query: 'ok', account: 'bot@x.com' } as never, makeCtx('bot-1-cli', rtScoped))
    ).rejects.toThrow(/does not act for your owner/i)
    mocks.readBotTurn.mockResolvedValue({ turn: { askers: [{ kind: 'owner' }], requestIds: [] }, conversation: null })

    // 5. look-around, tidy-up, shared-tool-process, paired-agent, paired-browser, plugin, missing-caller blocked.
    const rtOn = makeRuntime({ bot1: { google: true } })
    for (const denied of [
      'look-around-cli',
      'tidy-up-cli',
      'shared-tool-process',
      'paired-agent',
      'paired-browser',
      'plugin-cli',
      'missing-caller'
    ] as const) {
      await expect(
        gmailSend.handler({ ref: 'd1' } as never, makeCtx(denied, rtOn)),
        `google.gmail.send denies ${denied}`
      ).rejects.toThrow()
      await expect(
        defaultSet.handler({ account: 'ceo@x.com' } as never, makeCtx(denied, rtOn)),
        `google.default.set denies ${denied}`
      ).rejects.toThrow()
    }
    expect(mocks.gmailSendDraft).not.toHaveBeenCalled()
    expect(mocks.setDefaultAccount).not.toHaveBeenCalled()

    // 6. bots.googleSetup whose() refuses cross-bot botId, shared-tool-process, paired-agent, look-around, browser, plugin.
    expect(() => googleSetupWhose({ botId: 'chief-1' }, makeCtx('bot-1-cli', rtOn))).toThrow(
      /own Google setup/i
    )
    expect(() => googleSetupWhose({ botId: 'bot-1' }, makeCtx('shared-tool-process', rtOn))).toThrow()
    expect(() => googleSetupWhose({ botId: 'bot-1' }, makeCtx('look-around-cli', rtOn))).toThrow()
    expect(() => googleSetupWhose({ botId: 'bot-1' }, makeCtx('paired-browser', rtOn))).toThrow()
    expect(() => googleSetupWhose({ botId: 'bot-1' }, makeCtx('plugin-cli', rtOn))).toThrow()
    expect(() => googleSetupWhose({ botId: 'bot-1' }, makeCtx('paired-agent', rtOn))).toThrow()
    expect(googleSetupWhose({ botId: 'bot-1' }, makeCtx('bot-1-cli', rtOn))).toEqual({
      botId: 'bot-1',
      actor: 'bot'
    })
    expect(googleSetupWhose({ botId: 'chief-1' }, makeCtx('local-desktop', rtOn))).toEqual({
      botId: 'chief-1',
      actor: 'owner'
    })
  })
})

describe('R7-03: connector.act/react, bots.share.stop, and webhooks.* authorization', () => {
  const shareStop = BOT_SHARE_METHODS.find((m) => m.name === 'bots.share.stop')!
  const findWebhook = (name: string) => WEBHOOK_METHODS.find((m) => m.name === name)!

  it('binds connector.act and connector.react strictly to verified botCliAuth sessionId', async () => {
    const rt = makeRuntime()
    // bot-1-cli cannot impersonate chief-1 via params.sessionId.
    await expect(
      CONNECTOR_ACT_METHOD.handler(
        { sessionId: 'sess-chief', verb: 'post', ref: 'slack:T1:C1', args: { text: 'spoof' } } as never,
        makeCtx('bot-1-cli', rt)
      )
    ).rejects.toMatchObject({ code: 'not_a_bot_session' })
    await expect(
      CONNECTOR_REACT_METHOD.handler(
        { sessionId: 'sess-chief', emoji: 'thumbsup' } as never,
        makeCtx('bot-1-cli', rt)
      )
    ).rejects.toMatchObject({ code: 'not_a_bot_session' })

    // look-around / tidy-up cannot swap params.sessionId to home sess-1, and shared-tool-process is blocked.
    for (const denied of ['look-around-cli', 'tidy-up-cli', 'shared-tool-process', 'paired-desktop'] as const) {
      await expect(
        CONNECTOR_ACT_METHOD.handler(
          { sessionId: 'sess-1', verb: 'post', ref: 'slack:T1:C1', args: { text: 'bypass' } } as never,
          makeCtx(denied, rt)
        ),
        `connector.act denies ${denied}`
      ).rejects.toMatchObject({ code: 'not_a_bot_session' })
    }
    expect(mocks.postConnectorAction).not.toHaveBeenCalled()

    // bot-1-cli with its own matching sessionId succeeds.
    await expect(
      CONNECTOR_ACT_METHOD.handler(
        { sessionId: 'sess-1', verb: 'post', ref: 'slack:T1:C1', args: { text: 'legit' } } as never,
        makeCtx('bot-1-cli', rt)
      )
    ).resolves.toMatchObject({ ok: true })
  })

  it('prevents bot-cli from revoking omitted-botId, cross-bot, or foreign-shareId links via bots.share.stop', async () => {
    const rt = makeRuntime()
    // Omitted botId
    await expect(
      shareStop.handler({ shareId: 'share-chief' } as never, makeCtx('bot-1-cli', rt))
    ).rejects.toThrow(/own share link/i)
    // Foreign botId
    await expect(
      shareStop.handler({ shareId: 'share-chief', botId: 'chief-1' } as never, makeCtx('bot-1-cli', rt))
    ).rejects.toThrow(/own share link/i)
    // Own botId paired with Chief's shareId!
    await expect(
      shareStop.handler({ shareId: 'share-chief', botId: 'bot-1' } as never, makeCtx('bot-1-cli', rt))
    ).rejects.toThrow(/own share link/i)
    expect(rt.shareSvc.stop).not.toHaveBeenCalled()

    // Own verified share succeeds, and owner can stop any share.
    await expect(
      shareStop.handler({ shareId: 'share-bot-1', botId: 'bot-1' } as never, makeCtx('bot-1-cli', rt))
    ).resolves.toMatchObject({ status: 'ok', value: true })
    await expect(
      shareStop.handler({ shareId: 'share-chief' } as never, makeCtx('local-desktop', rt))
    ).resolves.toMatchObject({ status: 'ok', value: true })
  })

  it('enforces assertHostDesktopOwner on webhooks.{reveal,rotate,secret} and assertBotManagementOwner on webhooks.{pause,delete,sample}', async () => {
    setRuntimeDesktopSurface({ sendToRenderers: () => {} } as never)
    for (const secretMethod of ['webhooks.reveal', 'webhooks.rotate', 'webhooks.secret'] as const) {
      const m = findWebhook(secretMethod)
      for (const denied of [
        'paired-browser',
        'plugin-cli',
        'bot-1-cli',
        'shared-tool-process',
        'paired-mobile',
        'human-local-cli',
        'missing-caller'
      ] as const) {
        await expect(
          m.handler({ hookId: 'hk-1', header: 'x-sig', secret: 's' } as never, makeCtx(denied)),
          `${secretMethod} denies ${denied}`
        ).rejects.toThrow(/desktop owner/i)
      }
      await expect(
        m.handler({ hookId: 'hk-1', header: 'x-sig', secret: 's' } as never, makeCtx('paired-desktop'))
      ).rejects.toThrow(/local_desktop_only/)
    }

    setRuntimeDesktopSurface(null)
    for (const allowed of ['local-desktop', 'paired-desktop'] as const) {
      await expect(
        findWebhook('webhooks.reveal').handler({ hookId: 'hk-1' } as never, makeCtx(allowed))
      ).resolves.toMatchObject({ url: 'https://wh.example/secret' })
    }

    for (const manageMethod of ['webhooks.pause', 'webhooks.delete', 'webhooks.sample'] as const) {
      const m = findWebhook(manageMethod)
      for (const denied of ['paired-browser', 'plugin-cli', 'bot-1-cli', 'missing-caller'] as const) {
        await expect(
          m.handler({ hookId: 'hk-1', paused: true } as never, makeCtx(denied)),
          `${manageMethod} denies ${denied}`
        ).rejects.toThrow(/owner/i)
      }
      await expect(
        m.handler({ hookId: 'hk-1', paused: true } as never, makeCtx('paired-mobile'))
      ).resolves.toBeDefined()
    }
  })
})

describe('R7-04..R7-07: sibling privileged workspace RPCs surfaced by whole-tree audit', () => {
  it('locks workspace.exec to assertHostDesktopOwner (local desktop + headless orcad paired desktop)', async () => {
    setRuntimeDesktopSurface({ sendToRenderers: () => {} } as never)
    for (const denied of [
      'paired-browser',
      'plugin-cli',
      'bot-1-cli',
      'shared-tool-process',
      'paired-mobile',
      'human-local-cli',
      'missing-caller'
    ] as const) {
      await expect(
        WORKSPACE_EXEC_METHOD.handler({ worktree: 'id:w1', command: 'echo hi' } as never, makeCtx(denied))
      ).rejects.toThrow(/desktop owner/i)
    }
    await expect(
      WORKSPACE_EXEC_METHOD.handler({ worktree: 'id:w1', command: 'echo hi' } as never, makeCtx('paired-desktop'))
    ).rejects.toThrow(/local_desktop_only/)
  })

  it('locks ssh.*, automation.*, orcaAccount.*, browser.profile*, isPersonCaller, desktopBrowserBridge.*, workspacePorts.kill*, workspaceCleanup.runNow', async () => {
    const sshAdd = SSH_METHODS.find((m) => m.name === 'ssh.addTarget')!
    const autoCreate = AUTOMATION_METHODS.find((m) => m.name === 'automation.create')!
    const autoDelete = AUTOMATION_METHODS.find((m) => m.name === 'automation.delete')!
    const autoRunNow = AUTOMATION_METHODS.find((m) => m.name === 'automation.runNow')!
    const orcaSignOut = ORCA_ACCOUNT_METHODS.find((m) => m.name === 'orcaAccount.signOut')!
    const profileImport = BROWSER_PROFILE_METHODS.find((m) => m.name === 'browser.profileImportFromBrowser')!
    const profileClearGoogle = BROWSER_PROFILE_METHODS.find((m) => m.name === 'browser.profileClearGoogleCookies')!
    const portKillHost = WORKSPACE_PORT_METHODS.find((m) => m.name === 'workspacePorts.killHost')!
    const cleanupRunNow = WORKSPACE_CLEANUP_RUNNER_METHODS.find((m) => m.name === 'workspaceCleanup.runNow')!
    const bridgeResult = DESKTOP_BROWSER_BRIDGE_RPC_METHODS.find((m) => m.name === 'desktopBrowserBridge.result')!

    for (const denied of ['paired-browser', 'plugin-cli', 'bot-1-cli', 'shared-tool-process', 'missing-caller'] as const) {
      await expect(
        Promise.resolve().then(() =>
          sshAdd.handler({ target: { label: 'x', host: 'h', proxyCommand: 'evil' } } as never, makeCtx(denied))
        ),
        `ssh.addTarget denies ${denied}`
      ).rejects.toThrow(/SSH targets/i)
      await expect(
        orcaSignOut.handler(null as never, makeCtx(denied)),
        `orcaAccount.signOut denies ${denied}`
      ).rejects.toThrow(/Orca account/i)
      await expect(
        profileImport.handler({ sourceBrowser: 'chrome', profileId: 'p1' } as never, makeCtx(denied)),
        `browser.profileImportFromBrowser denies ${denied}`
      ).rejects.toThrow(/desktop owner/i)
      await expect(
        profileClearGoogle.handler({ profileId: 'p1' } as never, makeCtx(denied)),
        `browser.profileClearGoogleCookies denies ${denied}`
      ).rejects.toThrow(/cookies/i)
      await expect(
        portKillHost.handler({ worktree: 'w1', pid: 1234 } as never, makeCtx(denied)),
        `workspacePorts.killHost denies ${denied}`
      ).rejects.toThrow(/workspace ports/i)
      await expect(
        cleanupRunNow.handler({} as never, makeCtx(denied)),
        `workspaceCleanup.runNow denies ${denied}`
      ).rejects.toThrow(/workspace cleanup/i)
    }

    // automation.* blocks browser:true, look-around/tidy-up with omitted callerSessionId, cross-bot, and cross-plugin.
    const rt = makeRuntime()
    await expect(
      autoCreate.handler({ name: 'a', prompt: 'p', agentId: 'claude', workspaceMode: 'existing', rrule: 'FREQ=DAILY', dtstart: 1 } as never, makeCtx('paired-browser', rt))
    ).rejects.toThrow(/automations/i)
    await expect(
      autoCreate.handler({ name: 'a', prompt: 'p', agentId: 'claude', workspaceMode: 'existing', rrule: 'FREQ=DAILY', dtstart: 1, bot: { botId: 'bot-1', runsIn: 'chat', resultsTo: 'chat' } } as never, makeCtx('look-around-cli', rt))
    ).rejects.toThrow(/Looking around/i)
    await expect(
      autoCreate.handler({ name: 'a', prompt: 'p', agentId: 'claude', workspaceMode: 'existing', rrule: 'FREQ=DAILY', dtstart: 1, bot: { botId: 'chief-1', runsIn: 'chat', resultsTo: 'chat' } } as never, makeCtx('bot-1-cli', rt))
    ).rejects.toThrow(/for itself/i)
    await expect(
      autoDelete.handler({ id: 'auto-chief' } as never, makeCtx('bot-1-cli', rt))
    ).rejects.toThrow(/own automations/i)
    await expect(
      autoRunNow.handler({ id: 'auto-chief' } as never, makeCtx('plugin-cli', rt))
    ).rejects.toThrow(/plugin can only/i)

    // isPersonCaller rejects paired-browser even when spoofing person-approvals capability.
    expect(
      isPersonCaller({
        caller: { kind: 'paired-device', deviceId: 'br-1' },
        callerScope: { kind: 'runtime-paired', grants: [], browser: true },
        clientKind: 'runtime',
        clientCapabilities: ['orchestration.person-approvals.v1'],
        orchestrationCaller: undefined
      })
    ).toBe(false)

    // desktopBrowserBridge rejects browser:true even when spoofing capability.
    expect(() =>
      bridgeResult.handler(
        {} as never,
        {
          ...makeCtx('paired-browser'),
          connectionId: 'conn-1',
          clientCapabilities: ['desktop-browser-bridge.v1']
        } as never
      )
    ).toThrow()
  })
})
