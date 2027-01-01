// 0-Token deterministic Quality Gates (grounding, json_path, shell, human_approval) for Pelago SOP Pipelines.
import { delimiter, join } from 'node:path'
import { spawn } from 'node:child_process'
import { createOutputSink } from '@orca/process-host/bounded-output-sink'
import { childProcessHasExited } from '@orca/process-host/process-tree-termination'
import type {
  PelagoPipelineGateResult,
  PelagoPipelineGateSpec
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  hasForbiddenJsonKey,
  renderSafeJsonTemplate
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { killLocalPrecheckProcessTree } from '../../automations/dispatch/precheck-runner'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { DIRECT_SHELL_DENIED_USER_DATA_PATH } from '../../pelago-direct/pelago-direct-shell-env'
import { decodeWindowsShellOutput } from '../../windows/windows-shell-output-decoding'
import {
  evaluatePipelineJsonCondition,
  readPipelineEvalPath,
  resolvePipelineConditionForEvalRoot
} from './pelago-pipeline-condition-eval'
import { failedPipelineConditions } from './pelago-pipeline-failed-conditions'
import {
  aggregateVerificationSummaries,
  evaluateGroundingGate,
  type GroundingGateDeps
} from './pelago-pipeline-grounding-gate'
import {
  resolveSafePipelineCwd,
  resolveSafePipelineCwdAsync
} from './pelago-pipeline-shell-cwd'
import { resolveShellGateCommand } from './pelago-pipeline-test-command'

export {
  aggregateVerificationSummaries,
  evaluatePipelineJsonCondition,
  resolvePipelineConditionForEvalRoot,
  resolveSafePipelineCwd
}

export type PipelineGateDeps = GroundingGateDeps & {
  runShell?: (input: {
    command: string
    cwd: string
    timeoutMs: number
    env: Record<string, string>
  }) => Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }>
  now?: () => number
}

const MAX_GATE_OUTPUT_BYTES = 16_384
export const SHELL_ENV_ALLOWLIST = new Set([
  'PATH', 'Path', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'SystemRoot', 'SYSTEMROOT',
  'WINDIR', 'COMSPEC', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM',
  'LOCALAPPDATA', 'APPDATA', 'GOPATH', 'GOCACHE', 'GOMODCACHE', 'JAVA_HOME', 'CARGO_HOME',
  'RUSTUP_HOME', 'XDG_CACHE_HOME', 'PROGRAMFILES', 'ProgramFiles', 'USER', 'USERNAME'
])

export function buildAllowlistedShellEnv(
  runId: string,
  boundVars: Record<string, string>
): Record<string, string> {
  // Pin ORCA_USER_DATA_PATH to the denied sentinel so shell gates never read owner runtime metadata.
  const env: Record<string, string> = { CI: 'true', ORCA_STRUCTURED_SESSION: '1', ORCA_USER_DATA_PATH: DIRECT_SHELL_DENIED_USER_DATA_PATH }
  for (const [k, v] of Object.entries(process.env)) { if (typeof v === 'string' && SHELL_ENV_ALLOWLIST.has(k)) { env[k] = v } }
  if (runId) { env.PELAGO_PIPELINE_RUN_ID = runId }
  for (const [k, v] of Object.entries(boundVars)) { env[k] = v }
  return env
}

export function runIsolatedShellCommand(args: {
  command: string
  cwd: string
  timeoutMs: number
  env: Record<string, string>
}): Promise<{ exitCode: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolveDone) => {
    const stdout = createOutputSink(MAX_GATE_OUTPUT_BYTES, 'tail')
    const stderr = createOutputSink(MAX_GATE_OUTPUT_BYTES, 'tail')
    let timedOut = false
    let settled = false
    let forceKillTimer: ReturnType<typeof setTimeout> | null = null
    const child = spawn(args.command, {
      cwd: args.cwd,
      env: args.env,
      detached: process.platform !== 'win32',
      shell: true,
      windowsHide: true
    })
    const finish = (exitCode: number | null) => {
      if (settled) { return }
      settled = true
      clearTimeout(timer)
      if (forceKillTimer) { clearTimeout(forceKillTimer) }
      resolveDone({ exitCode, stdout: decodeWindowsShellOutput(stdout.buffer()), stderr: decodeWindowsShellOutput(stderr.buffer()), timedOut })
    }
    const timer = setTimeout(() => {
      timedOut = true
      forceKillTimer = killLocalPrecheckProcessTree(child)
      if (process.platform === 'win32' && childProcessHasExited(child)) {
        finish(null)
      }
    }, args.timeoutMs)
    child.stdout?.on('data', (chunk: Buffer) => stdout.write(chunk))
    child.stderr?.on('data', (chunk: Buffer) => stderr.write(chunk))
    child.on('error', () => finish(null))
    child.on('close', (code) => finish(code))
  })
}

async function evaluateShellGate(
  deps: PipelineGateDeps,
  gate: Extract<PelagoPipelineGateSpec, { kind: 'shell' }>,
  evalRoot: Record<string, unknown>,
  options: {
    fallbackCwd?: string
    allowedRoots?: readonly string[]
    dryRunSkipShell?: boolean
    allowInputOverride?: boolean
    snapshotSourcePath?: string | null
    runId: string
    now: number
  }
): Promise<PelagoPipelineGateResult> {
  if (options.dryRunSkipShell) {
    return {
      gateKind: 'shell',
      passed: false,
      simulated: true,
      skipped: true,
      reason: 'Dry-run eval mode: shell gate skipped (not executed).',
      reasonCode: 'shell_skipped_dry_run',
      exitCode: null,
      evaluatedAt: options.now
    }
  }
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const renderedCwd = gate.cwd ? renderSafeJsonTemplate(gate.cwd, evalRoot, options.now) : undefined
  const cwd = await resolveSafePipelineCwdAsync(
    renderedCwd,
    options.fallbackCwd,
    options.allowedRoots
  )
  const resolvedCmd = await resolveShellGateCommand(gate, evalRoot, cwd, options.now, {
    allowInputOverride: options.allowInputOverride === true
  })
  if (!resolvedCmd.ok) {
    return {
      gateKind: 'shell',
      passed: false,
      reason: resolvedCmd.reason,
      reasonCode: resolvedCmd.reasonCode,
      exitCode: null,
      evaluatedAt: options.now
    }
  }
  const timeoutMs = Math.max(500, Math.min(120_000, gate.timeoutMs ?? 30_000))
  const env = buildAllowlistedShellEnv(options.runId, resolvedCmd.envVars)
  if (options.snapshotSourcePath) {
    const binDirs = [
      join(options.snapshotSourcePath, 'node_modules', '.bin'),
      join(options.snapshotSourcePath, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin'),
      join(options.snapshotSourcePath, 'venv', process.platform === 'win32' ? 'Scripts' : 'bin')
    ]
    const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
    env[pathKey] = [...binDirs, env[pathKey] ?? ''].filter(Boolean).join(delimiter)
    env.NODE_PATH = join(options.snapshotSourcePath, 'node_modules')
  }
  const execFn = deps.runShell ?? runIsolatedShellCommand
  const outcome = await execFn({ command: resolvedCmd.command, cwd, timeoutMs, env })
  const cleanStdout = scrubDirectToolText(outcome.stdout.trim(), vaultSecrets)
  const cleanStderr = scrubDirectToolText(outcome.stderr.trim(), vaultSecrets)
  const expectedExit = gate.expectedExitCode ?? 0
  const passed = !outcome.timedOut && outcome.exitCode === expectedExit
  let capturedJson: Record<string, unknown> | null = null
  if (gate.captureJsonStdout && cleanStdout) {
    try {
      const parsed: unknown = JSON.parse(cleanStdout)
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        !hasForbiddenJsonKey(parsed)
      ) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object.
        capturedJson = parsed as Record<string, unknown>
      }
    } catch {
      // Non-JSON stdout is allowed unless caller checks it in downstream json_path gate.
    }
  }
  const cleanExecCmd = scrubDirectToolText(resolvedCmd.command, vaultSecrets).slice(0, 300)
  const shellDetail = cleanStderr.slice(0, 240) || cleanStdout.slice(0, 240)
  return {
    gateKind: 'shell',
    passed,
    reason: passed
      ? `Shell gate "${cleanExecCmd}" exited ${outcome.exitCode ?? 0}`
      : outcome.timedOut
        ? `Shell gate "${cleanExecCmd}" timed out after ${timeoutMs}ms`
        : `Shell gate "${cleanExecCmd}" exited ${outcome.exitCode ?? 'null'} (expected ${expectedExit}): ${shellDetail}`,
    reasonCode: passed ? 'shell_passed' : outcome.timedOut ? 'shell_timed_out' : 'shell_failed',
    reasonParams: passed
      ? { code: outcome.exitCode ?? 0, command: cleanExecCmd }
      : outcome.timedOut
        ? { ms: timeoutMs, command: cleanExecCmd }
        : {
            code: outcome.exitCode ?? 'null',
            expected: expectedExit,
            detail: shellDetail,
            command: cleanExecCmd
          },
    exitCode: outcome.exitCode,
    stdoutPreview: cleanStdout.slice(0, 1_500),
    executedCommand: cleanExecCmd,
    ...(resolvedCmd.stack ? { detectedStack: resolvedCmd.stack } : {}),
    capturedJson,
    evaluatedAt: options.now
  }
}

export async function evaluatePipelineGate(
  deps: PipelineGateDeps,
  input: {
    gate: PelagoPipelineGateSpec
    evalRoot: Record<string, unknown>
    prevStepArtifactIds: readonly string[]
    runArtifactIds: readonly string[]
    runId: string
    fallbackCwd?: string
    allowedRoots?: readonly string[]
    dryRunSinks?: boolean
    dryRunSkipShell?: boolean
    simulateHumanApprovals?: boolean
    baselineApprovalDecision?: 'approved' | 'rejected' | null
    allowInputOverride?: boolean
    snapshotSourcePath?: string | null
  }
): Promise<PelagoPipelineGateResult> {
  const now = deps.now ? deps.now() : Date.now()
  const { gate, evalRoot } = input
  if (gate.kind === 'grounding') {
    const ids = gate.artifactSource === 'run_all' ? input.runArtifactIds : input.prevStepArtifactIds
    return evaluateGroundingGate(deps, gate, ids, now)
  }
  if (gate.kind === 'json_path') {
    const missingKeys = (gate.requiredKeys ?? []).filter((key) => {
      const val = readPipelineEvalPath(evalRoot, key)
      return val === undefined || val === null
    })
    const condOk = evaluatePipelineJsonCondition(gate.condition, evalRoot)
    const passed = missingKeys.length === 0 && condOk
    const keysJoined = missingKeys.join(', ')
    const secrets = condOk ? [] : await collectActiveModelFabricVaultSecrets().catch(() => [])
    const failedConditions = failedPipelineConditions(gate.condition, evalRoot, (raw) =>
      scrubDirectToolText(raw, secrets)
    )
    return {
      gateKind: 'json_path',
      passed,
      reason: passed
        ? 'JSON condition gate passed (0 tokens).'
        : missingKeys.length > 0
          ? `Missing required keys: ${keysJoined}`
          : 'JSON condition evaluated to false.',
      reasonCode: passed ? 'json_passed' : missingKeys.length > 0 ? 'json_missing_keys' : 'json_failed',
      ...(missingKeys.length > 0 ? { reasonParams: { keys: keysJoined } } : {}),
      ...(failedConditions.length > 0 ? { failedConditions } : {}),
      evaluatedAt: now
    }
  }
  if (gate.kind === 'shell') {
    return evaluateShellGate(deps, gate, evalRoot, {
      fallbackCwd: input.fallbackCwd,
      allowedRoots: input.allowedRoots,
      dryRunSkipShell: input.dryRunSkipShell,
      allowInputOverride: input.allowInputOverride,
      snapshotSourcePath: input.snapshotSourcePath,
      runId: input.runId,
      now
    })
  }
  // Fail-closed: human_approval may ONLY be simulated when dryRunSinks === true AND explicitly requested for eval replay.
  if (input.dryRunSinks === true && input.simulateHumanApprovals === true) {
    const rejected = input.baselineApprovalDecision === 'rejected'
    return {
      gateKind: 'human_approval',
      passed: !rejected,
      simulated: true,
      decision: rejected ? 'rejected' : 'approved',
      reason: rejected
        ? `Dry-run eval mode: simulated human rejection for "${gate.title}" matching baseline run.`
        : `Dry-run eval mode: simulated human approval for "${gate.title}" matching baseline run (zero real side effects).`,
      reasonCode: rejected ? 'dry_run_simulated_rejection' : 'dry_run_simulated_approval',
      reasonParams: { title: gate.title },
      evaluatedAt: now
    }
  }
  return {
    gateKind: 'human_approval',
    passed: false,
    reason: `Awaiting human approval: ${gate.title}`,
    reasonCode: 'awaiting_approval',
    reasonParams: { title: gate.title },
    evaluatedAt: now
  }
}
