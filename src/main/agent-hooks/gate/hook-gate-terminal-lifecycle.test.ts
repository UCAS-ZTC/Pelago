// Permanent regression tests for terminal status reporting and governed PreToolUse gate lifecycle (D003, D004, D005, D051).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { AgentHookServer } from '../server/agent-hook-server'
import { buildBody } from '../server/testing/server.test-fixtures'
import { AGENT_TOOL_DECISION_HEADER } from '../tool-events/agent-tool-plugin-hooks'
import { enrollPtyHookGateSession } from './hook-gate-runtime-wiring'
import {
  DEFAULT_HOOK_GATE_SESSION_TOKEN_TTL_MS,
  PELAGO_GATE_FAIL_POLICY_HEADER,
  PELAGO_GATE_SESSION_ID_HEADER,
  PELAGO_GATE_SESSION_TOKEN_HEADER
} from './hook-gate-session-tokens'
import { PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT } from './windows-pre-tool-use-gate-script'

vi.mock('../../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../../telemetry/cohort-classifier', () => ({ getCohortAtEmit: () => ({}) }))

function makeGovernedBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-gov-1',
    name: 'Finance Bot',
    hostId: 'local' as Bot['hostId'],
    folder: 'finance',
    folderWorkspaceId: 'fw-gov-1',
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-gov-1',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('terminal status reporting and governed PreToolUse gate across live PTY lifecycle', () => {
  let root: string
  let server: AgentHookServer

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'pelago-hook-lifecycle-'))
    server = new AgentHookServer()
    await server.start({ env: 'production', userDataPath: join(root, 'orca') })
  })

  afterEach(() => {
    vi.useRealTimers()
    server.stop()
    rmSync(root, { recursive: true, force: true })
  })

  async function postHook(
    targetServer: AgentHookServer,
    input: {
      agent: string
      paneKey: string
      payload: Record<string, unknown>
      sessionToken?: string
      sessionId?: string
      failPolicy?: 'fail-open' | 'fail-closed'
      decisionHeader?: string
    }
  ): Promise<Response> {
    const env = targetServer.buildPtyEnv()
    return fetch(`http://127.0.0.1:${env.ORCA_AGENT_HOOK_PORT}/hook/${input.agent}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        connection: 'close',
        'x-orca-agent-hook-token': env.ORCA_AGENT_HOOK_TOKEN,
        ...(input.decisionHeader ? { [AGENT_TOOL_DECISION_HEADER]: input.decisionHeader } : {}),
        ...(input.sessionToken ? { [PELAGO_GATE_SESSION_TOKEN_HEADER]: input.sessionToken } : {}),
        ...(input.sessionId ? { [PELAGO_GATE_SESSION_ID_HEADER]: input.sessionId } : {}),
        ...(input.failPolicy ? { [PELAGO_GATE_FAIL_POLICY_HEADER]: input.failPolicy } : {})
      },
      body: JSON.stringify(
        buildBody(input.payload, { paneKey: input.paneKey, tabId: input.paneKey.split(':')[0] })
      )
    })
  }

  it('keeps terminal status reporting and governed PreToolUse working after a terminal sits idle for over 2 hours (D003)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(1_760_000_000_000)

    const timedServer = new AgentHookServer()
    await timedServer.start({ env: 'production', userDataPath: join(root, 'orca-timed') })
    try {
      const ordinary = enrollPtyHookGateSession({
        server: timedServer,
        paneKey: 'tab-idle:ordinary',
        sessionId: 'sess-idle-ord',
        launchAgent: 'claude',
        worktreeId: 'wt-ordinary'
      })
      const governed = enrollPtyHookGateSession({
        server: timedServer,
        paneKey: 'tab-idle:governed',
        sessionId: 'sess-idle-gov',
        launchAgent: 'codex',
        readOnly: true,
        governed: true
      })

      // Advance well beyond the former 2-hour idle TTL (e.g. overnight 10 hours).
      vi.setSystemTime(1_760_000_000_000 + DEFAULT_HOOK_GATE_SESSION_TOKEN_TTL_MS * 5)

      const statusRes = await postHook(timedServer, {
        agent: 'claude',
        paneKey: ordinary.binding.paneKey,
        sessionToken: ordinary.binding.token,
        sessionId: ordinary.binding.sessionId,
        failPolicy: 'fail-open',
        payload: { hook_event_name: 'Stop', session_id: 'claude-sess-idle' }
      })
      expect(statusRes.status).toBe(204)

      const governedGateRes = await postHook(timedServer, {
        agent: 'codex',
        paneKey: governed.binding.paneKey,
        sessionToken: governed.binding.token,
        sessionId: governed.binding.sessionId,
        failPolicy: 'fail-closed',
        decisionHeader: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT.codex,
        payload: {
          hook_event_name: 'PreToolUse',
          tool_name: 'Read',
          tool_input: { file_path: 'README.md' }
        }
      })
      expect(governedGateRes.status).toBe(200)
      expect(await governedGateRes.json()).toMatchObject({ decision: 'allow' })
    } finally {
      timedServer.stop()
    }
  })

  it('accepts status reports from terminals reattached after app restart while still rejecting unknown tokens on governed PreToolUse (D004)', async () => {
    const enrolled = enrollPtyHookGateSession({
      server,
      paneKey: 'tab-reattach:leaf-1',
      sessionId: 'sess-reattach-1',
      launchAgent: 'claude',
      worktreeId: 'wt-ordinary'
    })
    const staleToken = enrolled.binding.token

    // Simulate app restart: old server stops (clearing in-memory tokens) and new server starts on same userDataPath.
    server.stop()
    const restarted = new AgentHookServer()
    await restarted.start({ env: 'production', userDataPath: join(root, 'orca') })
    server = restarted

    // Reattached terminal still carries its old PELAGO_HOOK_GATE_TOKEN in env when reporting status.
    const statusRes = await postHook(restarted, {
      agent: 'claude',
      paneKey: 'tab-reattach:leaf-1',
      sessionToken: staleToken,
      sessionId: 'sess-reattach-1',
      failPolicy: 'fail-open',
      payload: { hook_event_name: 'Stop', session_id: 'claude-reattach' }
    })
    expect(statusRes.status).toBe(204)

    // Governed PreToolUse with an unknown/stale token MUST STILL be rejected with 403 (fail-closed).
    const unknownGateRes = await postHook(restarted, {
      agent: 'codex',
      paneKey: 'tab-reattach:governed',
      sessionToken: staleToken,
      sessionId: 'sess-gov-old',
      failPolicy: 'fail-closed',
      decisionHeader: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT.codex,
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'rm -rf tmp' }
      }
    })
    expect(unknownGateRes.status).toBe(403)
    expect(await unknownGateRes.json()).toMatchObject({
      error: 'invalid_hook_session_token',
      reason: 'session_token_unknown'
    })
  })

  it('keeps status reports and governed PreToolUse working after pane key alias registration or pane move while blocking spoofed callers (D005)', async () => {
    const bot = makeGovernedBot()
    const remintedLaunchKey = '$$ABCDEFGH234567:L$$'
    const stablePaneKey = 'tab-new:11111111-1111-4111-8111-111111111111'
    const movedPaneKey = 'tab-final:22222222-2222-4222-8222-222222222222'
    const enrolled = enrollPtyHookGateSession({
      server,
      paneKey: remintedLaunchKey,
      sessionId: 'sess-moved-1',
      launchAgent: 'codex',
      worktreeId: 'fw-gov-1',
      readOnly: true,
      runtime: { bots: { list: () => [bot] } }
    })

    // Register alias (e.g. mobile / reminted pane key) mapping physical launch key -> stable key.
    server.registerPaneKeyAlias(remintedLaunchKey, stablePaneKey, 'pty-1', Date.now(), {
      authorityVerified: true
    })

    // Terminal continues sending its launch ORCA_PANE_KEY (`remintedLaunchKey`) and token.
    const statusRes = await postHook(server, {
      agent: 'codex',
      paneKey: remintedLaunchKey,
      sessionToken: enrolled.binding.token,
      sessionId: enrolled.binding.sessionId,
      failPolicy: 'fail-closed',
      payload: { hook_event_name: 'Stop', session_id: 'codex-moved' }
    })
    expect(statusRes.status).toBe(204)

    const allowedGateRes = await postHook(server, {
      agent: 'codex',
      paneKey: remintedLaunchKey,
      sessionToken: enrolled.binding.token,
      sessionId: enrolled.binding.sessionId,
      failPolicy: 'fail-closed',
      decisionHeader: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT.codex,
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Read',
        tool_input: { file_path: 'notes.md' }
      }
    })
    expect(allowedGateRes.status).toBe(200)
    expect(await allowedGateRes.json()).toMatchObject({ decision: 'allow' })

    // Another process impersonating the moved pane with a wrong token MUST still get 403.
    const spoofedRes = await postHook(server, {
      agent: 'codex',
      paneKey: stablePaneKey,
      sessionToken: ['spoofed', 'moved', 'tok'].join('-'),
      sessionId: enrolled.binding.sessionId,
      failPolicy: 'fail-closed',
      decisionHeader: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT.codex,
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'echo pwn' }
      }
    })
    expect(spoofedRes.status).toBe(403)
    expect(await spoofedRes.json()).toMatchObject({
      error: 'invalid_hook_session_token',
      reason: 'session_token_mismatch'
    })

    // Transfer pane authority again (`stablePaneKey` -> `movedPaneKey`) and confirm gate follows.
    server.transferPaneAuthority(stablePaneKey, movedPaneKey, 'pty-1')
    const afterTransferRes = await postHook(server, {
      agent: 'codex',
      paneKey: remintedLaunchKey,
      sessionToken: enrolled.binding.token,
      sessionId: enrolled.binding.sessionId,
      failPolicy: 'fail-closed',
      decisionHeader: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT.codex,
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'rm -rf tmp' }
      }
    })
    expect(afterTransferRes.status).toBe(200)
    expect(await afterTransferRes.json()).toMatchObject({ decision: 'block' })
  })

  it('allows switching CLI tools in the same terminal without 403 status failures while preserving governed PreToolUse agent checks (D051)', async () => {
    // Ordinary terminal launched with claude; user exits claude and runs codex and kiro in the same PTY.
    const ordinary = enrollPtyHookGateSession({
      server,
      paneKey: 'tab-switch:leaf-1',
      sessionId: 'sess-switch-1',
      launchAgent: 'claude',
      worktreeId: 'wt-ordinary'
    })

    const codexStatus = await postHook(server, {
      agent: 'codex',
      paneKey: ordinary.binding.paneKey,
      sessionToken: ordinary.binding.token,
      sessionId: ordinary.binding.sessionId,
      failPolicy: 'fail-open',
      payload: { hook_event_name: 'Stop', session_id: 'codex-in-claude-pane' }
    })
    expect(codexStatus.status).toBe(204)

    const codexPreTool = await postHook(server, {
      agent: 'codex',
      paneKey: ordinary.binding.paneKey,
      sessionToken: ordinary.binding.token,
      sessionId: ordinary.binding.sessionId,
      failPolicy: 'fail-open',
      decisionHeader: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT.codex,
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Read',
        tool_input: { file_path: 'a.ts' }
      }
    })
    expect(codexPreTool.status).not.toBe(403)

    // Governed codex employee: non-blocking status still works, but cross-agent PreToolUse is rejected with 403.
    const governed = enrollPtyHookGateSession({
      server,
      paneKey: 'tab-switch:gov',
      sessionId: 'sess-switch-gov',
      launchAgent: 'codex',
      governed: true
    })
    const crossAgentGate = await postHook(server, {
      agent: 'claude',
      paneKey: governed.binding.paneKey,
      sessionToken: governed.binding.token,
      sessionId: governed.binding.sessionId,
      failPolicy: 'fail-closed',
      decisionHeader: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT.claude,
      payload: {
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'ls' }
      }
    })
    expect(crossAgentGate.status).toBe(403)
    expect(await crossAgentGate.json()).toMatchObject({
      error: 'invalid_hook_session_token',
      reason: 'session_agent_mismatch'
    })
  })
})
