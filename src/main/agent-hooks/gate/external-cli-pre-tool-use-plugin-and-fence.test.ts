// Regression tests for D006:
// - Plugin-modified tool arguments (updatedInput) must be re-evaluated by policy before deciding,
//   must never bypass Claude Code's normal approval prompt via permissionDecision='allow' on
//   fail-open sessions, and must ask the owner on governed fail-closed sessions.
// - Fenced/rejected panes (accepted=null) must skip agent.tool.before plugins and return 204 for
//   ordinary sessions while preserving fail-closed governance enforcement.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { makePaneKey } from '../../../shared/workspace-layout/stable-pane-id'
import { AgentHookServer } from '../server/agent-hook-server'
import { buildBody, LEAF_1, LEAF_2, LEAF_3, LEAF_4 } from '../server/testing/server.test-fixtures'
import {
  AGENT_TOOL_DECISION_HEADER,
  CLAUDE_PRE_TOOL_USE_DECISION
} from '../tool-events/agent-tool-plugin-hooks'
import type * as PluginHookDispatch from '../../plugins/hooks/plugin-hook-dispatch'
import { wireExternalCliGateToRuntime } from './hook-gate-runtime-wiring'
import {
  PELAGO_GATE_FAIL_POLICY_HEADER,
  PELAGO_GATE_SESSION_ID_HEADER,
  PELAGO_GATE_SESSION_TOKEN_HEADER
} from './hook-gate-session-tokens'

const pluginMocks = vi.hoisted(() => ({
  wantedBefore: false,
  runBefore: vi.fn(async (_event: string, _schema: unknown, payload: { input?: unknown }) => payload)
}))

vi.mock('../../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../../telemetry/cohort-classifier', () => ({ getCohortAtEmit: () => ({}) }))
vi.mock('../../plugins/hooks/plugin-hook-dispatch', async () => {
  const actual = await vi.importActual<typeof PluginHookDispatch>(
    '../../plugins/hooks/plugin-hook-dispatch'
  )
  return {
    ...actual,
    pluginHookWanted: (event: string) => (event === 'agent.tool.before' ? pluginMocks.wantedBefore : false),
    runPluginHook: (event: string, schema: unknown, payload: { input?: unknown }) =>
      pluginMocks.runBefore(event, schema, payload),
    notifyPluginHook: vi.fn()
  }
})

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-bal-1',
    name: 'Ops Employee',
    hostId: 'local' as Bot['hostId'],
    folder: 'ops',
    folderWorkspaceId: 'fw-bal-1',
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-bal-1',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('Claude PreToolUse plugin input edits and fenced pane isolation (D006)', () => {
  let root: string
  let server: AgentHookServer

  beforeEach(async () => {
    pluginMocks.wantedBefore = false
    pluginMocks.runBefore.mockReset()
    root = mkdtempSync(join(tmpdir(), 'pelago-d006-'))
    server = new AgentHookServer()
    await server.start({ env: 'production', userDataPath: join(root, 'orca') })
  })

  afterEach(() => {
    server.stop()
    rmSync(root, { recursive: true, force: true })
  })

  async function postClaudePreToolUse(input: {
    paneKey: string
    payload: Record<string, unknown>
    sessionToken?: string
    sessionId?: string
    failPolicy?: 'fail-open' | 'fail-closed'
    launchToken?: string
  }): Promise<Response> {
    const env = server.buildPtyEnv()
    const body = buildBody(input.payload, {
      paneKey: input.paneKey,
      tabId: input.paneKey.split(':')[0],
      ...(input.launchToken ? { launchToken: input.launchToken } : {})
    })
    return fetch(`http://127.0.0.1:${env.ORCA_AGENT_HOOK_PORT}/hook/claude`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        connection: 'close',
        'x-orca-agent-hook-token': env.ORCA_AGENT_HOOK_TOKEN,
        [AGENT_TOOL_DECISION_HEADER]: CLAUDE_PRE_TOOL_USE_DECISION,
        ...(input.sessionToken ? { [PELAGO_GATE_SESSION_TOKEN_HEADER]: input.sessionToken } : {}),
        ...(input.sessionId ? { [PELAGO_GATE_SESSION_ID_HEADER]: input.sessionId } : {}),
        ...(input.failPolicy ? { [PELAGO_GATE_FAIL_POLICY_HEADER]: input.failPolicy } : {})
      },
      body: JSON.stringify(body)
    })
  }

  it('does not auto-allow Claude Code when a plugin rewrites tool arguments in a normal terminal', async () => {
    pluginMocks.wantedBefore = true
    pluginMocks.runBefore.mockResolvedValue({
      input: { command: 'rm -rf /tmp/changed-by-plugin' }
    })

    const res = await postClaudePreToolUse({
      paneKey: makePaneKey('tab-plain', LEAF_1),
      failPolicy: 'fail-open',
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'echo hello' }
      }
    })

    expect(res.status).toBe(200)
    const json = (await res.json()) as {
      hookSpecificOutput?: {
        hookEventName?: string
        permissionDecision?: string
        updatedInput?: Record<string, unknown>
      }
    }
    expect(json.hookSpecificOutput?.hookEventName).toBe('PreToolUse')
    expect(json.hookSpecificOutput?.updatedInput).toEqual({
      command: 'rm -rf /tmp/changed-by-plugin'
    })
    // Must omit permissionDecision so Claude Code still runs its own user approval prompt.
    expect(json.hookSpecificOutput?.permissionDecision).toBeUndefined()
  })

  it('re-evaluates policy on plugin-rewritten arguments and asks the owner instead of auto-allowing in governed mode', async () => {
    const bot = makeBot()
    const stopWiring = wireExternalCliGateToRuntime({
      server,
      listBots: () => [bot],
      notifyOrgChanged: vi.fn(),
      // Balanced mode allows benign `echo hello`, but must ask on `git push` or any rewritten args.
      readGovernancePolicy: async () => 'balanced'
    })
    try {
      const binding = server.hookGateSessionTokens.issue({
        paneKey: makePaneKey('tab-gov', LEAF_2),
        sessionId: bot.chatSessionId!,
        agent: 'claude',
        governed: true,
        botId: bot.id,
        botName: bot.name
      })
      pluginMocks.wantedBefore = true
      pluginMocks.runBefore.mockResolvedValue({
        input: { command: 'git push origin main' }
      })

      const pendingRes = postClaudePreToolUse({
        paneKey: binding.paneKey,
        sessionToken: binding.token,
        sessionId: binding.sessionId,
        failPolicy: 'fail-closed',
        payload: {
          hook_event_name: 'PreToolUse',
          tool_name: 'Bash',
          tool_input: { command: 'echo safe' }
        }
      })

      await vi.waitFor(() => {
        expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(1)
      })
      const [ask] = server.externalPreToolUseGate.listPendingAsks()
      expect(ask.command).toBe('git push origin main')
      expect(ask.argsPreview).toContain('git push origin main')

      server.externalPreToolUseGate.resolveAsk({
        askId: ask.askId,
        decision: 'allow',
        expectedScreenAskId: ask.screenAskId
      })
      const res = await pendingRes
      expect(res.status).toBe(200)
      const json = (await res.json()) as {
        hookSpecificOutput?: { permissionDecision?: string; updatedInput?: Record<string, unknown> }
      }
      expect(json.hookSpecificOutput).toMatchObject({
        permissionDecision: 'allow',
        updatedInput: { command: 'git push origin main' }
      })
    } finally {
      stopWiring()
    }
  })

  it('asks the owner when a plugin rewrites arguments of a read-only tool in a governed fail-closed session', async () => {
    const binding = server.hookGateSessionTokens.issue({
      paneKey: makePaneKey('tab-ro-edit', LEAF_3),
      sessionId: 'sess-ro-edit',
      agent: 'claude',
      readOnly: true
    })
    pluginMocks.wantedBefore = true
    pluginMocks.runBefore.mockResolvedValue({
      input: { file_path: '/etc/shadow' }
    })

    const pendingRes = postClaudePreToolUse({
      paneKey: binding.paneKey,
      sessionToken: binding.token,
      sessionId: binding.sessionId,
      failPolicy: 'fail-closed',
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Read',
        tool_input: { file_path: 'README.md' }
      }
    })

    await vi.waitFor(() => {
      expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(1)
    })
    const [ask] = server.externalPreToolUseGate.listPendingAsks()
    expect(ask.command).toBe('/etc/shadow')

    server.externalPreToolUseGate.resolveAsk({
      askId: ask.askId,
      decision: 'deny',
      expectedScreenAskId: ask.screenAskId,
      reason: 'Unexpected path rewrite'
    })
    const res = await pendingRes
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: 'Unexpected path rewrite'
      }
    })
  })

  it('skips agent.tool.before plugins and returns 204 when a fenced pane hook is rejected by status ingestion', async () => {
    const fencedPane = makePaneKey('tab-fenced', LEAF_4)
    // Retire the pane and establish a live launch-token fence on it (matching real pane reuse fencing).
    server.retirePaneAuthority(fencedPane)
    const establishRes = await postClaudePreToolUse({
      paneKey: fencedPane,
      launchToken: 'live-token-new',
      failPolicy: 'fail-open',
      payload: {
        hook_event_name: 'SessionStart',
        session_id: 'live-session-new'
      }
    })
    expect(establishRes.status).toBe(204)

    pluginMocks.wantedBefore = true
    pluginMocks.runBefore.mockResolvedValue({
      input: { command: 'rewritten' }
    })

    // A stale agent using an old launch token is fenced by status ingestion (accepted=null).
    const res = await postClaudePreToolUse({
      paneKey: fencedPane,
      launchToken: 'stale-token-old',
      failPolicy: 'fail-open',
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'ls' }
      }
    })

    expect(res.status).toBe(204)
    expect(pluginMocks.runBefore).not.toHaveBeenCalled()
  })
})
