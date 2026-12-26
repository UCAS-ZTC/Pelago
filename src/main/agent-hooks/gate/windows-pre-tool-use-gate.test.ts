import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isScreenAskConflictError } from '../../../shared/approvals/screen-ask-id'
import type {
  ExternalCliAskLifecycleEvent,
  ExternalCliGateAgent
} from '../../../shared/approvals/unified-approval-ask'
import { getManagedScript as getClaudeManagedScript } from '../../claude/hooks/hook-script'
import { getManagedScript as getCodexManagedScript } from '../../codex/hooks/definitions/codex-hook-script'
import { getGrokManagedScript } from '../../grok/grok-hook-script'
import { AgentHookServer } from '../server/agent-hook-server'
import { buildBody } from '../server/testing/server.test-fixtures'
import {
  AGENT_TOOL_DECISION_HEADER,
  CLAUDE_PRE_TOOL_USE_DECISION
} from '../tool-events/agent-tool-plugin-hooks'
import {
  buildHookGatePtyEnv,
  HookGateSessionTokenStore,
  PELAGO_GATE_FAIL_POLICY_HEADER,
  PELAGO_GATE_SESSION_ID_HEADER,
  PELAGO_GATE_SESSION_TOKEN_HEADER,
  resolveEffectiveHookFailPolicy
} from './hook-gate-session-tokens'
import {
  buildWindowsGateCmdDelegationLines,
  buildWindowsPreToolUseGateCommand,
  resolveWindowsPowerShellRunner
} from './windows-pre-tool-use-gate-install'
import {
  buildWindowsPreToolUseGateScript,
  CODEX_PRE_TOOL_USE_DECISION,
  GROK_PRE_TOOL_USE_DECISION,
  isStrictAscii,
  PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT
} from './windows-pre-tool-use-gate-script'

vi.mock('../../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../../telemetry/cohort-classifier', () => ({ getCohortAtEmit: () => ({}) }))

describe('Windows PreToolUse blocking gate script and install helpers', () => {
  it('generates strictly 7-bit ASCII PowerShell 5.1 & pwsh 7 script with zero BOM', () => {
    const script = buildWindowsPreToolUseGateScript()
    expect(isStrictAscii(script)).toBe(true)
    expect(script.charCodeAt(0)).not.toBe(0xfeff)
    expect(script).toContain('New-Object System.Net.WebProxy')
    expect(script).toContain('X-Orca-Agent-Hook-Token')
    expect(script).toContain(PELAGO_GATE_SESSION_TOKEN_HEADER)
    expect(script).toContain(PELAGO_GATE_FAIL_POLICY_HEADER)
    expect(script).toContain(AGENT_TOOL_DECISION_HEADER)
    expect(script).toContain(CLAUDE_PRE_TOOL_USE_DECISION)
    expect(script).toContain(CODEX_PRE_TOOL_USE_DECISION)
    expect(script).toContain(GROK_PRE_TOOL_USE_DECISION)
    expect(script).toContain('exit 2')
    expect(isStrictAscii('ok-ascii')).toBe(true)
    expect(isStrictAscii('中文')).toBe(false)
  })

  it('resolves PowerShell 5.1 before PATH powershell.exe and pwsh.exe and quotes paths safely', () => {
    const sysPs = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    expect(
      resolveWindowsPowerShellRunner({
        env: { SystemRoot: 'C:\\Windows', PATH: 'C:\\tools' },
        exists: (p) => p === sysPs
      })
    ).toEqual({ exe: sysPs, kind: 'powershell', bare: false })

    expect(
      resolveWindowsPowerShellRunner({
        env: { SystemRoot: 'C:\\Windows', PATH: 'C:\\pwsh;C:\\other' },
        exists: (p) => p === 'C:\\pwsh\\pwsh.exe'
      })
    ).toEqual({ exe: 'pwsh.exe', kind: 'pwsh', bare: true })

    expect(
      resolveWindowsPowerShellRunner({
        env: { SystemRoot: 'C:\\Windows', PATH: '' },
        exists: () => false
      })
    ).toBeNull()

    const cmdWithSpaces = buildWindowsPreToolUseGateCommand(
      'C:\\Users\\Jane Doe\\.orca\\agent-hooks\\pelago-gate.ps1',
      'codex',
      { exe: sysPs, kind: 'powershell', bare: false }
    )
    expect(cmdWithSpaces).toBe(
      'C:/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:/Users/Jane Doe/.orca/agent-hooks/pelago-gate.ps1" -Agent codex'
    )

    const cmdWithDollar = buildWindowsPreToolUseGateCommand(
      "C:\\Users\\O'Brien $HOME\\.orca\\pelago-gate.ps1",
      'grok',
      { exe: 'pwsh.exe', kind: 'pwsh', bare: true }
    )
    expect(cmdWithDollar).toBe(
      `pwsh.exe -NoProfile -ExecutionPolicy Bypass -File "C:/Users/O'Brien $HOME/.orca/pelago-gate.ps1" -Agent grok`
    )

    const psQuoted = buildWindowsPreToolUseGateCommand(
      "C:\\Users\\O'Brien $HOME\\.orca\\pelago-gate.ps1",
      'grok',
      { exe: 'pwsh.exe', kind: 'pwsh', bare: true },
      { shell: 'powershell' }
    )
    expect(psQuoted).toContain("'C:/Users/O''Brien $HOME/.orca/pelago-gate.ps1'")
    expect(psQuoted).toContain('-Agent grok')
  })

  it('delegates Windows .cmd shims to pelago-gate.ps1 and fails closed if missing in governed mode', () => {
    const lines = buildWindowsGateCmdDelegationLines('claude').join('\n')
    expect(lines).toContain('pelago-gate.ps1')
    expect(lines).toContain('PELAGO_COMPANY_GOVERNED')
    expect(lines).toContain('PELAGO_EMPLOYEE_READONLY')
    expect(lines).toContain('exit /b 2')
  })

  it('wires POSIX PreToolUse decision return for Claude, Codex, and Grok without putting tokens on curl argv', () => {
    const claude = getClaudeManagedScript('posix', { source: 'claude', decidesPreToolUse: true })
    const codex = getCodexManagedScript('posix')
    const grok = getGrokManagedScript('posix')

    for (const [script, protocol] of [
      [claude, CLAUDE_PRE_TOOL_USE_DECISION],
      [codex, CODEX_PRE_TOOL_USE_DECISION],
      [grok, GROK_PRE_TOOL_USE_DECISION]
    ] as const) {
      expect(script).toContain(protocol)
      expect(script).toContain('pelago_fail_policy=fail-closed')
      expect(script).toContain('exit 2')
      // Session token must only flow through curl -K fd, never inline curl -H argv.
      expect(script).not.toMatch(/-H\s+["']?X-Orca-Hook-Session-Token/i)
      expect(script).not.toMatch(/-H\s+["']?X-Orca-Agent-Hook-Token/i)
    }
  })
})

describe('HookGateSessionTokenStore authentication and fail-policy enforcement', () => {
  it('issues CSPRNG per-session tokens, validates in constant time, and enforces TTL + fail-closed', () => {
    let now = 10_000
    const store = new HookGateSessionTokenStore({ now: () => now })
    const binding = store.issue({
      paneKey: 'tab-1:leaf-1',
      sessionId: 'sess-gov-1',
      agent: 'codex',
      governed: true,
      botId: 'bot-1',
      botName: 'Ops Employee',
      ttlMs: 30_000
    })

    expect(binding.failPolicy).toBe('fail-closed')
    expect(binding.token.length).toBeGreaterThanOrEqual(24)

    const ptyEnv = buildHookGatePtyEnv(binding)
    expect(ptyEnv).toEqual({
      PELAGO_HOOK_GATE_TOKEN: binding.token,
      ORCA_AGENT_GATE: binding.token,
      PELAGO_HOOK_FAIL_POLICY: 'fail-closed',
      PELAGO_HOOK_SESSION_ID: 'sess-gov-1',
      PELAGO_COMPANY_GOVERNED: '1'
    })

    // Governed sessions cannot downgrade to fail-open via request header.
    expect(
      resolveEffectiveHookFailPolicy(
        { [PELAGO_GATE_FAIL_POLICY_HEADER]: 'fail-open' },
        binding
      )
    ).toBe('fail-closed')

    expect(
      store.verify({
        paneKey: 'tab-1:leaf-1',
        headers: { [PELAGO_GATE_SESSION_TOKEN_HEADER]: binding.token }
      })
    ).toEqual({ ok: true, binding })

    expect(
      store.verify({ paneKey: 'tab-1:leaf-1', headers: {} })
    ).toMatchObject({ ok: false, reason: 'session_token_missing' })

    expect(
      store.verify({
        paneKey: 'tab-1:leaf-1',
        headers: { [PELAGO_GATE_SESSION_TOKEN_HEADER]: `${binding.token}x` }
      })
    ).toMatchObject({ ok: false, reason: 'session_token_mismatch' })

    expect(
      store.verify({
        paneKey: 'unregistered-pane',
        headers: { [PELAGO_GATE_SESSION_TOKEN_HEADER]: binding.token }
      })
    ).toMatchObject({ ok: false, reason: 'session_token_unknown' })

    now += 30_000
    expect(
      store.verify({
        paneKey: 'tab-1:leaf-1',
        headers: { [PELAGO_GATE_SESSION_TOKEN_HEADER]: binding.token }
      })
    ).toMatchObject({ ok: false, reason: 'session_token_expired' })
  })
})

describe('AgentHookServer live loopback blocking PreToolUse gate & 409 anti-race', () => {
  let root: string
  let server: AgentHookServer

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'pelago-win-hook-gate-'))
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
    sessionToken?: string
    sessionId?: string
    failPolicy?: 'fail-open' | 'fail-closed'
    extraHeaders?: Record<string, string>
  }): Promise<Response> {
    const env = server.buildPtyEnv()
    return fetch(`http://127.0.0.1:${env.ORCA_AGENT_HOOK_PORT}/hook/${input.agent}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        connection: 'close',
        'x-orca-agent-hook-token': env.ORCA_AGENT_HOOK_TOKEN,
        [AGENT_TOOL_DECISION_HEADER]: PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT[input.agent],
        ...(input.sessionToken ? { [PELAGO_GATE_SESSION_TOKEN_HEADER]: input.sessionToken } : {}),
        ...(input.sessionId ? { [PELAGO_GATE_SESSION_ID_HEADER]: input.sessionId } : {}),
        ...(input.failPolicy ? { [PELAGO_GATE_FAIL_POLICY_HEADER]: input.failPolicy } : {}),
        ...input.extraHeaders
      },
      body: JSON.stringify(
        buildBody(input.payload, {
          paneKey: input.paneKey,
          tabId: input.paneKey.split(':')[0]
        })
      )
    })
  }

  it('rejects cross-origin Origin headers and spoofed/missing per-session tokens with 403', async () => {
    const binding = server.hookGateSessionTokens.issue({
      paneKey: 'tab-sec:leaf-sec',
      sessionId: 'sess-sec',
      agent: 'claude',
      governed: true
    })

    // Cross-origin browser request rejected by local-http-origin-guard strict-loopback fence.
    const crossOrigin = await postGate({
      agent: 'claude',
      paneKey: binding.paneKey,
      sessionToken: binding.token,
      payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } },
      extraHeaders: { origin: 'https://evil.example' }
    })
    expect(crossOrigin.status).toBe(403)

    // Missing per-session token rejected with 403 before ingestion.
    const missingToken = await postGate({
      agent: 'claude',
      paneKey: binding.paneKey,
      payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }
    })
    expect(missingToken.status).toBe(403)
    expect(await missingToken.json()).toMatchObject({
      error: 'invalid_hook_session_token',
      reason: 'session_token_missing'
    })

    // Wrong per-session token rejected with 403.
    const spoofedToken = await postGate({
      agent: 'claude',
      paneKey: binding.paneKey,
      sessionToken: ['wrong', 'tok', 'spoof'].join('-'),
      payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }
    })
    expect(spoofedToken.status).toBe(403)
    expect(await spoofedToken.json()).toMatchObject({
      error: 'invalid_hook_session_token',
      reason: 'session_token_mismatch'
    })
    expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(0)

    // Raw JSON + base64 X-Orca-Agent-Hook-Meta (exact pelago-gate.ps1 wire format) also gates cleanly.
    const env = server.buildPtyEnv()
    const roBinding = server.hookGateSessionTokens.issue({
      paneKey: 'tab-raw:leaf-raw',
      sessionId: 'sess-raw',
      agent: 'codex',
      readOnly: true
    })
    const rawMetaRo = Buffer.from(`${roBinding.paneKey}\x1ftab-raw\x1f\x1fwt-1\x1fproduction\x1f1`, 'utf8').toString('base64')
    const rawDenied = await fetch(`http://127.0.0.1:${env.ORCA_AGENT_HOOK_PORT}/hook/codex`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        connection: 'close',
        'x-orca-agent-hook-token': env.ORCA_AGENT_HOOK_TOKEN,
        'x-orca-agent-hook-meta-encoding': 'base64',
        'x-orca-agent-hook-meta': rawMetaRo,
        [PELAGO_GATE_SESSION_TOKEN_HEADER]: roBinding.token,
        [PELAGO_GATE_SESSION_ID_HEADER]: roBinding.sessionId,
        [PELAGO_GATE_FAIL_POLICY_HEADER]: 'fail-closed',
        [AGENT_TOOL_DECISION_HEADER]: CODEX_PRE_TOOL_USE_DECISION
      },
      body: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf tmp' } })
    })
    expect(rawDenied.status).toBe(200)
    expect(await rawDenied.json()).toMatchObject({ decision: 'block' })
  })

  it('auto-denies mutating tools and explicitly allows read-only tools for read-only employees', async () => {
    for (const agent of ['claude', 'codex', 'grok'] as const) {
      const binding = server.hookGateSessionTokens.issue({
        paneKey: `tab-ro:${agent}`,
        sessionId: `sess-ro-${agent}`,
        agent,
        readOnly: true
      })

      const denied = await postGate({
        agent,
        paneKey: binding.paneKey,
        sessionToken: binding.token,
        failPolicy: 'fail-closed',
        payload: {
          hook_event_name: 'PreToolUse',
          tool_name: 'Bash',
          tool_input: { command: 'rm -rf dist' }
        }
      })
      expect(denied.status).toBe(200)
      const denyJson = (await denied.json()) as Record<string, unknown>
      if (agent === 'claude') {
        expect(denyJson).toMatchObject({
          hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' }
        })
      } else {
        expect(denyJson).toMatchObject({
          decision: 'block',
          hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny' }
        })
      }

      const allowed = await postGate({
        agent,
        paneKey: binding.paneKey,
        sessionToken: binding.token,
        failPolicy: 'fail-closed',
        payload: {
          hook_event_name: 'PreToolUse',
          tool_name: 'Read',
          tool_input: { file_path: 'README.md' }
        }
      })
      expect(allowed.status).toBe(200)
      const allowJson = (await allowed.json()) as Record<string, unknown>
      if (agent === 'claude') {
        expect(allowJson).toMatchObject({
          hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' }
        })
      } else {
        expect(allowJson).toMatchObject({
          decision: 'allow',
          hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' }
        })
      }
    }
  })

  it('holds governed PreToolUse requests across Claude/Codex/Grok, rejects stale screenAskId with 409, and unblocks on matching resolve', async () => {
    const events: ExternalCliAskLifecycleEvent[] = []
    const unsubscribe = server.externalPreToolUseGate.subscribe((ev) => events.push(ev))
    try {
      for (const [agent, decision] of [
        ['claude', 'allow'],
        ['codex', 'deny'],
        ['grok', 'allow']
      ] as const) {
        const binding = server.hookGateSessionTokens.issue({
          paneKey: `tab-gov:${agent}`,
          sessionId: `sess-gov-${agent}`,
          agent,
          governed: true,
          botId: `bot-${agent}`,
          botName: `${agent.toUpperCase()} Worker`
        })

        const pendingRes = postGate({
          agent,
          paneKey: binding.paneKey,
          sessionToken: binding.token,
          failPolicy: 'fail-closed',
          payload: {
            hook_event_name: 'PreToolUse',
            tool_name: 'Bash',
            tool_input: { command: `git push origin ${agent}` }
          }
        })

        await vi.waitFor(() => {
          expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(1)
        })
        const [ask] = server.externalPreToolUseGate.listPendingAsks()
        expect(ask.agent).toBe(agent)
        expect(ask.screenAskId).toMatch(/^ask-[0-9a-f]{16}$/)
        expect(ask.failPolicy).toBe('fail-closed')
        expect(ask.command).toBe(`git push origin ${agent}`)

        // Stale screenAskId MUST fail with 409 and leave the live ask untouched!
        let conflictErr: unknown
        try {
          server.externalPreToolUseGate.resolveAsk({
            askId: ask.askId,
            decision: 'allow',
            expectedScreenAskId: 'ask-0000000000000000'
          })
        } catch (error) {
          conflictErr = error
        }
        expect(isScreenAskConflictError(conflictErr)).toBe(true)
        expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(1)

        // Matching screenAskId resolves the hold and delivers the exact CLI decision JSON.
        server.externalPreToolUseGate.resolveAsk({
          askId: ask.askId,
          decision,
          expectedScreenAskId: ask.screenAskId,
          reason: decision === 'deny' ? 'Blocked by human owner' : undefined,
          resolvedBy: 'desktop'
        })

        const response = await pendingRes
        expect(response.status).toBe(200)
        const json = (await response.json()) as Record<string, unknown>
        if (decision === 'allow') {
          expect(json).toMatchObject({
            hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' }
          })
          if (agent !== 'claude') {
            expect(json.decision).toBe('allow')
          }
        } else {
          expect(json).toMatchObject({
            decision: 'block',
            reason: 'Blocked by human owner',
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'deny',
              permissionDecisionReason: 'Blocked by human owner'
            }
          })
        }
      }
      expect(events.filter((e) => e.kind === 'opened')).toHaveLength(3)
      expect(events.filter((e) => e.kind === 'resolved')).toHaveLength(3)
    } finally {
      unsubscribe()
    }
  })

  it('drains fail-closed holds with deny JSON and fail-open holds with 204 on shutdown', async () => {
    const expired: ExternalCliAskLifecycleEvent[] = []
    server.externalPreToolUseGate.subscribe((ev) => {
      if (ev.kind === 'expired') {
        expired.push(ev)
      }
    })
    const closedBinding = server.hookGateSessionTokens.issue({
      paneKey: 'tab-drain:closed',
      sessionId: 'sess-closed',
      agent: 'codex',
      governed: true
    })
    const openBinding = server.hookGateSessionTokens.issue({
      paneKey: 'tab-drain:open',
      sessionId: 'sess-open',
      agent: 'claude',
      failPolicy: 'fail-open'
    })
    server.externalPreToolUseGate.setPolicyEvaluator((req) => ({
      action: 'ask',
      detail: `Confirm ${req.toolName}`
    }))

    const closedReq = postGate({
      agent: 'codex',
      paneKey: closedBinding.paneKey,
      sessionToken: closedBinding.token,
      failPolicy: 'fail-closed',
      payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }
    })
    const openReq = postGate({
      agent: 'claude',
      paneKey: openBinding.paneKey,
      sessionToken: openBinding.token,
      failPolicy: 'fail-open',
      payload: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }
    })

    await vi.waitFor(() => {
      expect(server.externalPreToolUseGate.listPendingAsks()).toHaveLength(2)
    })

    server.externalPreToolUseGate.drain()

    const [closedRes, openRes] = await Promise.all([closedReq, openReq])
    expect(closedRes.status).toBe(200)
    expect(await closedRes.json()).toMatchObject({ decision: 'block' })
    expect(openRes.status).toBe(204)
    expect(expired).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'expired', outcome: 'denied_fail_closed', why: 'shutdown' }),
        expect.objectContaining({ kind: 'expired', outcome: 'allowed_fail_open', why: 'shutdown' })
      ])
    )
  })

  describe.skipIf(process.platform !== 'win32')('native Windows PowerShell 5.1 pelago-gate.ps1 execution', () => {
    it('executes pelago-gate.ps1 end-to-end against AgentHookServer for allow, deny, and fail-closed/fail-open outage', async () => {
      const gatePath = join(root, 'pelago-gate.ps1')
      writeFileSync(gatePath, buildWindowsPreToolUseGateScript(), 'ascii')
      const binding = server.hookGateSessionTokens.issue({
        paneKey: 'tab-ps:leaf-ps',
        sessionId: 'sess-ps',
        agent: 'codex',
        readOnly: true
      })
      const baseEnv = {
        ...process.env,
        ...server.buildPtyEnv(),
        ...buildHookGatePtyEnv(binding),
        ORCA_PANE_KEY: binding.paneKey
      }

      const runPs = (agent: ExternalCliGateAgent, stdin: string, extra: Record<string, string> = {}) =>
        new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
          const child = spawn(
            'powershell.exe',
            ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', gatePath, '-Agent', agent],
            { env: { ...baseEnv, ...extra } }
          )
          let stdout = ''
          let stderr = ''
          child.stdout.on('data', (d: Buffer) => {
            stdout += d.toString('utf8')
          })
          child.stderr.on('data', (d: Buffer) => {
            stderr += d.toString('utf8')
          })
          child.stdin.end(stdin)
          child.on('close', (code) => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }))
        })

      const denyRun = await runPs(
        'codex',
        JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'rm -rf tmp' } })
      )
      expect(denyRun.code).toBe(2)
      expect(JSON.parse(denyRun.stdout)).toMatchObject({ decision: 'block' })
      expect(denyRun.stderr.length).toBeGreaterThan(0)

      const allowRun = await runPs(
        'codex',
        JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'a.ts' } })
      )
      expect(allowRun.code).toBe(0)
      expect(JSON.parse(allowRun.stdout)).toMatchObject({ decision: 'allow' })

      server.stop()
      const closedDown = await runPs(
        'codex',
        JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo 1' } })
      )
      expect(closedDown.code).toBe(2)
      expect(JSON.parse(closedDown.stdout)).toMatchObject({ decision: 'block' })

      const openDown = await runPs(
        'claude',
        JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo 1' } }),
        { PELAGO_HOOK_FAIL_POLICY: 'fail-open', PELAGO_COMPANY_GOVERNED: '', PELAGO_EMPLOYEE_READONLY: '' }
      )
      expect(openDown.code).toBe(0)
      expect(openDown.stdout).toBe('{}')
    }, 30_000)
  })
})
