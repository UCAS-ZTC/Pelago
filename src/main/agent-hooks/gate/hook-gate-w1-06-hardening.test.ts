import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey, worktreeWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { WorkspaceLineage } from '../../../shared/worktree/lineage-types'
import type { ExternalCliAskLifecycleEvent, ExternalCliGateAgent } from '../../../shared/approvals/unified-approval-ask'
import { getManagedScript as getClaudeManagedScript } from '../../claude/hooks/hook-script'
import { installWindowsClaudeHookFiles } from '../../claude/hooks/windows-hook-files'
import { getManagedScript as getCodexManagedScript } from '../../codex/hooks/definitions/codex-hook-script'
import { getGrokManagedScript } from '../../grok/grok-hook-script'
import { AgentHookServer } from '../server/agent-hook-server'
import { buildBody } from '../server/testing/server.test-fixtures'
import { AGENT_TOOL_DECISION_HEADER } from '../tool-events/agent-tool-plugin-hooks'
import {
  createPelagoExternalCliGatePolicyEvaluator,
  enrollPtyHookGateSession,
  wireExternalCliGateToRuntime
} from './hook-gate-runtime-wiring'
import {
  buildHookGatePtyEnv,
  HookGateSessionTokenStore,
  PELAGO_GATE_FAIL_POLICY_HEADER,
  PELAGO_GATE_SESSION_ID_HEADER,
  PELAGO_GATE_SESSION_TOKEN_HEADER
} from './hook-gate-session-tokens'
import { installWindowsPreToolUseGateScript } from './windows-pre-tool-use-gate-install'
import {
  buildWindowsPreToolUseGateScript,
  PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT
} from './windows-pre-tool-use-gate-script'

vi.mock('../../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../../telemetry/cohort-classifier', () => ({ getCohortAtEmit: () => ({}) }))

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-ops-1',
    name: 'Ops Employee',
    hostId: 'local' as Bot['hostId'],
    folder: 'ops',
    folderWorkspaceId: 'fw-ops-1',
    agent: 'codex',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-bot-ops',
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('W1-06 HookGate production enrollment, policy wiring & security hardening', () => {
  it('enforces agent & sessionId token binding, sliding refresh, and immediate revoke', () => {
    let now = 50_000
    const store = new HookGateSessionTokenStore({ now: () => now })
    const binding = store.issue({
      paneKey: 'tab-bind:leaf-1',
      sessionId: 'sess-bind-1',
      agent: 'codex',
      governed: true,
      ttlMs: 10_000
    })

    expect(
      store.verify({
        paneKey: binding.paneKey,
        agent: 'claude',
        headers: {
          [PELAGO_GATE_SESSION_TOKEN_HEADER]: binding.token,
          [PELAGO_GATE_SESSION_ID_HEADER]: binding.sessionId
        }
      })
    ).toMatchObject({ ok: false, reason: 'session_agent_mismatch' })

    expect(
      store.verify({
        paneKey: binding.paneKey,
        agent: 'codex',
        headers: {
          [PELAGO_GATE_SESSION_TOKEN_HEADER]: binding.token,
          [PELAGO_GATE_SESSION_ID_HEADER]: 'sess-hijacked'
        }
      })
    ).toMatchObject({ ok: false, reason: 'session_id_mismatch' })

    // Sliding refresh extends TTL past original 10s expiry.
    now += 8_000
    const refreshed = store.refresh(binding.paneKey, 10_000)
    expect(refreshed?.expiresAt).toBe(68_000)
    now += 8_000
    expect(
      store.verify({
        paneKey: binding.paneKey,
        agent: 'codex',
        headers: {
          [PELAGO_GATE_SESSION_TOKEN_HEADER]: binding.token,
          [PELAGO_GATE_SESSION_ID_HEADER]: binding.sessionId
        }
      })
    ).toMatchObject({ ok: true, binding: { ...binding, expiresAt: 68_000 } })

    // Revoke immediately invalidates the pane token.
    store.revoke(binding.paneKey)
    expect(
      store.verify({
        paneKey: binding.paneKey,
        agent: 'codex',
        headers: { [PELAGO_GATE_SESSION_TOKEN_HEADER]: binding.token }
      })
    ).toMatchObject({ ok: false, reason: 'session_token_unknown' })
  })

  it('enrolls Company Mode bot PTYs as governed fail-closed, wires Company policy evaluator, and notifies desktop org channel', async () => {
    const server = new AgentHookServer()
    const opsBot = makeBot({ id: 'bot-ops', name: 'Ops Bot', folderWorkspaceId: 'fw-ops' })
    const pausedBot = makeBot({ id: 'bot-paused', name: 'Paused Bot', folderWorkspaceId: 'fw-paused', paused: true })
    const notifyOrgChanged = vi.fn()
    let mode: 'balanced' | 'autonomous' | 'approval' = 'approval'

    const childKey = worktreeWorkspaceKey('wt-child-ops')
    const lineageMap: Record<string, WorkspaceLineage> = {
      [childKey]: {
        childWorkspaceKey: childKey,
        parentWorkspaceKey: folderWorkspaceKey('fw-ops'),
        origin: 'orchestration',
        capture: { source: 'bot-hand-over', confidence: 'explicit' },
        createdAt: 1
      }
    }
    const stopWiring = wireExternalCliGateToRuntime({
      server,
      listBots: () => [opsBot, pausedBot],
      getAllWorkspaceLineage: () => lineageMap,
      notifyOrgChanged,
      readGovernancePolicy: async () => mode
    })

    try {
      // Child worktree of a Company bot enrolls as governed fail-closed with ORCA_AGENT_GATE alias.
      const enrolled = enrollPtyHookGateSession({
        server,
        paneKey: 'tab-ops:leaf-1',
        sessionId: 'sess-ops-1',
        launchAgent: 'codex',
        worktreeId: 'wt-child-ops',
        store: { getAllWorkspaceLineage: () => lineageMap },
        runtime: { bots: { list: () => [opsBot, pausedBot] } }
      })
      expect(enrolled.binding.governed).toBe(true)
      expect(enrolled.binding.failPolicy).toBe('fail-closed')
      expect(enrolled.binding.botId).toBe('bot-ops')
      expect(enrolled.env.ORCA_AGENT_GATE).toBe(enrolled.binding.token)

      // Ordinary engineering workspace enrolls non-governed fail-open.
      const eng = enrollPtyHookGateSession({
        server,
        paneKey: 'tab-eng:leaf-1',
        sessionId: 'sess-eng-1',
        launchAgent: 'claude',
        worktreeId: 'wt-ordinary-repo',
        runtime: { bots: { list: () => [opsBot] } }
      })
      expect(eng.binding.governed).toBe(false)
      expect(eng.binding.failPolicy).toBe('fail-open')

      // Policy evaluator checks Mode C / Mode A / Mode B and paused bots.
      const evaluator = createPelagoExternalCliGatePolicyEvaluator({
        listBots: () => [opsBot, pausedBot],
        readGovernancePolicy: async () => mode
      })
      expect(
        await evaluator({
          source: 'codex',
          paneKey: 'tab-ops:leaf-1',
          sessionId: 'sess-ops-1',
          worktreeId: 'wt-child-ops',
          toolName: 'Read',
          command: 'README.md',
          input: { file_path: 'README.md' },
          binding: enrolled.binding,
          failPolicy: 'fail-closed'
        })
      ).toEqual({ action: 'allow' })
      expect(
        await evaluator({
          source: 'codex',
          paneKey: 'tab-ops:leaf-1',
          sessionId: 'sess-ops-1',
          worktreeId: 'wt-child-ops',
          toolName: 'Write',
          command: 'src/a.ts',
          input: { file_path: 'src/a.ts' },
          binding: enrolled.binding,
          failPolicy: 'fail-closed'
        })
      ).toMatchObject({ action: 'ask' })

      // Mode A (balanced): non-dangerous Write allowed, dangerous git push asks.
      mode = 'balanced'
      expect(
        await evaluator({
          source: 'codex',
          paneKey: 'tab-ops:leaf-1',
          sessionId: 'sess-ops-1',
          worktreeId: 'wt-child-ops',
          toolName: 'Write',
          command: 'src/a.ts',
          input: { file_path: 'src/a.ts' },
          binding: enrolled.binding,
          failPolicy: 'fail-closed'
        })
      ).toEqual({ action: 'allow' })
      expect(
        await evaluator({
          source: 'codex',
          paneKey: 'tab-ops:leaf-1',
          sessionId: 'sess-ops-1',
          worktreeId: 'wt-child-ops',
          toolName: 'Bash',
          command: 'git push origin main',
          input: { command: 'git push origin main' },
          binding: enrolled.binding,
          failPolicy: 'fail-closed'
        })
      ).toMatchObject({ action: 'ask', danger: true })

      // Mode B (autonomous): allows mutating tools for active bot, still denies paused bot.
      mode = 'autonomous'
      expect(
        await evaluator({
          source: 'codex',
          paneKey: 'tab-ops:leaf-1',
          sessionId: 'sess-ops-1',
          worktreeId: 'wt-child-ops',
          toolName: 'Bash',
          command: 'git push origin main',
          input: { command: 'git push origin main' },
          binding: enrolled.binding,
          failPolicy: 'fail-closed'
        })
      ).toEqual({ action: 'allow' })

      const pausedBinding = server.hookGateSessionTokens.issue({
        paneKey: 'tab-paused:leaf-1',
        sessionId: 'sess-paused',
        agent: 'codex',
        governed: true,
        botId: 'bot-paused',
        botName: 'Paused Bot'
      })
      expect(
        await evaluator({
          source: 'codex',
          paneKey: pausedBinding.paneKey,
          sessionId: pausedBinding.sessionId,
          worktreeId: 'fw-paused',
          toolName: 'Bash',
          command: 'ls',
          input: { command: 'ls' },
          binding: pausedBinding,
          failPolicy: 'fail-closed'
        })
      ).toMatchObject({ action: 'deny' })
    } finally {
      stopWiring()
    }
  })
})

describe('W1-06 live AgentHookServer queue bounds, disconnect cleanup & tmux 204 bypass', () => {
  let root: string
  let server: AgentHookServer

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'pelago-w1-06-gate-'))
    server = new AgentHookServer()
    await server.start({ env: 'production', userDataPath: join(root, 'orca') })
  })

  afterEach(() => {
    server.stop()
    rmSync(root, { recursive: true, force: true })
  })

  async function postGate(input: {
    agent: ExternalCliGateAgent
    paneKey: string
    payload: Record<string, unknown>
    sessionToken: string
    sessionId: string
    signal?: AbortSignal
  }): Promise<Response> {
    const env = server.buildPtyEnv()
    return fetch(`http://127.0.0.1:${env.ORCA_AGENT_HOOK_PORT}/hook/${input.agent}`, {
      method: 'POST',
      signal: input.signal,
      headers: {
        'content-type': 'application/json',
        connection: 'close',
        'x-orca-agent-hook-token': env.ORCA_AGENT_HOOK_TOKEN,
        [AGENT_TOOL_DECISION_HEADER]: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT[input.agent],
        [PELAGO_GATE_SESSION_TOKEN_HEADER]: input.sessionToken,
        [PELAGO_GATE_SESSION_ID_HEADER]: input.sessionId,
        [PELAGO_GATE_FAIL_POLICY_HEADER]: 'fail-closed'
      },
      body: JSON.stringify(buildBody(input.payload, { paneKey: input.paneKey, tabId: 'tab-1' }))
    })
  }

  it('auto-cancels held ask on client disconnect, bounds per-pane pending asks, and notifies org on lifecycle events', async () => {
    const events: ExternalCliAskLifecycleEvent[] = []
    const notifyOrg = vi.fn()
    const stopWiring = wireExternalCliGateToRuntime({
      server,
      listBots: () => [],
      notifyOrgChanged: notifyOrg,
      readGovernancePolicy: async () => 'approval'
    })
    const unsub = server.externalPreToolUseGate.subscribe((ev) => events.push(ev))
    try {
      const binding = server.hookGateSessionTokens.issue({
        paneKey: 'tab-cap:leaf-1',
        sessionId: 'sess-cap',
        agent: 'codex',
        governed: true
      })

      // Client abort releases the held ask cleanly with zero ghost entries.
      const abort = new AbortController()
      const abortedReq = postGate({
        agent: 'codex',
        paneKey: binding.paneKey,
        sessionToken: binding.token,
        sessionId: binding.sessionId,
        signal: abort.signal,
        payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo abort' } }
      }).catch(() => null)

      await vi.waitFor(() => {
        expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(1)
      })
      abort.abort()
      await abortedReq
      await vi.waitFor(() => {
        expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(0)
      })
      expect(events.some((ev) => ev.kind === 'expired' && ev.why === 'disconnect')).toBe(true)
      expect(notifyOrg).toHaveBeenCalled()

      // Per-pane queue cap (4) denies the 5th concurrent ask fail-closed instead of leaking sockets.
      const heldReqs = Array.from({ length: 4 }, (_, i) =>
        postGate({
          agent: 'codex',
          paneKey: binding.paneKey,
          sessionToken: binding.token,
          sessionId: binding.sessionId,
          payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `echo ${i}` } }
        })
      )
      await vi.waitFor(() => {
        expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(4)
      })
      const overflowRes = await postGate({
        agent: 'codex',
        paneKey: binding.paneKey,
        sessionToken: binding.token,
        sessionId: binding.sessionId,
        payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo 5' } }
      })
      expect(overflowRes.status).toBe(200)
      expect(await overflowRes.json()).toMatchObject({ decision: 'block' })

      server.externalPreToolUseGate.cancelAsksForPane(binding.paneKey, 'disconnect')
      const settled = await Promise.all(heldReqs)
      expect(settled.every((r) => r.status === 200)).toBe(true)
      expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(0)
    } finally {
      unsub()
      stopWiring()
    }
  })

  it('bypasses tmux 204 short-circuit for blocking PreToolUse gate requests', async () => {
    const binding = server.hookGateSessionTokens.issue({
      paneKey: 'tab-tmux:leaf-1',
      sessionId: 'sess-tmux',
      agent: 'codex',
      readOnly: true
    })
    // Simulate tmux ingestion claiming the hook as tmux-owned.
    vi.spyOn(
      server as unknown as { ingestTmuxHook: () => Promise<boolean> },
      'ingestTmuxHook'
    ).mockResolvedValue(true)

    const res = await postGate({
      agent: 'codex',
      paneKey: binding.paneKey,
      sessionToken: binding.token,
      sessionId: binding.sessionId,
      payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf tmp' } }
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ decision: 'block' })
  })

  describe.skipIf(process.platform !== 'win32')('native Windows cmd.exe shim & PowerShell 5.1/7 live verification (P0-08 & P2-9)', () => {
    function runChild(
      exe: string,
      args: string[],
      stdin: string | Buffer,
      env: Record<string, string | undefined>,
      windowsVerbatimArguments = false
    ): Promise<{ code: number | null; stdout: string; stderr: string }> {
      return new Promise((resolve) => {
        const child = spawn(exe, args, { env, windowsVerbatimArguments })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8') })
        child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8') })
        child.stdin.end(stdin)
        child.on('close', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
      })
    }

    it('propagates exit 2 cleanly through real cmd.exe /c for Claude, Codex, and Grok .cmd shims (P0-08)', async () => {
      // Include a space in the hook directory to prove quoting under cmd.exe /c works end-to-end.
      const hooksDir = join(root, 'User Profile With Spaces', '.orca', 'agent-hooks')
      const claudeEntry = join(hooksDir, 'claude-hook.cmd')
      const codexEntry = join(hooksDir, 'codex-hook.cmd')
      const grokEntry = join(hooksDir, 'grok-hook.cmd')
      installWindowsClaudeHookFiles(
        claudeEntry,
        getClaudeManagedScript('local', { source: 'claude', decidesPreToolUse: true })
      )
      installWindowsPreToolUseGateScript(codexEntry)
      writeFileSync(codexEntry, getCodexManagedScript('local'), 'utf8')
      writeFileSync(grokEntry, getGrokManagedScript('local'), 'utf8')

      const ptyEnv = server.buildPtyEnv()
      for (const [agent, cmdPath] of [
        ['claude', claudeEntry],
        ['codex', codexEntry],
        ['grok', grokEntry]
      ] as const) {
        const binding = server.hookGateSessionTokens.issue({
          paneKey: `tab-cmd:${agent}`,
          sessionId: `sess-cmd-${agent}`,
          agent,
          readOnly: true
        })
        const env = {
          ...process.env,
          ...ptyEnv,
          ...buildHookGatePtyEnv(binding),
          ORCA_PANE_KEY: binding.paneKey
        }
        const denyRes = await runChild(
          'cmd.exe',
          ['/d', '/c', `"${cmdPath}"`],
          JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'del /f secret' } }),
          env,
          true
        )
        expect(denyRes.code).toBe(2)
        const parsedDeny = JSON.parse(denyRes.stdout) as Record<string, unknown>
        expect(parsedDeny).toMatchObject({
          hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' }
        })

        // Also verify scrub-safe env restore (unset ORCA_PANE_KEY & PELAGO_HOOK_GATE_TOKEN, set ORCA_AGENT_PANE & ORCA_AGENT_GATE).
        const scrubbedEnv = {
          ...env,
          ORCA_PANE_KEY: '',
          PELAGO_HOOK_GATE_TOKEN: '',
          ORCA_AGENT_PANE: binding.paneKey,
          ORCA_AGENT_GATE: binding.token
        }
        const allowRes = await runChild(
          'cmd.exe',
          ['/d', '/c', `"${cmdPath}"`],
          JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'a.ts' } }),
          scrubbedEnv,
          true
        )
        expect(allowRes.code).toBe(0)
        expect(JSON.parse(allowRes.stdout)).toMatchObject({
          hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' }
        })
      }

      // Missing claude-hook-impl.cmd under fail-closed MUST fail closed with exit 2 and Claude deny JSON.
      rmSync(join(hooksDir, 'claude-hook-impl.cmd'), { force: true })
      const missingImplRes = await runChild(
        'cmd.exe',
        ['/d', '/c', `"${claudeEntry}"`],
        '{"hook_event_name":"PreToolUse","tool_name":"Bash"}',
        { ...process.env, PELAGO_HOOK_FAIL_POLICY: 'fail-closed' },
        true
      )
      expect(missingImplRes.code).toBe(2)
      expect(JSON.parse(missingImplRes.stdout)).toMatchObject({
        hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' }
      })
    }, 45_000)

    it('hardens pelago-gate.ps1 across PowerShell 5.1 (and pwsh 7 if installed) for BOM, empty stdin, SSRF port & ask verdict (P2-9)', async () => {
      const gatePath = join(root, 'pelago-gate.ps1')
      writeFileSync(gatePath, buildWindowsPreToolUseGateScript(), 'ascii')
      const binding = server.hookGateSessionTokens.issue({
        paneKey: 'tab-p29:leaf-1',
        sessionId: 'sess-p29',
        agent: 'claude',
        readOnly: true
      })
      const baseEnv = {
        ...process.env,
        ...server.buildPtyEnv(),
        ...buildHookGatePtyEnv(binding),
        ORCA_PANE_KEY: binding.paneKey
      }

      const runners = ['powershell.exe']
      if (spawnSync('pwsh.exe', ['-NoProfile', '-Command', 'exit 0']).status === 0) {
        runners.push('pwsh.exe')
      }

      for (const psExe of runners) {
        // UTF-8 BOM prefixed JSON must parse cleanly (not crash ConvertFrom-Json).
        const bomPayload = Buffer.concat([
          Buffer.from([0xef, 0xbb, 0xbf]),
          Buffer.from(
            JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'bom.ts' } }),
            'utf8'
          )
        ])
        const bomRun = await runChild(
          psExe,
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', gatePath, '-Agent', 'claude'],
          bomPayload,
          baseEnv
        )
        expect(bomRun.code).toBe(0)
        expect(JSON.parse(bomRun.stdout)).toMatchObject({
          hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' }
        })

        // Empty stdin under fail-closed MUST exit 2 with deny JSON.
        const emptyClosed = await runChild(
          psExe,
          ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', gatePath, '-Agent', 'claude'],
          '',
          baseEnv
        )
        expect(emptyClosed.code).toBe(2)
        expect(JSON.parse(emptyClosed.stdout)).toMatchObject({
          hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' }
        })

        // Invalid / SSRF port strings MUST be rejected fail-closed with exit 2 (never concatenate arbitrary host).
        for (const badPort of ['1234@evil.example', '0', '99999', '80/evil']) {
          const ssrfRun = await runChild(
            psExe,
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', gatePath, '-Agent', 'claude'],
            JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: {} }),
            { ...baseEnv, ORCA_AGENT_HOOK_ENDPOINT: '', ORCA_AGENT_HOOK_PORT: badPort }
          )
          expect(ssrfRun.code).toBe(2)
          expect(JSON.parse(ssrfRun.stdout)).toMatchObject({
            hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' }
          })
        }
      }
    }, 45_000)
  })
})
