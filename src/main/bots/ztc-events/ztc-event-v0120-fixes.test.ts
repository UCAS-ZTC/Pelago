// Regression tests for Pelago v0.1.20 Event Rules & Local Webhook fixes: P0-11 & P1-32.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindZtcShellTemplateEnv } from '../../../shared/ztc-events/ztc-event-matcher'
import type {
  ZtcEventEnvelope,
  ZtcEventRoute,
  ZtcEventRule
} from '../../../shared/ztc-events/ztc-event-types'
import {
  resolveEventCommandCwd,
  runEventPipelineRoute,
  runSandboxedEventCommand
} from './ztc-event-command-runner'
import { renderRunPipelineInput } from './ztc-event-route-helpers'
import { executeZtcEventRoute } from './ztc-event-route-runner'
import { ZtcEventsStore } from './ztc-events-store'

const tempDirs: string[] = []
const stores: ZtcEventsStore[] = []

afterEach(() => {
  while (stores.length > 0) {
    stores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeTempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-event-ws-'))
  tempDirs.push(dir)
  return dir
}

const sampleEvent: ZtcEventEnvelope = {
  eventId: 'evt-1',
  type: 'webhook.received',
  source: 'webhook.local',
  occurredAt: Date.now(),
  correlationId: 'corr-1',
  rootKey: 'webhook:evt-1',
  depth: 0,
  payload: { repo: 'pelago', branch: 'main"; candidate #' },
  result: { status: 'ok', summary: 'Build finished' }
}

describe('Pelago v0.1.20 Event Rules & Local Webhook Fixes', () => {
  it('[P0-11] binds shell template variables via env vars instead of raw string interpolation and sandboxes CWD & env', async () => {
    const template = 'echo {{payload.branch}}'
    // cmd.exe expands before parsing, whereas a quoted POSIX expansion keeps literal quotes.
    const windows = bindZtcShellTemplateEnv(template, sampleEvent, 'win32')
    const posix = bindZtcShellTemplateEnv(template, sampleEvent, 'linux')
    expect(windows.command).toBe('echo "%PELAGO_ARG_0%"')
    expect(windows.envVars.PELAGO_ARG_0).toBe('main; candidate #')
    expect(posix.command).toBe('echo "$PELAGO_ARG_0"')
    expect(posix.envVars.PELAGO_ARG_0).toBe(sampleEvent.payload.branch)
    const bound = process.platform === 'win32' ? windows : posix

    const ws = makeTempWorkspace()
    const sub = join(ws, 'packages')
    mkdirSync(sub)

    const emptyRuntime = {
      listFolderWorkspaces: () => [],
      listManagedWorktrees: async () => ({ worktrees: [] })
    } as never
    const fakeRuntime = {
      listFolderWorkspaces: () => [],
      listManagedWorktrees: async () => ({ worktrees: [{ id: 'wt-1', path: ws }] })
    } as never

    // Missing workspace is rejected (no homedir() fallback!).
    await expect(resolveEventCommandCwd(emptyRuntime, undefined, undefined)).rejects.toThrow(
      /registered workspace/i
    )
    await expect(resolveEventCommandCwd(fakeRuntime, 'wt-1', homedir())).rejects.toThrow(
      /workspace|absolute|outside/i
    )
    await expect(resolveEventCommandCwd(fakeRuntime, 'wt-1', join('..', 'outside'))).rejects.toThrow(
      /within the active workspace|outside|escape/i
    )

    const validCwd = await resolveEventCommandCwd(fakeRuntime, 'wt-1', 'packages')
    expect(validCwd.toLowerCase()).toBe(sub.toLowerCase())

    // Allowlisted env strips arbitrary host secrets while preserving bound event vars.
    const origSecret = process.env.PELAGO_TEST_UNRELATED_SECRET
    process.env.PELAGO_TEST_UNRELATED_SECRET = 'must-not-leak-value'
    try {
      const cmd =
        process.platform === 'win32'
          ? 'echo %ZTC_EVT_VAR_0%-%PELAGO_TEST_UNRELATED_SECRET%'
          : 'printf "%s-%s" "$ZTC_EVT_VAR_0" "$PELAGO_TEST_UNRELATED_SECRET"'
      const outcome = await runSandboxedEventCommand(fakeRuntime, {
        command: cmd,
        cwd: 'packages',
        worktreeId: 'wt-1',
        env: { ZTC_EVT_VAR_0: 'safe_val' }
      })
      expect(outcome.exitCode).toBe(0)
      expect(outcome.stdout).toContain('safe_val')
      expect(outcome.stdout).not.toContain('must-not-leak-value')
    } finally {
      if (origSecret === undefined) {
        delete process.env.PELAGO_TEST_UNRELATED_SECRET
      } else {
        process.env.PELAGO_TEST_UNRELATED_SECRET = origSecret
      }
    }

    // Route runner passes env-bound command & env to runCommand callback.
    const spy = vi.fn(
      async (_input: {
        command: string
        cwd?: string
        worktreeId?: string
        timeoutMs?: number
        env?: Record<string, string>
      }) => ({ exitCode: 0, stdout: 'ok', stderr: '', timedOut: false })
    )
    const route: ZtcEventRoute = {
      id: 'r-cmd',
      name: 'Safe Shell',
      action: {
        kind: 'run_command',
        command: template,
        worktreeId: 'wt-1',
        timeoutMs: 5000
      }
    }
    const rule: ZtcEventRule = {
      id: 'rule-cmd',
      name: 'Safe Shell Rule',
      enabled: true,
      eventTypes: ['webhook.received'],
      matchMode: 'all',
      maxDepth: 4,
      cooldownMs: 0,
      failureCount: 0,
      circuitBroken: false,
      routes: [route],
      createdAt: 1,
      updatedAt: 1
    }
    const res = await executeZtcEventRoute(
      {
        botCards: { upsert: vi.fn(), patchPoint: vi.fn() } as never,
        wakeBot: async () => '',
        runAutomation: async () => '',
        runCommand: spy,
        emitChained: async () => undefined
      },
      rule,
      route,
      sampleEvent
    )
    expect(res.status).toBe('ok')
    expect(spy).toHaveBeenCalledTimes(1)
    const callInput = spy.mock.calls[0]![0]!
    expect(callInput.command).toBe(bound.command)
    expect(callInput.worktreeId).toBe('wt-1')
    expect(callInput.timeoutMs).toBe(5000)
    expect(callInput.env?.PELAGO_ARG_0).toBe(bound.envVars.PELAGO_ARG_0)
    const echoed = await runSandboxedEventCommand(fakeRuntime, callInput)
    expect(echoed.exitCode).toBe(0)
    expect(echoed.stdout.trim()).toBe(
      process.platform === 'win32' ? '"main; candidate #"' : sampleEvent.payload.branch
    )
  })

  it('[P1-32] merges payload + result when inputTemplate is omitted, returns runId + untrusted warning, and persists metadata in SQLite', async () => {
    const merged = renderRunPipelineInput(undefined, sampleEvent)
    expect(merged.repo).toBe('pelago')
    expect(merged.status).toBe('ok')
    expect(merged.summary).toBe('Build finished')

    const fakeRuntime = {
      pelagoPipelines: {
        listDefinitions: async () => [
          {
            pipelineId: 'pipe-shell-test',
            name: 'Shell Pipe',
            rootNode: {
              id: 'root',
              kind: 'sequence',
              steps: [
                {
                  id: 'g1',
                  kind: 'gate_step',
                  title: 'Lint',
                  gate: { kind: 'shell', command: 'echo ok' },
                  onFail: 'fail'
                }
              ]
            }
          }
        ],
        engine: {
          startRun: async () => ({ runId: 'run-webhook-99' })
        }
      }
    } as never

    const result = await runEventPipelineRoute(fakeRuntime, {
      pipelineId: 'pipe-shell-test',
      input: merged,
      event: sampleEvent
    })
    expect(result.runId).toBe('run-webhook-99')
    expect(result.warning).toMatch(/shell gate/i)
    const dispatchMeta = {
      runId: result.runId,
      pipelineId: result.pipelineId,
      ...(result.warning ? { warning: result.warning } : {})
    }

    // SQLite store persists and decodes structured dispatch metadata cleanly.
    const store = ZtcEventsStore.open(':memory:')
    stores.push(store)
    const now = Date.now()
    store.appendEvent(sampleEvent)
    store.appendDispatch({
      dispatchId: 'disp-1',
      eventId: sampleEvent.eventId,
      correlationId: sampleEvent.correlationId,
      ruleId: 'rule-1',
      ruleName: 'Webhook -> SOP',
      routeId: 'r-pipe',
      routeName: 'Webhook -> SOP',
      actionKind: 'run_pipeline',
      status: 'ok',
      summary: result.summary,
      metadata: dispatchMeta,
      startedAt: now,
      finishedAt: now + 5
    })
    const trace = store.getTrace(sampleEvent.correlationId)
    expect(trace.dispatches[0]?.metadata).toMatchObject({
      runId: 'run-webhook-99',
      pipelineId: 'pipe-shell-test'
    })
  })
})
