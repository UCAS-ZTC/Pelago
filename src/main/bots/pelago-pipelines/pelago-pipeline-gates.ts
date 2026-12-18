// 0-Token deterministic Quality Gates (grounding, json_path, shell, human_approval) for Pelago SOP Pipelines.
import { spawn } from 'node:child_process'
import { createOutputSink } from '@orca/process-host/bounded-output-sink'
import { childProcessHasExited } from '@orca/process-host/process-tree-termination'
import type {
  PelagoPipelineGateResult,
  PelagoPipelineGateSpec
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  bindSafeShellTemplateEnv,
  evaluateJsonCondition,
  hasForbiddenJsonKey,
  readSafeJsonPath,
  renderSafeJsonTemplate
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { killLocalPrecheckProcessTree } from '../../automations/dispatch/precheck-runner'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { decodeWindowsShellOutput } from '../../windows/windows-shell-output-decoding'
import {
  aggregateVerificationSummaries,
  evaluateGroundingGate,
  type GroundingGateDeps
} from './pelago-pipeline-grounding-gate'
import {
  resolveSafePipelineCwd,
  resolveSafePipelineCwdAsync
} from './pelago-pipeline-shell-cwd'

export { aggregateVerificationSummaries, resolveSafePipelineCwd }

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
  'WINDIR', 'COMSPEC', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM'
])

export function buildAllowlistedShellEnv(
  runId: string,
  boundVars: Record<string, string>
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string' && SHELL_ENV_ALLOWLIST.has(k)) {
      env[k] = v
    }
  }
  if (runId) {
    env.PELAGO_PIPELINE_RUN_ID = runId
  }
  for (const [k, v] of Object.entries(boundVars)) {
    env[k] = v
  }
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
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      if (forceKillTimer) {
        clearTimeout(forceKillTimer)
      }
      resolveDone({
        exitCode,
        stdout: decodeWindowsShellOutput(stdout.buffer()),
        stderr: decodeWindowsShellOutput(stderr.buffer()),
        timedOut
      })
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
  const bound = bindSafeShellTemplateEnv(gate.command, evalRoot, process.platform, options.now)
  const renderedCwd = gate.cwd ? renderSafeJsonTemplate(gate.cwd, evalRoot, options.now) : undefined
  const cwd = await resolveSafePipelineCwdAsync(
    renderedCwd,
    options.fallbackCwd,
    options.allowedRoots
  )
  const timeoutMs = Math.max(500, Math.min(120_000, gate.timeoutMs ?? 30_000))
  const env = buildAllowlistedShellEnv(options.runId, bound.envVars)
  const execFn = deps.runShell ?? runIsolatedShellCommand
  const outcome = await execFn({ command: bound.command, cwd, timeoutMs, env })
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
  const shellDetail = cleanStderr.slice(0, 240) || cleanStdout.slice(0, 240)
  return {
    gateKind: 'shell',
    passed,
    reason: passed
      ? `Shell gate exited ${outcome.exitCode ?? 0}`
      : outcome.timedOut
        ? `Shell gate timed out after ${timeoutMs}ms`
        : `Shell gate exited ${outcome.exitCode ?? 'null'} (expected ${expectedExit}): ${shellDetail}`,
    reasonCode: passed ? 'shell_passed' : outcome.timedOut ? 'shell_timed_out' : 'shell_failed',
    reasonParams: passed
      ? { code: outcome.exitCode ?? 0 }
      : outcome.timedOut
        ? { ms: timeoutMs }
        : { code: outcome.exitCode ?? 'null', expected: expectedExit, detail: shellDetail },
    exitCode: outcome.exitCode,
    stdoutPreview: cleanStdout.slice(0, 1_500),
    capturedJson,
    evaluatedAt: options.now
  }
}

const RESERVED_EVAL_ROOT_KEYS = new Set([
  'input', 'state', 'steps', 'prev', 'output', 'verification', 'loop'
])

function readRequiredGateKey(evalRoot: Record<string, unknown>, key: string): unknown {
  const direct = readSafeJsonPath(evalRoot, key)
  if (direct !== undefined && direct !== null) {
    return direct
  }
  if (!key.includes('.') && !RESERVED_EVAL_ROOT_KEYS.has(key)) {
    const fromPrev = readSafeJsonPath(evalRoot, `prev.${key}`)
    if (fromPrev !== undefined && fromPrev !== null) {
      return fromPrev
    }
    return readSafeJsonPath(evalRoot, `output.${key}`)
  }
  return direct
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
    dryRunSkipShell?: boolean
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
      const val = readRequiredGateKey(evalRoot, key)
      return val === undefined || val === null
    })
    const condOk = evaluateJsonCondition(gate.condition, evalRoot)
    const passed = missingKeys.length === 0 && condOk
    const keysJoined = missingKeys.join(', ')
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
      evaluatedAt: now
    }
  }
  if (gate.kind === 'shell') {
    return evaluateShellGate(deps, gate, evalRoot, {
      fallbackCwd: input.fallbackCwd,
      allowedRoots: input.allowedRoots,
      dryRunSkipShell: input.dryRunSkipShell,
      runId: input.runId,
      now
    })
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
