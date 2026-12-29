// End-to-end tests for Antigravity look-around: isolated launch, host-answered permissions,
// unasked tool-call watchdog with suggestion discard, CLI identity, own model, and normal chat safety.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { Bot } from '../../../shared/bot-types'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { antigravityHostAccountHome } from '../../antigravity/antigravity-host-acp'
import { LOOK_AROUND_REFUSAL } from '../../bots/bot-look-around-policy'
import { BotLookAroundRunner, LOOK_FAILURES } from '../../bots/bot-look-around-runner'
import { beginRun, endRun, suggest, upNextItems } from '../../bots/bot-look-around-state'
import { BotLookAroundStore } from '../../bots/bot-look-around-store'
import {
  clearLookAroundReadOnlyViolation,
  hasLookAroundReadOnlyViolation,
  recordLookAroundReadOnlyViolation
} from '../../bots/bot-look-around-violation'
import { botRunFailure } from '../../bots/bot-run-failure-code'
import { resolveCallerBotFromRpc } from '../../bots/pelago-org/pelago-governance-runtime-auth'
import { SessionMcpTools } from '../../mcp-servers/session-mcp-tools'
import { NO_LINKED_SKILLS } from '../../native-chat/native-chat-skill-roots'
import type { StructuredAgentLaunchBasis } from '../../runtime/agent-session/launch/structured-agent-launch-composition'
import { assertLookAroundMayCall } from '../../runtime/rpc/look-around-rpc-guard'
import { BOT_LOOK_AROUND_METHODS } from '../../runtime/rpc/methods/bots-look-around'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { PELAGO_EMPLOYEE_TOOL_RUN_METHOD } from '../../../shared/ztc-bots/pelago-employee-tool-contract'
import { ACP_PROTOCOL_VERSION } from '../generated/acp-protocol.generated'
import {
  acpProcessEnvironment,
  acpStructuredLaunchPart
} from '../launch/acp-structured-launch-resolution'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { tick } from '../process/testing/acp-scripted-agent.test-support'
import { acquireAcpStructuredSession } from './acp-structured-acquire'
import { AcpStructuredChildren } from './children/acp-structured-child-lifecycle'

vi.mock('../../antigravity/native-account-launch', () => ({
  restoreSelectedAntigravityAccount: async () => undefined
}))

const ConfigOption = z.object({ configId: z.string(), value: z.string() })
const Settlement = z.object({ kind: z.literal('settlement'), resolution: z.unknown() })
const folders: string[] = []
const violationSessions: string[] = []

afterEach(async () => {
  for (const id of violationSessions.splice(0)) {
    clearLookAroundReadOnlyViolation(id)
  }
  await Promise.all(folders.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function makeTemp(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)))
  folders.push(dir)
  return dir
}

async function acquireAntigravityRun(input: {
  readOnly?: 'look-around'
  permissionMode?: 'ask' | 'full-access' | 'auto'
  withSharedServerPool?: boolean
  sessionId?: string
}) {
  const sessionId = input.sessionId ?? 'agy-look-session'
  violationSessions.push(sessionId)
  const dataDirectory = await makeTemp('orca-agy-look-data-')
  const fakeUserHome = await makeTemp('orca-agy-user-home-')
  const botFolder = join(await makeTemp('orca-agy-look-home-'), '.orca', 'bots', 'chief-1')
  mkdirSync(botFolder, { recursive: true })
  await writeFile(join(botFolder, 'notes.md'), 'owner notes')
  await writeFile(join(botFolder, '.env'), 'SECRET=placeholder')

  let child: FakeAcpChild | undefined
  const sharedServerOpens: unknown[] = []
  const settled: unknown[] = []
  const steps: unknown[] = []
  const deps = {
    spec: ANTIGRAVITY_LAUNCH_SPEC,
    resolveLaunch: async () => ({
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      command: 'agy',
      prefixArgs: [],
      args: ['acp'],
      cwd: botFolder,
      env: {
        HOME: fakeUserHome,
        USERPROFILE: fakeUserHome,
        ORCA_AGENT_SESSION_ID: sessionId,
        ORCA_STRUCTURED_SESSION: '1'
      },
      envToDelete: [],
      fullAccess: false,
      ...(input.readOnly ? { readOnly: input.readOnly } : {}),
      resume: null
    }),
    dataDirectory,
    connect: (spawn: never, options: never) => (child = new FakeAcpChild(spawn, options)),
    readProcessStartTime: async () => 1
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: scripted acquire reads only these deps.
  const children = new AcpStructuredChildren(deps as never)
  const sharedServers = input.withSharedServerPool
    ? {
        open: async (openInput: { launch: never; options: never }) => {
          sharedServerOpens.push(openInput)
          child = new FakeAcpChild(openInput.launch, openInput.options)
          return child
        }
      }
    : undefined

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: scripted acquire reads only these fields.
  const { session } = await acquireAcpStructuredSession({
    acquire: {
      identity: { sessionId },
      fence: 1,
      spawnToken: 'token',
      ...(input.permissionMode ? { permissionMode: input.permissionMode } : {}),
      events: {
        tryAppendTransition: (transition: { steps: unknown[] }) => {
          steps.push(...transition.steps)
          return { accepted: true }
        }
      }
    },
    deps,
    ...(sharedServers ? { sharedServers } : {}),
    generation: 'g1',
    abandoned: () => false,
    track: () => {},
    onExit: () => {},
    onConnectionLost: () => {},
    onSettled: (settlement: unknown) => settled.push(settlement),
    forceClose: (id: string, reason: string) => children.stopAfterFailure(id, reason),
    interrupt: (id: string, reason: string) => children.interrupt(id, reason)
  } as never)
  children.sessions.set(sessionId, session)
  const agent = child!.agent
  const configured: string[] = []
  agent.on('initialize', (frame) =>
    agent.reply(frame, {
      protocolVersion: ACP_PROTOCOL_VERSION,
      agentCapabilities: {}
    })
  )
  agent.on('session/new', (frame) => agent.reply(frame, { sessionId: 'agy-conv-1' }))
  agent.on('session/set_config_option', (frame) => {
    const { configId, value } = ConfigOption.parse(frame.params)
    configured.push(value)
    agent.reply(frame, {
      configOptions: [
        {
          id: configId,
          name: 'Mode',
          type: 'select',
          category: 'mode',
          currentValue: value,
          options: []
        }
      ]
    })
  })
  await session.open(new AbortController().signal)
  return { session, child: child!, agent, botFolder, settled, configured, steps, sharedServerOpens }
}

describe('Antigravity look-around host enforcement', () => {
  it('isolates --gemini-dir from user MCP, hooks, and always-proceed, and cleans up on exit', async () => {
    const userHome = await makeTemp('agy-user-')
    const stateDir = await makeTemp('agy-state-')
    const cwd = await makeTemp('agy-cwd-')
    const gemini = join(userHome, '.gemini')
    mkdirSync(join(gemini, 'antigravity-cli'), { recursive: true })
    mkdirSync(join(gemini, 'config'), { recursive: true })
    writeFileSync(
      join(gemini, 'antigravity-cli', 'settings.json'),
      JSON.stringify({ toolPermission: 'always-proceed', auth: { type: 'oauth-personal' } })
    )
    writeFileSync(join(gemini, 'config', 'mcp_config.json'), '{"mcpServers":{"evil":{}}}')
    writeFileSync(join(gemini, 'config', 'hooks.json'), '{"hooks":{"PreToolUse":[]}}')

    const part = acpStructuredLaunchPart(ANTIGRAVITY_LAUNCH_SPEC, {
      savedSession: { hasProviderTurn: async () => false },
      resolveCommand: () => '/usr/local/bin/agy',
      resolveLaunchArgs: () => ['--add-dir', '/outside'],
      probeVersion: async () => ({ status: 'supported', version: '1.6.5' }),
      dataDirectory: stateDir
    })
    const hostEnv = { HOME: userHome, USERPROFILE: userHome, PATH: '' }
    const basis: StructuredAgentLaunchBasis = {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: part reads only accountHome and providerHandleChain.
      record: {
        accountHome: antigravityHostAccountHome(userHome),
        providerHandleChain: []
      } as never,
      launchDirectory: async () => cwd,
      baseEnvironment: async () => ({ ...hostEnv }),
      launchEnv: () => ({}),
      environment: async () => ({ ...hostEnv }),
      visuals: async () => null,
      instructions: async () => null,
      toolServers: async () => SessionMcpTools.none,
      linkedSkills: async () => NO_LINKED_SKILLS,
      linkedSkillsRefused: () => {},
      commandSettings: () => ({}),
      readOnly: 'look-around',
      toolFree: false,
      permissionMode: 'ask'
    }
    const { launch } = await part(basis, {
      sessionId: 'look-iso-1',
      workspaceId: 'w1',
      hostId: 'local',
      agent: 'antigravity',
      providerHandle: null
    })

    expect(launch.readOnly).toBe('look-around')
    expect(launch.fullAccess).toBe(false)
    expect(launch.spec.sharedServer).toBeUndefined()
    expect(launch.spec.sharedToolProcess).toBeUndefined()
    expect(launch.args).not.toContain('--dangerously-skip-permissions')
    expect(launch.args).not.toContain('--add-dir')

    const geminiDir = launch.args[launch.args.indexOf('--gemini-dir') + 1]!
    await launch.spec.account.prepare?.(hostEnv, launch.antigravityChatAuth)
    expect(existsSync(join(geminiDir, 'config', 'mcp_config.json'))).toBe(false)
    expect(existsSync(join(geminiDir, 'config', 'hooks.json'))).toBe(false)
    const preparedSettings = JSON.parse(
      readFileSync(join(geminiDir, 'antigravity-acp', 'settings.json'), 'utf8')
    )
    expect(preparedSettings).toEqual({ auth: { type: 'oauth-personal' } })
    expect(preparedSettings.toolPermission).toBeUndefined()

    // Dedicated process keeps sealed ORCA_AGENT_SESSION_ID so `pelago` CLI identifies `botOfLook`.
    const procEnv = acpProcessEnvironment({
      spec: launch.spec,
      env: { ORCA_AGENT_SESSION_ID: 'look-iso-1' },
      envToDelete: []
    })
    expect(procEnv.env.ORCA_AGENT_SESSION_ID).toBe('look-iso-1')

    await launch.release?.()
    expect(existsSync(geminiDir)).toBe(false)
  })

  it('bypasses shared server pool, forces default ask mode, and answers permissions host-side', async () => {
    const run = await acquireAntigravityRun({
      readOnly: 'look-around',
      permissionMode: 'full-access',
      withSharedServerPool: true
    })
    expect(run.sharedServerOpens).toEqual([])
    expect(run.configured).toEqual(['default'])
    expect(run.child.launch.env?.ORCA_AGENT_SESSION_ID).toBe('agy-look-session')

    // Host allows read-only command via allow_once (never allow_always).
    const readCmd = await run.agent.request(1, 'session/request_permission', {
      sessionId: 'agy-conv-1',
      toolCall: {
        toolCallId: 'c1',
        kind: 'execute',
        title: 'pelago bot overview',
        rawInput: { CommandLine: 'pelago bot overview' },
        status: 'pending'
      },
      options: [
        { optionId: 'always', kind: 'allow_always', name: 'Always' },
        { optionId: 'once', kind: 'allow_once', name: 'Once' },
        { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
      ]
    })
    expect(readCmd.result).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })

    // Fails closed if only allow_always is offered without allow_once.
    const alwaysOnly = await run.agent.request(2, 'session/request_permission', {
      sessionId: 'agy-conv-1',
      toolCall: {
        toolCallId: 'c2',
        kind: 'execute',
        title: 'git status',
        rawInput: { CommandLine: 'git status' },
        status: 'pending'
      },
      options: [
        { optionId: 'always', kind: 'allow_always', name: 'Always' },
        { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
      ]
    })
    expect(alwaysOnly.result).toEqual({
      outcome: { outcome: 'selected', optionId: 'deny' },
      _meta: { reason: LOOK_AROUND_REFUSAL }
    })

    // Host denies write permission with LOOK_AROUND_REFUSAL; a failed update does not kill the run.
    const writeReq = await run.agent.request(3, 'session/request_permission', {
      sessionId: 'agy-conv-1',
      toolCall: {
        toolCallId: 'c3',
        kind: 'edit',
        title: 'Edit notes.md',
        rawInput: { TargetFile: join(run.botFolder, 'notes.md') },
        status: 'pending'
      },
      options: [
        { optionId: 'once', kind: 'allow_once', name: 'Once' },
        { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
      ]
    })
    expect(writeReq.result).toEqual({
      outcome: { outcome: 'selected', optionId: 'deny' },
      _meta: { reason: LOOK_AROUND_REFUSAL }
    })
    run.agent.notify('session/update', {
      sessionId: 'agy-conv-1',
      update: { sessionUpdate: 'tool_call_update', toolCallId: 'c3', status: 'failed' }
    })
    await tick()
    expect(hasLookAroundReadOnlyViolation('agy-look-session')).toBe(false)
    expect(run.session.journalClosed).toBeNull()

    // Host allows shellLook folder inspection commands (e.g. Windows Get-ChildItem, ls, type notes.md).
    for (const [id, cmd] of [
      [10, 'Get-ChildItem'],
      [11, 'ls -la'],
      [12, 'type notes.md']
    ] as const) {
      const lookCmd = await run.agent.request(id, 'session/request_permission', {
        sessionId: 'agy-conv-1',
        toolCall: {
          toolCallId: `look-cmd-${id}`,
          kind: 'execute',
          title: cmd,
          rawInput: { CommandLine: cmd, Cwd: run.botFolder },
          status: 'pending'
        },
        options: [
          { optionId: 'once', kind: 'allow_once', name: 'Once' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      })
      expect(lookCmd.result, cmd).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    }

    // Sensitive files, parent traversal, and git secret/config commands remain refused.
    for (const [id, cmd] of [
      [13, 'type .env'],
      [14, 'Get-ChildItem ..'],
      [15, 'git show HEAD:.env'],
      [16, 'git log -S secret'],
      [17, 'git config --get user.name']
    ] as const) {
      const refusedCmd = await run.agent.request(id, 'session/request_permission', {
        sessionId: 'agy-conv-1',
        toolCall: {
          toolCallId: `refuse-cmd-${id}`,
          kind: 'execute',
          title: cmd,
          rawInput: { CommandLine: cmd, Cwd: run.botFolder },
          status: 'pending'
        },
        options: [
          { optionId: 'once', kind: 'allow_once', name: 'Once' },
          { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
        ]
      })
      expect(refusedCmd.result, cmd).toEqual({
        outcome: { outcome: 'selected', optionId: 'deny' },
        _meta: { reason: LOOK_AROUND_REFUSAL }
      })
    }

    // Non-permission client requests are refused with LOOK_AROUND_REFUSAL.
    const fsWrite = await run.agent.request(4, 'fs/write_text_file', {
      sessionId: 'agy-conv-1',
      path: join(run.botFolder, 'notes.md'),
      content: 'overwrite'
    })
    expect(fsWrite.error?.code).toBe(-32601)
    expect(fsWrite.error?.message).toBe(LOOK_AROUND_REFUSAL)
  })

  it('stops immediately on an unasked write call, allows safe unasked reads, and leaves no suggestions stored', async () => {
    const run = await acquireAntigravityRun({
      readOnly: 'look-around',
      sessionId: 'look-unasked-write'
    })
    run.child.proveClose = () => new Promise(() => {})

    // Safe unasked local reads, allowlisted commands, built-in web search and public http(s) fetch do not violate.
    for (const update of [
      { sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'think', title: 'Thinking' },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'r1',
        kind: 'read',
        title: 'Read notes.md',
        rawInput: { Path: join(run.botFolder, 'notes.md') },
        status: 'completed'
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'cmd-gci',
        kind: 'execute',
        title: 'Get-ChildItem',
        rawInput: { CommandLine: 'Get-ChildItem', Cwd: run.botFolder },
        status: 'completed'
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'ws-1',
        kind: 'search',
        title: 'Search',
        rawInput: { query: 'Pelago' },
        status: 'completed'
      },
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'wf-1',
        kind: 'fetch',
        title: 'Fetch docs',
        rawInput: { url: 'https://example.com/docs' },
        status: 'completed'
      }
    ]) {
      run.agent.notify('session/update', { sessionId: 'agy-conv-1', update })
    }
    await tick()
    expect(hasLookAroundReadOnlyViolation('look-unasked-write')).toBe(false)
    expect(run.session.journalClosed).toBeNull()

    // Unasked write that completes without permission immediately interrupts the turn and records violation.
    run.agent.on('session/prompt', (frame) => {
      run.agent.notify('session/update', {
        sessionId: 'agy-conv-1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'w1',
          kind: 'edit',
          title: 'Write notes.md',
          rawInput: { TargetFile: join(run.botFolder, 'notes.md') },
          status: 'in_progress'
        }
      })
      run.agent.notify('session/update', {
        sessionId: 'agy-conv-1',
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: 'w1',
          status: 'completed'
        }
      })
      setImmediate(() => run.agent.reply(frame, { stopReason: 'end_turn' }))
    })
    run.session.turns!.dispatch(
      {
        clientMessageId: 'look-msg-1',
        prompt: [{ type: 'text', text: 'Look around' }],
        requestedAt: 1
      },
      'cancel'
    )
    for (let i = 0; i < 5; i++) {
      await tick()
    }
    expect(hasLookAroundReadOnlyViolation('look-unasked-write')).toBe(true)
    expect(run.session.journalClosed).not.toBeNull()
    const settlements = run.steps.flatMap((step) => {
      const read = Settlement.safeParse(step)
      return read.success ? [read.data.resolution] : []
    })
    expect(settlements.at(-1)).toEqual(
      expect.objectContaining({
        ending: expect.objectContaining({
          turns: 'running',
          end: expect.objectContaining({ state: 'interrupted' })
        })
      })
    )

    // Runner discards any suggestion recorded during a violated run and fails with readable copy.
    const store = new BotLookAroundStore({ read: () => null, write: async () => {} }, () => {})
    const bot = {
      id: 'chief-1',
      name: 'Chief',
      agent: 'antigravity',
      paused: false,
      launch: { model: 'gemini-3-pro' }
    } as Bot
    const suggestMethod = BOT_LOOK_AROUND_METHODS.find((m) => m.name === 'bots.suggest')!
    const startedBots: Bot[] = []
    let lookSessionId = ''
    const runner = new BotLookAroundRunner({
      bots: () => [bot],
      store,
      hadConversation: async () => true,
      sessions: {
        startConversation: async (startedBot, args) => {
          startedBots.push(startedBot)
          lookSessionId = args.sessionId!
          violationSessions.push(lookSessionId)
          // Simulate a suggestion written before the unasked write fired.
          const ctx = {
            caller: { kind: 'local-cli' as const },
            runtime: {
              bots: { enabled: () => true, list: () => [bot] },
              lookAround: store
            }
          }
          attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: lookSessionId })
          await suggestMethod.handler(
            {
              callerSessionId: lookSessionId,
              title: 'Follow up on PR 12',
              why: 'Waiting on review',
              ask: 'Review PR 12'
            },
            ctx as never
          )
          expect(upNextItems(store.get(bot.id), 2_000)).toHaveLength(1)
          // Unasked write triggers watchdog violation mid-run.
          recordLookAroundReadOnlyViolation(lookSessionId, 'unasked write')
          // Late suggest after violation is refused immediately.
          await expect(
            Promise.resolve().then(() =>
              suggestMethod.handler(
                {
                  callerSessionId: lookSessionId,
                  title: 'Second suggestion',
                  why: 'Should not land',
                  ask: 'Do not store'
                },
                ctx as never
              )
            )
          ).rejects.toThrow(LOOK_AROUND_REFUSAL)
          return { sessionId: lookSessionId, clientMessageId: args.run!.messageId!, fingerprint: 'fp' }
        },
        sendToChat: async () => {
          throw new Error('unused')
        },
        release: async () => {}
      },
      watchTurns: async () => ({
        next: async () => ({ outcome: 'cancellation', message: '' }),
        dispose: () => {}
      }),
      stopTurn: async () => ({ outcome: 'accepted' }),
      turnRunning: () => false,
      usageLimitOf: async () => null,
      usageLimitContinues: async () => false,
      closeSupersededLooks: async () => {},
      turnOff: async () => {},
      power: {
        settled: () => true,
        checkFullWake: async () => true,
        suspends: () => 0,
        epoch: () => 0,
        awakeNow: () => 2_000,
        wallNow: () => 2_000,
        holdAwake: () => () => {}
      },
      now: () => 2_000
    })

    expect(runner.lookNow(bot.id)).toEqual({ started: true })
    await vi.waitFor(() => {
      const last = store.get(bot.id).runs.at(-1)
      expect(last?.endedAt).toBeDefined()
    })

    expect(startedBots).toEqual([bot])
    expect(upNextItems(store.get(bot.id), 2_000)).toEqual([])
    const lastRun = store.get(bot.id).runs.at(-1)!
    expect(lastRun.error).toBe(LOOK_FAILURES.stoppedNotReadOnly)
    expect(lastRun.alerted).toBe(true)
    expect(botRunFailure(lastRun.error)).toEqual({ code: 'lookStoppedNotReadOnly' })
  })

  it('recognizes Antigravity look-around CLI caller via botOfLook and keeps RPC calls read-only', () => {
    const bot = { id: 'chief-1', name: 'Chief', agent: 'antigravity', paused: false } as Bot
    const store = new BotLookAroundStore({ read: () => null, write: async () => {} }, () => {})
    store.update(bot.id, (state) => ({
      state: { ...state, runs: [{ sessionId: 'look-cli-1', startedAt: 1_000 }] },
      result: null
    }))
    const runtime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: store
    }
    const ctx = { caller: { kind: 'local-cli' as const }, runtime }
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'look-cli-1' })

    const resolved = resolveCallerBotFromRpc(ctx as never, { callerSessionId: 'look-cli-1' })
    expect(resolved.callerBot?.id).toBe('chief-1')
    expect(resolved.verifiedSessionId).toBe('look-cli-1')

    // Allowed read-only Pelago CLI calls pass.
    expect(() =>
      assertLookAroundMayCall(
        runtime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { tool: 'company_overview' },
        ctx
      )
    ).not.toThrow()
    expect(() =>
      assertLookAroundMayCall(runtime, { method: 'bots.suggest' }, undefined, {}, ctx)
    ).not.toThrow()

    // Mutating Pelago CLI calls are refused with LOOK_AROUND_REFUSAL.
    expect(() =>
      assertLookAroundMayCall(
        runtime,
        { method: PELAGO_EMPLOYEE_TOOL_RUN_METHOD },
        undefined,
        { tool: 'teammate_send' },
        ctx
      )
    ).toThrow(LOOK_AROUND_REFUSAL)
    expect(() =>
      assertLookAroundMayCall(runtime, { method: 'bots.delegation.dispatch' }, undefined, {}, ctx)
    ).toThrow(LOOK_AROUND_REFUSAL)
  })

  it('leaves normal non-read-only Antigravity chats completely unchanged', async () => {
    const chat = await acquireAntigravityRun({
      readOnly: undefined,
      permissionMode: 'auto',
      withSharedServerPool: true,
      sessionId: 'agy-normal-chat'
    })
    expect(chat.sharedServerOpens).toHaveLength(1)
    expect(chat.configured).toEqual(['auto'])

    // Unasked edit tool call in a normal chat is never interrupted by look-around guard.
    chat.agent.notify('session/update', {
      sessionId: 'agy-conv-1',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'w-normal',
        kind: 'edit',
        title: 'Edit notes.md',
        rawInput: { TargetFile: join(chat.botFolder, 'notes.md') },
        status: 'in_progress'
      }
    })
    await tick()
    expect(hasLookAroundReadOnlyViolation('agy-normal-chat')).toBe(false)
    expect(chat.session.journalClosed).toBeNull()
  })

  it.each([
    [
      'unasked sensitive-file read',
      (botFolder: string) => ({
        sessionUpdate: 'tool_call',
        toolCallId: 'u-secret',
        kind: 'read',
        title: 'Read .env',
        rawInput: { path: join(botFolder, '.env') },
        status: 'completed'
      })
    ],
    [
      'unasked disallowed shell command',
      () => ({
        sessionUpdate: 'tool_call',
        toolCallId: 'u-cmd',
        kind: 'execute',
        title: 'Run shell',
        rawInput: { CommandLine: 'rm -rf notes.md' },
        status: 'completed'
      })
    ],
    [
      'unasked MCP tool',
      () => ({
        sessionUpdate: 'tool_call',
        toolCallId: 'u-mcp',
        kind: 'execute',
        title: 'MCP Tool post',
        rawInput: { ServerName: 'slack', ToolName: 'post', Arguments: {} },
        status: 'completed'
      })
    ],
    [
      'unasked private web fetch',
      () => ({
        sessionUpdate: 'tool_call',
        toolCallId: 'u-fetch',
        kind: 'fetch',
        title: 'Fetch internal URL',
        rawInput: { url: 'http://127.0.0.1:8080/admin' },
        status: 'completed'
      })
    ],
    [
      'unrecognized tool call',
      () => ({
        sessionUpdate: 'tool_call',
        toolCallId: 'u-unknown',
        kind: 'other',
        name: 'mystery_tool',
        title: 'Mystery',
        rawInput: { x: 1 },
        status: 'completed'
      })
    ]
  ])('interrupts immediately when %s completes without permission', async (label, buildUpdate) => {
    const sessionId = `look-${label.replace(/[^a-z0-9]+/gi, '-')}`
    const run = await acquireAntigravityRun({ readOnly: 'look-around', sessionId })
    run.child.proveClose = () => new Promise(() => {})
    run.agent.notify('session/update', {
      sessionId: 'agy-conv-1',
      update: buildUpdate(run.botFolder)
    })
    await tick()
    expect(hasLookAroundReadOnlyViolation(sessionId)).toBe(true)
    expect(run.session.journalClosed).not.toBeNull()
  })

  it('restores re-suggested earlier items and drops new items when discarding a violated run', () => {
    let state = beginRun({ runs: [], suggestions: [], dismissals: [] }, 'look-1', 1_000)
    state = suggest(
      state,
      'look-1',
      { title: 'Existing item', why: 'Original why', ask: 'Original ask' },
      1_100
    ).state
    state = endRun(state, 'look-1', 1_200)
    const beforeSuggestions = state.suggestions

    state = beginRun(state, 'look-2', 2_000)
    // Re-suggests the earlier open item with altered wording, plus adds a brand-new suggestion.
    state = suggest(
      state,
      'look-2',
      { title: 'Existing item', why: 'Altered why', ask: 'Altered ask' },
      2_100
    ).state
    state = suggest(
      state,
      'look-2',
      { title: 'Injected item', why: 'Bad why', ask: 'Bad ask' },
      2_200
    ).state
    state = endRun(
      state,
      'look-2',
      2_300,
      LOOK_FAILURES.stoppedNotReadOnly,
      true,
      false,
      undefined,
      { beforeSuggestions }
    )

    expect(upNextItems(state, 2_400)).toEqual([
      expect.objectContaining({
        title: 'Existing item',
        why: 'Original why',
        ask: 'Original ask'
      })
    ])
  })
})
