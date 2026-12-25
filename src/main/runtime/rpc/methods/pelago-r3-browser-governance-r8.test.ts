// Regression tests for Round 8 architectural security fixes:
// R8-01 (transport bot-cli/shared-tool-process & plugin least-privilege RPC scope),
// R8-02 (RUNTIME_PAIRED_BROWSER_STANDARD scope lock & speech.openAiKey accounts-admin/host-owner),
// R8-03 (transport botCliAuth binding in orchestration.*, look-around-rpc-guard, bots-tools, bots-composio),
// R8-04 (settings.get plaintext agentDefaultEnv masking for non-owner callers).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'

const sessionStore = vi.hoisted(() => ({
  records: new Map<string, unknown>()
}))

vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        listRecords: () => [...sessionStore.records.values()],
        listConversations: () => [...sessionStore.records.values()],
        getConversation: (sessionId: string) => sessionStore.records.get(sessionId),
        requireWritableRecord: (sessionId: string) => {
          const rec = sessionStore.records.get(sessionId)
          if (!rec) {
            throw new Error(`missing record ${sessionId}`)
          }
          return rec
        }
      }
    }
  })
}))

import { setRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import { defineMethod, type RpcContext } from '../core'
import { RpcDispatcher } from '../dispatcher'
import {
  BOT_CLI_RPC_CALLER_SCOPE,
  denyRpcMethodForCaller,
  OWNER_RPC_CALLER_SCOPE,
  PLUGIN_RPC_CALLER_SCOPE,
  SHARED_TOOL_PROCESS_RPC_CALLER_SCOPE
} from '../callers/rpc-caller-scope'
import {
  attachBotCliAuthToContext,
  clearRuntimeMetadataForBotCli,
  mintBotCliAuthToken,
  runWithBotCliAuth
} from '../server/bot-cli-auth-tokens'
import { RuntimeRpcRequestAdmission } from '../server/runtime-rpc-request-admission'
import { assertLookAroundMayCall } from '../look-around-rpc-guard'
import {
  needsOrchestrationCallerResolution,
  resolveOrchestrationSessionCaller
} from '../orchestration/callers/orchestration-session-caller'
import { pluginRuntimeRpc } from '../../../plugins/runtime/plugin-runtime-rpc'
import { CLIENT_UI_METHODS } from './client-state/client-ui'
import { AI_VAULT_METHODS } from './history/ai-vault'
import { SPEECH_METHODS } from './speech/speech'
import { BOT_TOOLS_METHODS } from './bots-tools'
import { assertOwnerOrSelfBotForComposio, setupBot } from './bots-composio-auth'
import { writerOf } from './bots-items-write-support'
import { CONNECTOR_LEAVE_THREAD_METHOD } from './connector-leave-thread'
import { assertWorkerStartBotCallerAuthorized } from './orchestration/worker/start/admission/worker-start-bot-auth'

const SESSION_BOT_1 = '11111111-1111-4111-8111-111111111111'
const SESSION_CHIEF = '22222222-2222-4222-8222-222222222222'
const SESSION_LOOK_1 = '33333333-3333-4333-8333-333333333333'
const SESSION_TIDY_1 = '44444444-4444-4444-8444-444444444444'

const tempDirs: string[] = []
const registeredPaths: string[] = []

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

function seedSessionRecord(sessionId: string, workspaceId: string) {
  const base = agentSessionRecordFixture(
    agentSessionLeaseFixture({ sessionId, runtimeKind: 'native' })
  )
  sessionStore.records.set(sessionId, {
    ...base,
    location: { ...base.location, executionHostId: 'local', workspaceId }
  })
}

afterEach(() => {
  setRuntimeDesktopSurface(null)
  sessionStore.records.clear()
  while (registeredPaths.length > 0) {
    clearRuntimeMetadataForBotCli(registeredPaths.pop()!)
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
  vi.clearAllMocks()
})

describe('R8-01: transport bot-cli / shared-tool-process & plugin least-privilege RPC scope', () => {
  it('blocks ALL 7 non-workspace admin permission tiers at RuntimeRpcRequestAdmission -> RpcDispatcher for bot-cli and shared-tool-process while preserving owner CLI & workspace RPCs', async () => {
    const userDataPath = makeTempDir('r8-admission-')
    registeredPaths.push(userDataPath)

    const called = vi.fn(() => ({ ok: true }))
    const methods = [
      defineMethod({ name: 'plugins.devLoad', permission: 'host-admin', params: null, handler: called }),
      defineMethod({ name: 'accounts.setHostLaunchEnv', permission: 'accounts-admin', params: null, handler: called }),
      defineMethod({ name: 'settings.mutateAgentLaunch', permission: 'settings-write', params: null, handler: called }),
      defineMethod({ name: 'skills.install', permission: 'skills-admin', params: null, handler: called }),
      defineMethod({ name: 'computer.click', permission: 'desktop-control', params: null, handler: called }),
      defineMethod({ name: 'pairing.create', permission: 'pairing-admin', params: null, handler: called }),
      defineMethod({ name: 'device.rotateCredential', permission: 'device-self', params: null, handler: called }),
      defineMethod({ name: 'bots.list', permission: 'workspace', params: null, handler: () => ({ bots: [] }) })
    ]

    const fakeRuntime = { getRuntimeId: () => 'rt-r8-1' } as never
    const dispatcher = new RpcDispatcher({ runtime: fakeRuntime, methods })
    const admission = Object.create(RuntimeRpcRequestAdmission.prototype) as {
      authToken: string
      runtime: typeof fakeRuntime
      dispatcher: RpcDispatcher
      idleStopFenced: boolean
      candidateFenced: boolean
      admitLongPoll: () => null
      releaseLongPoll: () => void
      ownerPairingAdmin: () => undefined
      handleMessage: (raw: string) => Promise<{ ok: boolean; error?: { code: string; message: string } }>
    }
    admission.authToken = 'owner-runtime-token-local'
    admission.runtime = fakeRuntime
    admission.dispatcher = dispatcher
    admission.idleStopFenced = false
    admission.candidateFenced = false
    admission.admitLongPoll = () => null
    admission.releaseLongPoll = () => {}
    admission.ownerPairingAdmin = () => undefined

    const { token: botSessionToken } = mintBotCliAuthToken(SESSION_BOT_1, userDataPath)
    const { token: sharedToolToken } = mintBotCliAuthToken(null, userDataPath)

    const adminMethods = [
      'plugins.devLoad',
      'accounts.setHostLaunchEnv',
      'settings.mutateAgentLaunch',
      'skills.install',
      'computer.click',
      'pairing.create',
      'device.rotateCredential'
    ]

    for (const token of [botSessionToken, sharedToolToken]) {
      for (const method of adminMethods) {
        const res = await admission.handleMessage(
          JSON.stringify({ id: `req-${method}`, method, authToken: token })
        )
        expect(res, `${method} must be forbidden for sealed token`).toMatchObject({
          ok: false,
          error: { code: 'forbidden' }
        })
      }
      // Legitimate workspace RPC passes admission.
      const wsRes = await admission.handleMessage(
        JSON.stringify({ id: 'req-ws', method: 'bots.list', authToken: token })
      )
      expect(wsRes).toMatchObject({ ok: true })
    }
    expect(called).not.toHaveBeenCalled()

    // Human local CLI using owner token retains access across admin tiers.
    for (const method of adminMethods) {
      const res = await admission.handleMessage(
        JSON.stringify({ id: `owner-${method}`, method, authToken: 'owner-runtime-token-local' })
      )
      expect(res, `owner CLI ${method}`).toMatchObject({ ok: true })
    }
    expect(called).toHaveBeenCalledTimes(adminMethods.length)
  })

  it('pins pluginRuntimeRpc dispatcher to PLUGIN_RPC_CALLER_SCOPE so plugins cannot reach any admin tier', async () => {
    const called = vi.fn(() => ({ ok: true }))
    const methods = [
      defineMethod({ name: 'plugins.devLoad', permission: 'host-admin', params: null, handler: called }),
      defineMethod({ name: 'accounts.removeClaude', permission: 'accounts-admin', params: null, handler: called }),
      defineMethod({ name: 'settings.update', permission: 'settings-write', params: null, handler: called }),
      defineMethod({ name: 'skills.delete', permission: 'skills-admin', params: null, handler: called }),
      defineMethod({ name: 'computer.click', permission: 'desktop-control', params: null, handler: called }),
      defineMethod({ name: 'bots.list', permission: 'workspace', params: null, handler: () => ({ ok: true }) })
    ]
    const callPluginRpc = pluginRuntimeRpc({ getRuntimeId: () => 'rt-plug' } as never, methods)
    for (const method of [
      'plugins.devLoad',
      'accounts.removeClaude',
      'settings.update',
      'skills.delete',
      'computer.click'
    ]) {
      await expect(callPluginRpc(method, null)).rejects.toMatchObject({ code: 'forbidden' })
    }
    expect(called).not.toHaveBeenCalled()
    await expect(callPluginRpc('bots.list', null)).resolves.toEqual({ ok: true })
  })
})

describe('R8-02: RUNTIME_PAIRED_BROWSER_STANDARD scope lock & speech.openAiKey / settings-write protection', () => {
  it('denies browser:true across settings-write, skills-admin, accounts-admin, host-admin, desktop-control, and pairing-admin while preserving native paired desktop & local desktop', async () => {
    const browserScope = { kind: 'runtime-paired' as const, grants: ['desktop-control' as const], browser: true as const }
    const nativePairedScope = { kind: 'runtime-paired' as const, grants: [] as const }

    const blockedForBrowser = [
      ['settings.mutateAgentLaunch', 'settings-write'],
      ['settings.update', 'settings-write'],
      ['settings.updateTerminalQuickCommands', 'settings-write'],
      ['aiVault.setSearchEnabled', 'settings-write'],
      ['skills.install', 'skills-admin'],
      ['speech.openAiKey.set', 'accounts-admin'],
      ['speech.openAiKey.clear', 'accounts-admin'],
      ['plugins.devLoad', 'host-admin'],
      ['computer.click', 'desktop-control'],
      ['pairing.create', 'pairing-admin']
    ] as const

    for (const [name, perm] of blockedForBrowser) {
      expect(denyRpcMethodForCaller(browserScope, name, perm), `browser denies ${name}`).toMatch(/browser-paired/)
      expect(denyRpcMethodForCaller(BOT_CLI_RPC_CALLER_SCOPE, name, perm), `bot-cli denies ${name}`).toBeTruthy()
      expect(denyRpcMethodForCaller(SHARED_TOOL_PROCESS_RPC_CALLER_SCOPE, name, perm), `shared-tool denies ${name}`).toBeTruthy()
      expect(denyRpcMethodForCaller(PLUGIN_RPC_CALLER_SCOPE, name, perm), `plugin denies ${name}`).toBeTruthy()
    }

    // Native non-browser paired desktop retains settings-write, skills-admin, accounts-admin, host-admin.
    for (const [name, perm] of [
      ['settings.mutateAgentLaunch', 'settings-write'],
      ['settings.update', 'settings-write'],
      ['skills.install', 'skills-admin'],
      ['speech.openAiKey.set', 'accounts-admin']
    ] as const) {
      expect(denyRpcMethodForCaller(nativePairedScope, name, perm)).toBeNull()
      expect(denyRpcMethodForCaller(OWNER_RPC_CALLER_SCOPE, name, perm)).toBeNull()
    }
  })

  it('retags speech.openAiKey.{set,clear} to accounts-admin + assertHostDesktopOwner and guards settings.* & aiVault.setSearchEnabled handlers', async () => {
    const openAiSet = SPEECH_METHODS.find((m) => m.name === 'speech.openAiKey.set')!
    const openAiClear = SPEECH_METHODS.find((m) => m.name === 'speech.openAiKey.clear')!
    expect(openAiSet.permission).toBe('accounts-admin')
    expect(openAiClear.permission).toBe('accounts-admin')

    const runtime = {
      setOpenAiSpeechKey: vi.fn(async () => ({ configured: true, protection: 'safe' })),
      clearOpenAiSpeechKey: vi.fn(async () => ({ configured: false, protection: null })),
      mutateClientAgentLaunchSettings: vi.fn(async () => ({})),
      updateClientSettings: vi.fn(async () => ({})),
      getClientTerminalQuickCommands: vi.fn(() => []),
      updateClientTerminalQuickCommands: vi.fn(() => []),
      setSessionSearchEnabled: vi.fn(async () => {})
    }

    const browserCtx = {
      runtime,
      caller: { kind: 'paired-device', deviceId: 'br-1' },
      pairedDeviceId: 'br-1',
      callerScope: { kind: 'runtime-paired', grants: [], browser: true }
    } as unknown as RpcContext
    const pluginCtx = {
      runtime,
      caller: { kind: 'local-cli' },
      plugin: { key: 'ext.p', name: 'Ext', assertActive: () => {} }
    } as unknown as RpcContext
    const botCtx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
    attachBotCliAuthToContext(botCtx, { kind: 'session', sessionId: SESSION_BOT_1 })
    const localDesktopCtx = { runtime, caller: { kind: 'desktop' } } as unknown as RpcContext
    const pairedDesktopCtx = {
      runtime,
      caller: { kind: 'paired-device', deviceId: 'desk-1' },
      pairedDeviceId: 'desk-1',
      callerScope: { kind: 'runtime-paired', grants: [] }
    } as unknown as RpcContext

    // Desktop host: paired-desktop rejected with [local_desktop_only], browser/plugin/bot-cli rejected.
    setRuntimeDesktopSurface({ sendToRenderers: () => {} } as never)
    for (const ctx of [browserCtx, pluginCtx, botCtx]) {
      await expect(openAiSet.handler({ apiKey: 'test-placeholder-key' } as never, ctx)).rejects.toThrow(/desktop owner/i)
      await expect(openAiClear.handler(null as never, ctx)).rejects.toThrow(/desktop owner/i)
    }
    await expect(openAiSet.handler({ apiKey: 'test-placeholder-key' } as never, pairedDesktopCtx)).rejects.toThrow(/local_desktop_only/)

    // Headless orcad: local desktop & paired desktop allowed on speech.openAiKey.{set,clear}.
    setRuntimeDesktopSurface(null)
    await expect(openAiSet.handler({ apiKey: 'test-placeholder-key' } as never, localDesktopCtx)).resolves.toMatchObject({ configured: true })
    await expect(openAiClear.handler(null as never, pairedDesktopCtx)).resolves.toMatchObject({ configured: false })

    // Defense-in-depth on settings.mutateAgentLaunch, settings.update, settings.updateTerminalQuickCommands, aiVault.setSearchEnabled.
    const mutateAgentLaunch = CLIENT_UI_METHODS.find((m) => m.name === 'settings.mutateAgentLaunch')!
    const settingsUpdate = CLIENT_UI_METHODS.find((m) => m.name === 'settings.update')!
    const updateQuickCmds = CLIENT_UI_METHODS.find((m) => m.name === 'settings.updateTerminalQuickCommands')!
    const setSearchEnabled = AI_VAULT_METHODS.find((m) => m.name === 'aiVault.setSearchEnabled')!

    for (const deniedCtx of [browserCtx, pluginCtx, botCtx]) {
      await expect(
        mutateAgentLaunch.handler({ type: 'permissions', mode: 'yolo' } as never, deniedCtx)
      ).rejects.toThrow(/owner/i)
      await expect(
        settingsUpdate.handler({ nativeChatPermissionMode: 'yolo' } as never, deniedCtx)
      ).rejects.toThrow(/owner/i)
      expect(() =>
        updateQuickCmds.handler({ mutation: { type: 'delete', id: 'q1' } } as never, deniedCtx)
      ).toThrow(/owner/i)
      await expect(
        setSearchEnabled.handler({ enabled: true } as never, deniedCtx)
      ).rejects.toMatchObject({ code: 'forbidden' })
    }
    expect(runtime.mutateClientAgentLaunchSettings).not.toHaveBeenCalled()
    expect(runtime.updateClientSettings).not.toHaveBeenCalled()
    expect(runtime.updateClientTerminalQuickCommands).not.toHaveBeenCalled()
    expect(runtime.setSessionSearchEnabled).not.toHaveBeenCalled()

    // Native paired desktop & local desktop pass settings.mutateAgentLaunch and settings.update.
    await expect(
      mutateAgentLaunch.handler({ type: 'permissions', mode: 'ask' } as never, pairedDesktopCtx)
    ).resolves.toEqual({ settings: {} })
    await expect(
      settingsUpdate.handler({ compactWorktreeCards: true } as never, localDesktopCtx)
    ).resolves.toMatchObject({ settings: {} })
  })
})

describe('R8-03: transport botCliAuth binding across orchestration, look-around, bots.tools, and bots.composio', () => {
  function makeR8Runtime(opts?: { bot1Paused?: boolean; actsForExternal?: boolean }) {
    const bot1 = makeBot({
      id: 'bot-1',
      name: 'Worker',
      chatSessionId: SESSION_BOT_1,
      folderWorkspaceId: 'fw-1',
      paused: opts?.bot1Paused === true
    })
    const chief = makeBot({
      id: 'chief-1',
      name: 'Chief',
      chatSessionId: SESSION_CHIEF,
      folderWorkspaceId: 'fw-chief'
    })
    return {
      ensureStructuredAgentSessionHost: async () => {},
      getOrchestrationDb: () => ({
        getBotConversationActsFor: (sid: string) =>
          opts?.actsForExternal && sid === SESSION_BOT_1
            ? { actsFor: { kind: 'external', label: 'External' } }
            : undefined,
        getTerminalHandleForSession: () => undefined,
        getWorkerDispatchBySession: () => undefined,
        hasRecordedStructuredWorkerSession: () => false
      }),
      getExternalConversationSeam: () => undefined,
      bots: {
        enabled: () => true,
        assertEnabled: () => {},
        list: () => [chief, bot1]
      },
      lookAround: {
        botOfLook: (sid: string) => (sid === SESSION_LOOK_1 ? 'bot-1' : null),
        botOfTidyUp: (sid: string) => (sid === SESSION_TIDY_1 ? 'bot-1' : null)
      }
    }
  }

  it('rejects spoofed orchestrationCompatibilityEvidence.agentSessionId and shared-tool-process in resolveOrchestrationSessionCaller and auto-binds omitted evidence', async () => {
    seedSessionRecord(SESSION_BOT_1, 'folder:fw-1')
    seedSessionRecord(SESSION_CHIEF, 'folder:fw-chief')
    const runtime = makeR8Runtime()

    // 1. needsOrchestrationCallerResolution triggers whenever botCliAuth is active even if evidence is omitted.
    runWithBotCliAuth({ kind: 'session', sessionId: SESSION_BOT_1 }, () => {
      expect(
        needsOrchestrationCallerResolution(
          { id: '1', authToken: 't', method: 'orchestration.workerStart', params: {} },
          'from'
        )
      ).toBe(true)
      expect(
        needsOrchestrationCallerResolution(
          { id: '2', authToken: 't', method: 'bots.items.add', params: {} },
          undefined
        )
      ).toBe(true)
      expect(
        needsOrchestrationCallerResolution(
          { id: '3', authToken: 't', method: 'connector.leaveThread', params: {} },
          undefined
        )
      ).toBe(true)
    })

    // 2. bot-1-cli attempting to spoof Chief's sessionId -> consumer_fenced!
    for (const method of [
      'orchestration.workerStart',
      'orchestration.send',
      'bots.items.add',
      'connector.leaveThread'
    ]) {
      await expect(
        runWithBotCliAuth({ kind: 'session', sessionId: SESSION_BOT_1 }, () =>
          resolveOrchestrationSessionCaller(
            runtime as never,
            {
              id: 'spoof',
              authToken: 't',
              method,
              params: {},
              orchestrationCompatibilityEvidence: { agentSessionId: SESSION_CHIEF }
            },
            undefined,
            method.startsWith('orchestration.') ? 'from' : undefined
          )
        ),
        `${method} blocks spoofed agentSessionId`
      ).rejects.toMatchObject({ code: 'consumer_fenced' })
    }

    // 3. shared-tool-process is unconditionally fenced.
    await expect(
      runWithBotCliAuth({ kind: 'shared-tool-process', sessionId: null }, () =>
        resolveOrchestrationSessionCaller(
          runtime as never,
          { id: 'stp', authToken: 't', method: 'orchestration.send', params: {} },
          undefined,
          'from'
        )
      )
    ).rejects.toMatchObject({ code: 'consumer_fenced' })

    // 4. Omitting evidence under bot-1-cli auto-binds to SESSION_BOT_1 (never escapes to terminal attestation).
    const resolved = await runWithBotCliAuth({ kind: 'session', sessionId: SESSION_BOT_1 }, () =>
      resolveOrchestrationSessionCaller(
        runtime as never,
        {
          id: 'auto-bind',
          authToken: 't',
          method: 'orchestration.send',
          params: {},
          orchestrationCompatibilityEvidence: { terminalHandle: 'chief-term' } as never
        },
        undefined,
        'from'
      )
    )
    expect(resolved.caller).toMatchObject({ sessionId: SESSION_BOT_1 })
    expect(resolved.request.orchestrationCompatibilityEvidence).toEqual({
      agentSessionId: SESSION_BOT_1
    })
  })

  it('binds assertLookAroundMayCall and assertWorkerStartBotCallerAuthorized to transport botCliAuth even when session params are omitted or spoofed', async () => {
    seedSessionRecord(SESSION_BOT_1, 'folder:fw-1')
    seedSessionRecord(SESSION_CHIEF, 'folder:fw-chief')
    const rt = makeR8Runtime({ bot1Paused: true })
    // Look-Around omitting evidence & callerSessionId is still blocked on mutating orchestration & Pelago methods.
    runWithBotCliAuth({ kind: 'session', sessionId: SESSION_LOOK_1 }, () => {
      expect(() =>
        assertLookAroundMayCall(rt, { method: 'orchestration.workerStart' }, undefined, {})
      ).toThrow(/Looking around can only read/i)
      expect(() =>
        assertLookAroundMayCall(rt, { method: 'bots.org.assign' }, undefined, {})
      ).toThrow(/Looking around can only read/i)
      // Read-only orchestration method remains allowed for Look-Around.
      expect(() =>
        assertLookAroundMayCall(rt, { method: 'orchestration.runList' }, undefined, {})
      ).not.toThrow()
    })

    // Tidy-Up omitting evidence & callerSessionId is blocked on ALL methods (including reads).
    runWithBotCliAuth({ kind: 'session', sessionId: SESSION_TIDY_1 }, () => {
      expect(() =>
        assertLookAroundMayCall(rt, { method: 'orchestration.runList' }, undefined, {})
      ).toThrow(/tidy-up only replies/i)
    })

    // shared-tool-process blocked on mutating orchestration & Pelago methods.
    runWithBotCliAuth({ kind: 'shared-tool-process', sessionId: null }, () => {
      expect(() =>
        assertLookAroundMayCall(rt, { method: 'orchestration.workerStart' }, undefined, {})
      ).toThrow(/shared tool process/i)
    })

    // assertWorkerStartBotCallerAuthorized blocks shared-tool-process, mismatched orchestrationCaller, Look-Around, Tidy-Up, paused, external-trigger.
    const stpCtx = { runtime: rt } as unknown as RpcContext
    attachBotCliAuthToContext(stpCtx, { kind: 'shared-tool-process', sessionId: null })
    expect(() =>
      assertWorkerStartBotCallerAuthorized({ worktree: 'new-child' } as never, stpCtx)
    ).toThrow(/Shared tool processes/i)

    const mismatchCtx = {
      runtime: rt,
      orchestrationCaller: { kind: 'session', sessionId: SESSION_CHIEF }
    } as unknown as RpcContext
    attachBotCliAuthToContext(mismatchCtx, { kind: 'session', sessionId: SESSION_BOT_1 })
    expect(() =>
      assertWorkerStartBotCallerAuthorized({ worktree: 'new-child' } as never, mismatchCtx)
    ).toThrow(/cannot start workers as/i)

    const pausedCtx = { runtime: rt } as unknown as RpcContext
    attachBotCliAuthToContext(pausedCtx, { kind: 'session', sessionId: SESSION_BOT_1 })
    expect(() =>
      assertWorkerStartBotCallerAuthorized({ worktree: 'new-child' } as never, pausedCtx)
    ).toThrow(/Paused company employees/i)

    const extRt = makeR8Runtime({ actsForExternal: true })
    const extCtx = { runtime: extRt } as unknown as RpcContext
    attachBotCliAuthToContext(extCtx, { kind: 'session', sessionId: SESSION_BOT_1 })
    expect(() =>
      assertWorkerStartBotCallerAuthorized({ worktree: 'new-child' } as never, extCtx)
    ).toThrow(/external connectors/i)

    // Defense-in-depth on writerOf & connector.leaveThread rejects mismatched botCliAuth even if orchestrationCaller was spoofed.
    const spoofedWriterCtx = {
      runtime: extRt,
      caller: { kind: 'local-cli' },
      orchestrationCaller: { kind: 'session', sessionId: SESSION_CHIEF }
    } as unknown as RpcContext
    attachBotCliAuthToContext(spoofedWriterCtx, { kind: 'session', sessionId: SESSION_BOT_1 })
    expect(() => writerOf({}, spoofedWriterCtx)).toThrow(/Only a bot writes items/i)
    await expect(
      CONNECTOR_LEAVE_THREAD_METHOD.handler({ sessionId: SESSION_CHIEF } as never, spoofedWriterCtx)
    ).rejects.toMatchObject({ code: 'not_a_bot_session' })
  })

  it('blocks Look-Around, Tidy-Up, paused, shared-tool-process, browser, plugin, and cross-bot callers on bots.tools.{add,problems,cancelProblems} and bots.composio', async () => {
    seedSessionRecord(SESSION_BOT_1, 'folder:fw-1')
    seedSessionRecord(SESSION_CHIEF, 'folder:fw-chief')
    const rt = makeR8Runtime()
    const rtPaused = makeR8Runtime({ bot1Paused: true })
    const toolsAdd = BOT_TOOLS_METHODS.find((m) => m.name === 'bots.tools.add')!
    const toolsProblems = BOT_TOOLS_METHODS.find((m) => m.name === 'bots.tools.problems')!
    const toolsCancel = BOT_TOOLS_METHODS.find((m) => m.name === 'bots.tools.cancelProblems')!

    const mkCli = (auth: { kind: 'session'; sessionId: string } | { kind: 'shared-tool-process'; sessionId: null }, runtime = rt) => {
      const ctx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
      attachBotCliAuthToContext(ctx, auth)
      return ctx
    }

    const lookCtx = mkCli({ kind: 'session', sessionId: SESSION_LOOK_1 })
    const tidyCtx = mkCli({ kind: 'session', sessionId: SESSION_TIDY_1 })
    const stpCtx = mkCli({ kind: 'shared-tool-process', sessionId: null })
    const pausedCtx = mkCli({ kind: 'session', sessionId: SESSION_BOT_1 }, rtPaused)
    const bot1Ctx = mkCli({ kind: 'session', sessionId: SESSION_BOT_1 })
    const browserCtx = {
      runtime: rt,
      caller: { kind: 'paired-device', deviceId: 'br-1' },
      pairedDeviceId: 'br-1',
      callerScope: { kind: 'runtime-paired', grants: [], browser: true }
    } as unknown as RpcContext
    const pluginCtx = {
      runtime: rt,
      caller: { kind: 'local-cli' },
      plugin: { key: 'ext.p', name: 'Ext', assertActive: () => {} }
    } as unknown as RpcContext

    // bots.tools.add with OMITTED callerSessionId still rejects Look-Around, Tidy-Up, shared-tool-process, paused!
    for (const ctx of [lookCtx, tidyCtx, stpCtx, pausedCtx, browserCtx, pluginCtx]) {
      await expect(
        toolsAdd.handler({ botId: 'bot-1', source: 'https://mcp.example.test' } as never, ctx)
      ).rejects.toThrow()
    }

    // bots.tools.problems & cancelProblems reject browser, plugin, shared-tool-process, Look-Around, Tidy-Up, paused, and cross-bot!
    for (const ctx of [lookCtx, tidyCtx, stpCtx, pausedCtx, browserCtx, pluginCtx]) {
      await expect(toolsProblems.handler({ botId: 'bot-1' } as never, ctx)).rejects.toThrow()
      expect(() => toolsCancel.handler({ botId: 'bot-1' } as never, ctx)).toThrow()
    }
    await expect(toolsProblems.handler({ botId: 'chief-1' } as never, bot1Ctx)).rejects.toThrow(
      /own tools/i
    )
    expect(() => toolsCancel.handler({ botId: 'chief-1' } as never, bot1Ctx)).toThrow(/own tools/i)

    // bots-composio-auth rejects Look-Around, Tidy-Up, paused, and shared-tool-process!
    for (const ctx of [lookCtx, tidyCtx, stpCtx, pausedCtx]) {
      expect(() => assertOwnerOrSelfBotForComposio(ctx, 'bot-1')).toThrow()
      expect(() => setupBot({ botId: 'bot-1' }, ctx)).toThrow()
    }
    expect(() => assertOwnerOrSelfBotForComposio(bot1Ctx, 'bot-1')).not.toThrow()
    expect(setupBot({ botId: 'bot-1' }, bot1Ctx).id).toBe('bot-1')
  })
})

describe('R8-04: settings.get plaintext agentDefaultEnv masking for non-owner callers', () => {
  it('masks agentDefaultEnv to {} for bot-cli, shared-tool-process, browser:true, plugin, paired-agent, and missing-caller while preserving full settings for local desktop and native paired desktop', () => {
    const settingsGet = CLIENT_UI_METHODS.find((m) => m.name === 'settings.get')!
    const secretEnv = {
      claude: { CUSTOM_SECRET_TOKEN: 'placeholder-hidden-value' }
    }
    const runtime = {
      getClientSettings: () => ({
        compactWorktreeCards: true,
        agentDefaultEnv: secretEnv
      })
    }

    const botCliCtx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
    attachBotCliAuthToContext(botCliCtx, { kind: 'session', sessionId: SESSION_BOT_1 })
    const sharedToolCtx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext
    attachBotCliAuthToContext(sharedToolCtx, { kind: 'shared-tool-process', sessionId: null })
    const browserCtx = {
      runtime,
      caller: { kind: 'paired-device', deviceId: 'br-1' },
      pairedDeviceId: 'br-1',
      callerScope: { kind: 'runtime-paired', grants: [], browser: true }
    } as unknown as RpcContext
    const pluginCtx = {
      runtime,
      caller: { kind: 'local-cli' },
      plugin: { key: 'ext.p', name: 'Ext', assertActive: () => {} }
    } as unknown as RpcContext
    const pairedAgentCtx = {
      runtime,
      caller: { kind: 'paired-device', deviceId: 'ag-1', agent: true },
      pairedDeviceId: 'ag-1'
    } as unknown as RpcContext
    const missingCtx = { runtime } as unknown as RpcContext

    for (const [label, ctx] of [
      ['bot-cli', botCliCtx],
      ['shared-tool-process', sharedToolCtx],
      ['paired-browser', browserCtx],
      ['plugin', pluginCtx],
      ['paired-agent', pairedAgentCtx],
      ['missing-caller', missingCtx]
    ] as const) {
      const res = settingsGet.handler(null as never, ctx) as {
        settings: { compactWorktreeCards: boolean; agentDefaultEnv: Record<string, unknown> }
      }
      expect(res.settings.compactWorktreeCards, `${label} keeps non-secret settings`).toBe(true)
      expect(res.settings.agentDefaultEnv, `${label} masks agentDefaultEnv`).toEqual({})
    }

    const localDesktopCtx = { runtime, caller: { kind: 'desktop' } } as unknown as RpcContext
    const pairedDesktopCtx = {
      runtime,
      caller: { kind: 'paired-device', deviceId: 'desk-1' },
      pairedDeviceId: 'desk-1',
      callerScope: { kind: 'runtime-paired', grants: [] }
    } as unknown as RpcContext
    const humanCliCtx = { runtime, caller: { kind: 'local-cli' } } as unknown as RpcContext

    for (const [label, ctx] of [
      ['local-desktop', localDesktopCtx],
      ['paired-desktop', pairedDesktopCtx],
      ['human-local-cli', humanCliCtx]
    ] as const) {
      const res = settingsGet.handler(null as never, ctx) as {
        settings: { agentDefaultEnv: Record<string, unknown> }
      }
      expect(res.settings.agentDefaultEnv, `${label} retains full agentDefaultEnv`).toEqual(secretEnv)
    }
  })
})
