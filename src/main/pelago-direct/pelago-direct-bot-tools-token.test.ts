// Security & auth tests proving Pelago Direct bot sessions receive a session-scoped ORCA_BOT_TOOLS_TOKEN
// without inheriting ambient env tokens or leaking Model Fabric / Vault / IM / A2A secrets.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { AgentJournalItemBody } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { BOT_TOKEN_ENDED } from '../bots/bot-of-caller'
import { botStructuredSessionWiring } from '../bots/bot-structured-session-wiring'
import { resolveCallerBotFromRpc } from '../bots/pelago-org/pelago-governance-runtime-auth'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import {
  getStructuredAgentSessionHost,
  setStructuredAgentSessionHost
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { RpcContext } from '../runtime/rpc/core'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { resolveLiveDirectBotToolsToken } from './pelago-direct-bot-token'
import { PelagoDirectSessionAdapter } from './pelago-direct-session-adapter'
import type { PelagoDirectSession } from './pelago-direct-session-state'
import { buildSealedDirectShellEnv, runDirectSandboxedShell } from './pelago-direct-shell-runner'
import { prepareDirectSessionLaunchContext } from './pelago-direct-session-turn-helpers'
import { executeDirectSandboxedTool } from './pelago-direct-tool-runner'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeBot(id: string, folder: string, workspaceId: string): Bot {
  return {
    id,
    name: `Bot ${id}`,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder,
    folderWorkspaceId: workspaceId,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    hostMcpServers: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeRecord(sessionId: string, workspaceId: string): AgentSessionRecord {
  return {
    sessionId,
    provider: 'pelago-direct',
    location: {
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      wslDistro: null,
      workspaceId,
      workspaceKind: 'folder'
    },
    providerHandleChain: [],
    lease: {
      ownerProcess: null,
      reservedSpawnToken: null,
      claimStatus: 'idle',
      handoffStage: null
    }
  } as unknown as AgentSessionRecord
}

function makeRpcContext(bot: Bot, sessionId: string): RpcContext {
  const runtime = {
    bots: {
      enabled: () => true,
      list: () => [bot]
    },
    lookAround: {
      botOfLook: () => null
    }
  }
  return {
    runtime,
    caller: { kind: 'local-cli' },
    pairedDeviceId: undefined,
    sessionId
  } as unknown as RpcContext
}

function makeMinimalSink(): StructuredAgentSessionEventSink {
  return {
    appendItem: vi.fn(),
    publish: vi.fn(() => ({ accepted: true })),
    bindLiveText: vi.fn(() => () => undefined),
    publishLiveText: vi.fn(() => ({ accepted: true }))
  } as unknown as StructuredAgentSessionEventSink
}

beforeEach(async () => {
  const userData = await makeTempDir('pd-bot-token-env-')
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
})

afterEach(async () => {
  botToolRelay.close()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('Pelago Direct ORCA_BOT_TOOLS_TOKEN session scoping & sealing', () => {
  it('mints session-scoped ORCA_BOT_TOOLS_TOKEN for bot sessions, authenticates resolveCallerBotFromRpc, and scrubs echoed output', async () => {
    const root = await makeTempDir('pd-bot-token-')
    const botHome = join(root, 'bot-ops')
    await mkdir(botHome, { recursive: true })
    const bot = makeBot('bot-direct-ops', 'bot-ops', 'ws-bot-ops')
    const sessionId = 'sess-pd-bot-1'
    const record = makeRecord(sessionId, folderWorkspaceKey(bot.folderWorkspaceId))

    const wiring = botStructuredSessionWiring({
      store: () => ({ getBots: () => [bot], getRepos: () => [] }),
      bots: { endFirstRun: async () => undefined, memory: vi.fn() } as never,
      chats: {} as never,
      work: { turnNote: vi.fn(), handedOver: vi.fn(), turnEnded: vi.fn() },
      lookAround: {
        botOfLook: () => null,
        botOfTidyUp: () => null,
        lookTurnIsQuiet: () => false,
        update: vi.fn()
      },
      turnReplied: vi.fn()
    })

    const sources: StructuredAgentLaunchSources = {
      store: {} as never,
      resolveWorkspacePath: async () => botHome,
      resolveBaseEnvironment: async () => ({}),
      resolveAgentEnvironment: async () => ({}),
      resolveToolServers: wiring.resolveSessionToolServers,
      readOnlySession: wiring.readOnlySession
    }

    const adapter = new PelagoDirectSessionAdapter({
      sources,
      reads: () => ({
        contextFloor: async () => null,
        visitItems: async () => undefined,
        cursor: async () => ({ epoch: 'e1', sequence: 0 })
      }),
      readRecord: (id) => (id === sessionId ? record : null),
      readBotForSession: (_id, rec) => (rec ? wiring.resolveSessionBot(rec) : null),
      readSessionActsForOwner: () => true,
      onLifecycle: vi.fn()
    })

    const prevHost = getStructuredAgentSessionHost()
    setStructuredAgentSessionHost({
      deps: {
        store: {
          getConversation: (id: string) => (id === sessionId ? record : null),
          listConversations: () => [record]
        }
      }
    } as never)

    try {
      await adapter.acquire({
        identity: {
          sessionId,
          workspaceId: record.location.workspaceId,
          hostId: LOCAL_EXECUTION_HOST_ID,
          agent: 'pelago-direct',
          providerHandle: null
        },
        fence: 1,
        spawnToken: 'spawn-tok-1',
        events: makeMinimalSink()
      })

      // Pelago Direct should not be registered in launchedTools (MCP is dynamically managed per turn).
      expect(wiring.launchTools.outdated(sessionId)).toBe(false)
      expect(await wiring.launchTools.changed(sessionId)).toBe(false)

      const sessions = (adapter as unknown as { sessions: Map<string, PelagoDirectSession> })
        .sessions
      const liveSession = sessions.get(sessionId)
      const sessionToken = liveSession?.deps.botToolsToken
      expect(sessionToken).toBeTruthy()
      expect(sessionToken!.length).toBeGreaterThanOrEqual(24)
      // Security [M-3]: Pelago Direct bot token must NOT expose Host MCP relay folders.
      expect(botToolRelay.kept.of(sessionToken!)?.folders.host).toBeUndefined()

      // Security [M-3]: manageMcp must pass botToolsToken into vaultSecrets for scrubbing.
      const manageSpy = vi.spyOn(liveSession!.mcpBridge, 'manageMcp').mockResolvedValue({
        status: 'ok',
        servers: []
      })
      await adapter.manageMcp(record, { action: 'status' })
      expect(manageSpy).toHaveBeenCalledWith(
        { action: 'status' },
        expect.objectContaining({ vaultSecrets: expect.arrayContaining([sessionToken!]) })
      )
      manageSpy.mockRestore()

      const vaultSecret = 'vault-secret-live-987654'
      const sealedEnv = await buildSealedDirectShellEnv({
        sessionId,
        spawnToken: 'spawn-tok-1',
        botToolsToken: sessionToken,
        baseEnv: {
          ...process.env,
          ORCA_BOT_TOOLS_TOKEN: 'ambient-poison-token-must-never-win',
          orca_bot_tools_token: 'ambient-lowercase-poison',
          ANTHROPIC_API_KEY: 'sk-ant-drop-me',
          OPENAI_API_KEY: 'sk-openai-drop-me',
          PELAGO_MODEL_FABRIC_TOKEN: 'mf-drop-me',
          FEISHU_APP_SECRET: 'feishu-drop-me',
          PELAGO_IM_WEBHOOK_SECRET: 'im-drop-me',
          PELAGO_A2A_SIGNING_KEY: 'a2a-drop-me',
          ORCA_A2A_TOKEN: 'orca-a2a-drop-me',
          CUSTOM_VAULT_LEAK: vaultSecret,
          SAFE_FLAG: 'keep-ok'
        },
        vaultSecrets: [vaultSecret, sessionToken!]
      })

      // Session-scoped bot token is exposed cleanly; all ambient secrets remain stripped.
      expect(sealedEnv.ORCA_BOT_TOOLS_TOKEN).toBe(sessionToken)
      expect(sealedEnv.ORCA_AGENT_SESSION_ID).toBe(sessionId)
      expect(sealedEnv.SAFE_FLAG).toBe('keep-ok')
      expect(sealedEnv.ANTHROPIC_API_KEY).toBeUndefined()
      expect(sealedEnv.OPENAI_API_KEY).toBeUndefined()
      expect(sealedEnv.PELAGO_MODEL_FABRIC_TOKEN).toBeUndefined()
      expect(sealedEnv.FEISHU_APP_SECRET).toBeUndefined()
      expect(sealedEnv.PELAGO_IM_WEBHOOK_SECRET).toBeUndefined()
      expect(sealedEnv.PELAGO_A2A_SIGNING_KEY).toBeUndefined()
      expect(sealedEnv.ORCA_A2A_TOKEN).toBeUndefined()
      expect(sealedEnv.CUSTOM_VAULT_LEAK).toBeUndefined()

      // Authenticates `resolveCallerBotFromRpc` cleanly using the sealed shell env values!
      const resolved = resolveCallerBotFromRpc(makeRpcContext(bot, sessionId), {
        callerSessionId: sealedEnv.ORCA_AGENT_SESSION_ID,
        botToken: sealedEnv.ORCA_BOT_TOOLS_TOKEN
      })
      expect(resolved).toEqual({
        isAgent: true,
        callerBot: bot,
        verifiedSessionId: sessionId
      })

      // Real child shell receives the exact token in env, yet echoing it to stdout/stderr is scrubbed!
      const expectedSha = createHash('sha256').update(sessionToken!).digest('hex')
      const cmd =
        process.platform === 'win32'
          ? [
              '$t = $env:ORCA_BOT_TOOLS_TOKEN',
              '$h = [System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes($t))).Replace("-","").ToLower()',
              'Write-Output "HASH=$h|LEAK=$t|IM=$env:PELAGO_IM_SECRET|A2A=$env:PELAGO_A2A_TOKEN|MF=$env:PELAGO_MODEL_FABRIC_TOKEN|V=$env:CUSTOM_VAULT_LEAK"',
              '[Console]::Error.WriteLine("ERR_LEAK=$t")'
            ].join('; ')
          : 'printf "HASH=%s|LEAK=%s|IM=%s|A2A=%s|MF=%s|V=%s\\n" "$(printf "%s" "$ORCA_BOT_TOOLS_TOKEN" | shasum -a 256 | awk "{print \\$1}")" "$ORCA_BOT_TOOLS_TOKEN" "$PELAGO_IM_SECRET" "$PELAGO_A2A_TOKEN" "$PELAGO_MODEL_FABRIC_TOKEN" "$CUSTOM_VAULT_LEAK"; printf "ERR_LEAK=%s\\n" "$ORCA_BOT_TOOLS_TOKEN" >&2'

      const run = await runDirectSandboxedShell({
        launchDirectory: botHome,
        sessionId,
        spawnToken: 'spawn-tok-1',
        botToolsToken: sessionToken,
        command: cmd,
        baseEnv: {
          ...process.env,
          ORCA_BOT_TOOLS_TOKEN: 'ambient-poison-token-must-never-win',
          PELAGO_IM_SECRET: 'im-secret-value',
          PELAGO_A2A_TOKEN: 'a2a-secret-value',
          PELAGO_MODEL_FABRIC_TOKEN: 'mf-secret-value',
          CUSTOM_VAULT_LEAK: vaultSecret
        },
        vaultSecrets: [vaultSecret]
      })

      expect(run.isError).toBe(false)
      expect(run.stdout).toContain(`HASH=${expectedSha}`)
      expect(run.stdout).toContain('LEAK=REDACTED')
      expect(run.stdout).toContain('IM=|A2A=|MF=|V=')
      expect(run.stderr).toContain('ERR_LEAK=REDACTED')
      expect(run.stdout).not.toContain(sessionToken!)
      expect(run.stderr).not.toContain(sessionToken!)
      expect(run.combinedText).not.toContain(sessionToken!)
      expect(run.combinedText).not.toContain(vaultSecret)

      // Revoking the bot immediately invalidates the token in resolveCallerBotFromRpc.
      await botToolRelay.revoke(bot.id)
      expect(() =>
        resolveCallerBotFromRpc(makeRpcContext(bot, sessionId), {
          callerSessionId: sessionId,
          botToken: sessionToken
        })
      ).toThrow(BOT_TOKEN_ENDED)

      await adapter.closeAll()
    } finally {
      setStructuredAgentSessionHost(prevHost)
    }
  })

  it('strips ambient process/baseEnv ORCA_BOT_TOOLS_TOKEN for IDE and read-only sessions (fail-closed)', async () => {
    const dir = await makeTempDir('pd-ide-fail-closed-')
    const prevAmbient = process.env.ORCA_BOT_TOOLS_TOKEN
    process.env.ORCA_BOT_TOOLS_TOKEN = 'ambient-host-bot-token-should-never-inherit'

    try {
      const resolveToolServers = vi.fn(async () => {
        throw new Error('resolveToolServers must not be called for IDE or read-only sessions')
      })
      const baseSources: StructuredAgentLaunchSources = {
        store: {} as never,
        resolveWorkspacePath: async () => dir,
        resolveBaseEnvironment: async () => ({}),
        resolveAgentEnvironment: async () => ({}),
        resolveToolServers
      }

      // 1. Non-bot IDE session never calls resolveToolServers and never inherits process.env token.
      const ideLaunch = await prepareDirectSessionLaunchContext({
        sessionId: 'sess-ide-1',
        record: makeRecord('sess-ide-1', 'ws-repo-1'),
        launchDirectory: dir,
        spawnToken: 'spawn-ide-1',
        initialBot: null,
        actsForOwner: true,
        sources: baseSources
      })
      expect(ideLaunch.botToolsToken).toBeUndefined()
      expect(resolveToolServers).not.toHaveBeenCalled()

      // 2. Read-only bot sessions (look-around / reply-only) never mint or receive ORCA_BOT_TOOLS_TOKEN.
      for (const mode of ['look-around', 'reply-only'] as const) {
        const roLaunch = await prepareDirectSessionLaunchContext({
          sessionId: `sess-ro-${mode}`,
          record: makeRecord(`sess-ro-${mode}`, 'ws-bot-1'),
          launchDirectory: dir,
          spawnToken: `spawn-${mode}`,
          initialBot: { id: 'bot-1', paused: false },
          actsForOwner: true,
          sources: { ...baseSources, readOnlySession: () => mode }
        })
        expect(roLaunch.botToolsToken).toBeUndefined()
      }

      // 3. Paused bot, actsForOwner=false, or aborted launch signal must never call resolveToolServers.
      const pausedLaunch = await prepareDirectSessionLaunchContext({
        sessionId: 'sess-paused',
        record: makeRecord('sess-paused', 'ws-bot-1'),
        launchDirectory: dir,
        spawnToken: 'spawn-paused',
        initialBot: { id: 'bot-1', paused: true },
        actsForOwner: true,
        sources: baseSources
      })
      expect(pausedLaunch.botToolsToken).toBeUndefined()

      const nonOwnerLaunch = await prepareDirectSessionLaunchContext({
        sessionId: 'sess-ext',
        record: makeRecord('sess-ext', 'ws-bot-1'),
        launchDirectory: dir,
        spawnToken: 'spawn-ext',
        initialBot: { id: 'bot-1', paused: false },
        actsForOwner: false,
        sources: baseSources
      })
      expect(nonOwnerLaunch.botToolsToken).toBeUndefined()

      const abortedCtrl = new AbortController()
      abortedCtrl.abort('cancelled')
      const abortedLaunch = await prepareDirectSessionLaunchContext({
        sessionId: 'sess-aborted',
        record: makeRecord('sess-aborted', 'ws-bot-1'),
        launchDirectory: dir,
        spawnToken: 'spawn-aborted',
        initialBot: { id: 'bot-1', paused: false },
        actsForOwner: true,
        signal: abortedCtrl.signal,
        sources: baseSources
      })
      expect(abortedLaunch.botToolsToken).toBeUndefined()
      expect(resolveToolServers).not.toHaveBeenCalled()

      // 3. buildSealedDirectShellEnv strips ambient process.env AND baseEnv ORCA_BOT_TOOLS_TOKEN when omitted.
      const fromProcess = await buildSealedDirectShellEnv({
        sessionId: 'sess-ide-1',
        spawnToken: 'spawn-ide-1'
      })
      expect(fromProcess.ORCA_BOT_TOOLS_TOKEN).toBeUndefined()
      expect(Object.keys(fromProcess).some((k) => k.toUpperCase() === 'ORCA_BOT_TOOLS_TOKEN')).toBe(
        false
      )

      const fromBase = await buildSealedDirectShellEnv({
        sessionId: 'sess-ide-1',
        baseEnv: {
          PATH: process.env.PATH,
          ORCA_BOT_TOOLS_TOKEN: 'ambient-base-token',
          orca_bot_tools_token: 'ambient-lower-token',
          PELAGO_IM_TOKEN: 'drop-im',
          PELAGO_A2A_SECRET: 'drop-a2a',
          ANTHROPIC_API_KEY: 'drop-anthropic'
        }
      })
      expect(fromBase.ORCA_BOT_TOOLS_TOKEN).toBeUndefined()
      expect(fromBase.PELAGO_IM_TOKEN).toBeUndefined()
      expect(fromBase.PELAGO_A2A_SECRET).toBeUndefined()
      expect(fromBase.ANTHROPIC_API_KEY).toBeUndefined()
    } finally {
      if (prevAmbient === undefined) {
        delete process.env.ORCA_BOT_TOOLS_TOKEN
      } else {
        process.env.ORCA_BOT_TOOLS_TOKEN = prevAmbient
      }
    }
  })

  it('forwards botToolsToken into run_shell during runPelagoDirectTurnLoop while scrubbing it from LLM tool_result and journal output', async () => {
    const root = await makeTempDir('pd-loop-token-')
    const sessionToken = 'bot-loop-secret-token-abcdef123456'
    const expectedSha = createHash('sha256').update(sessionToken).digest('hex')
    const recorded: AgentJournalItemBody[] = []
    let seenToolResultText = ''
    let iter = 0

    const cmd =
      process.platform === 'win32'
        ? [
            '$t = $env:ORCA_BOT_TOOLS_TOKEN',
            '$h = [System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes($t))).Replace("-","").ToLower()',
            'Write-Output "SHA=$h|RAW=$t"'
          ].join('; ')
        : 'printf "SHA=%s|RAW=%s\\n" "$(printf "%s" "$ORCA_BOT_TOOLS_TOKEN" | shasum -a 256 | awk "{print \\$1}")" "$ORCA_BOT_TOOLS_TOKEN"'

    const mkStream = (events: ModelFabricStreamEvent[]) => ({
      providerId: 'mock',
      modelId: 'mock-model',
      protocol: 'openai-chat' as const,
      events: (async function* () {
        for (const ev of events) {
          yield ev
        }
      })(),
      getUsage: () => ({
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheCreationTokens: 0
      })
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-loop-tok',
      agent: 'pelago-direct',
      botId: 'bot-loop-1',
      spawnToken: 'spawn-loop-1',
      botToolsToken: sessionToken,
      vaultSecrets: [sessionToken],
      launchDirectory: root,
      turnScope: { kind: 'turn', turnItemId: 't-loop-1' },
      selection: { providerId: 'mock', modelId: 'mock-model' },
      systemPrompts: ['You are helpful.'],
      history: [],
      userParts: [{ kind: 'text', text: 'Run shell check' }],
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: {
        appendItem: (_id, body) => {
          recorded.push(body)
        },
        publish: () => ({ accepted: true }),
        bindLiveText: () => () => undefined,
        publishLiveText: () => ({ accepted: true })
      },
      signal: new AbortController().signal,
      modelFabricService: {
        streamIr: async (_meta, ir) => {
          iter += 1
          if (iter === 1) {
            return mkStream([
              {
                kind: 'block_start',
                blockKey: 'c0',
                blockKind: 'tool_call',
                callId: 'call-sh-1',
                name: 'run_shell'
              },
              {
                kind: 'block_stop',
                blockKey: 'c0',
                argsJson: JSON.stringify({ command: cmd })
              }
            ])
          }
          const tr = ir.messages.at(-1)?.parts.find((p) => p.kind === 'tool_result')
          seenToolResultText = tr?.kind === 'tool_result' ? tr.text : ''
          return mkStream([
            { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Done' }
          ])
        }
      }
    })

    expect(res.outcome).toBe('completed')
    expect(seenToolResultText).toContain(`SHA=${expectedSha}`)
    expect(seenToolResultText).toContain('RAW=REDACTED')
    expect(seenToolResultText).not.toContain(sessionToken)
    const completedShell = recorded.find(
      (b) => b.kind === 'tool-call' && b.name === 'run_shell' && b.state === 'completed'
    )
    expect(completedShell?.kind === 'tool-call' && completedShell.output?.head).toContain(
      `SHA=${expectedSha}`
    )
    expect(completedShell?.kind === 'tool-call' && completedShell.output?.head).not.toContain(
      sessionToken
    )
  })

  it('enforces [H-5] fail-closed live token re-validation (null initialBotId, paused, non-owner, mid-turn pause) and [M-3] auto-scrubbing', async () => {
    const activeBot = makeBot('bot-live-1', 'bot-live-1', 'ws-live-1')
    const pausedBot: Bot = { ...activeBot, paused: true }
    const otherBot = makeBot('bot-other-2', 'bot-other-2', 'ws-other-2')
    const token = 'live-bot-token-secret-xyz987654'

    // Null/undefined initialBotId must fail closed (never fail open).
    expect(
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: null,
        readBot: () => activeBot,
        readActsForOwner: () => true
      })
    ).toBeUndefined()
    expect(
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: undefined,
        readBot: () => activeBot,
        readActsForOwner: () => true
      })
    ).toBeUndefined()

    // Paused bot, deleted bot, mismatched bot id, or non-owner turn must fail closed.
    expect(
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: activeBot.id,
        readBot: () => pausedBot,
        readActsForOwner: () => true
      })
    ).toBeUndefined()
    expect(
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: activeBot.id,
        readBot: () => null,
        readActsForOwner: () => true
      })
    ).toBeUndefined()
    expect(
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: activeBot.id,
        readBot: () => otherBot,
        readActsForOwner: () => true
      })
    ).toBeUndefined()
    expect(
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: activeBot.id,
        readBot: () => activeBot,
        readActsForOwner: () => false
      })
    ).toBeUndefined()
    expect(
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: activeBot.id,
        readBot: () => activeBot
      })
    ).toBeUndefined()

    // Active matching bot + actsForOwner === true succeeds.
    expect(
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: activeBot.id,
        readBot: () => activeBot,
        readActsForOwner: () => true
      })
    ).toBe(token)

    // Mid-turn pause revokes shell token on subsequent run_shell, while auto-scrubbing without explicit vaultSecrets.
    const root = await makeTempDir('pd-live-reval-')
    let liveBot: Bot = activeBot
    const getBotToolsToken = () =>
      resolveLiveDirectBotToolsToken({
        sessionBotToken: token,
        initialBotId: activeBot.id,
        readBot: () => liveBot,
        readActsForOwner: () => true
      })
    const expectedSha = createHash('sha256').update(token).digest('hex')
    const checkCmd =
      process.platform === 'win32'
        ? [
            '$t = $env:ORCA_BOT_TOOLS_TOKEN',
            'if ($t) { $h = [System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash([System.Text.Encoding]::UTF8.GetBytes($t))).Replace("-","").ToLower(); Write-Output "PRESENT=$h|RAW=$t" } else { Write-Output "ABSENT" }'
          ].join('; ')
        : 'if [ -n "$ORCA_BOT_TOOLS_TOKEN" ]; then printf "PRESENT=%s|RAW=%s\\n" "$(printf "%s" "$ORCA_BOT_TOOLS_TOKEN" | shasum -a 256 | awk "{print \\$1}")" "$ORCA_BOT_TOOLS_TOKEN"; else printf "ABSENT\\n"; fi'

    const firstCall = await executeDirectSandboxedTool(
      'run_shell',
      { command: checkCmd },
      { launchDirectory: root, sessionId: 'sess-reval', getBotToolsToken }
    )
    expect(firstCall.isError).toBe(false)
    expect(firstCall.text).toContain(`PRESENT=${expectedSha}`)
    expect(firstCall.text).toContain('RAW=REDACTED')
    expect(firstCall.text).not.toContain(token)

    liveBot = pausedBot
    const secondCall = await executeDirectSandboxedTool(
      'run_shell',
      { command: checkCmd },
      { launchDirectory: root, sessionId: 'sess-reval', getBotToolsToken }
    )
    expect(secondCall.isError).toBe(false)
    expect(secondCall.text).toContain('ABSENT')
    expect(secondCall.text).not.toContain(token)
  })

  it('does not fail acquire() when resolveToolServers throws (corrupt tools.json resilience)', async () => {
    const dir = await makeTempDir('pd-corrupt-tools-')
    const bot = makeBot('bot-resilient', 'bot-resilient', 'ws-resilient')
    const sessionId = 'sess-resilient-1'
    const record = makeRecord(sessionId, folderWorkspaceKey(bot.folderWorkspaceId))
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    const adapter = new PelagoDirectSessionAdapter({
      sources: {
        store: {} as never,
        resolveWorkspacePath: async () => dir,
        resolveBaseEnvironment: async () => ({}),
        resolveAgentEnvironment: async () => ({}),
        resolveToolServers: async () => {
          throw new Error('Corrupt bot-tools.json')
        }
      },
      reads: () => ({
        contextFloor: async () => null,
        visitItems: async () => undefined,
        cursor: async () => ({ epoch: 'e1', sequence: 0 })
      }),
      readRecord: (id) => (id === sessionId ? record : null),
      readBotForSession: () => bot,
      readSessionActsForOwner: () => true,
      onLifecycle: vi.fn()
    })

    try {
      const acquired = await adapter.acquire({
        identity: {
          sessionId,
          workspaceId: record.location.workspaceId,
          hostId: LOCAL_EXECUTION_HOST_ID,
          agent: 'pelago-direct',
          providerHandle: null
        },
        fence: 1,
        spawnToken: 'spawn-resilient-1',
        events: makeMinimalSink()
      })
      expect(acquired.acquisitionGeneration).toBeTruthy()
      const sessions = (adapter as unknown as { sessions: Map<string, PelagoDirectSession> })
        .sessions
      expect(sessions.get(sessionId)?.deps.botToolsToken).toBeUndefined()
      expect(warnSpy).toHaveBeenCalled()
      await adapter.closeAll()
    } finally {
      warnSpy.mockRestore()
    }
  })
})
