// 0-Token deterministic Quality Gates (grounding, json_path, shell, human_approval) for Pelago SOP Pipelines.
import { spawn } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, normalize, resolve, sep } from 'node:path'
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
  readSafeJsonPath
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

export { aggregateVerificationSummaries }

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
const SHELL_ENV_ALLOWLIST = new Set([
  'PATH', 'Path', 'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'SystemRoot', 'SYSTEMROOT',
  'WINDIR', 'COMSPEC', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM'
])
const CONTROL_CHAR_RE = /\p{Cc}/u
const MIXED_UNC_OR_DEVICE_RE = /^(?:[/\\]{2}|\\\?\?\\)/
const WIN_DRIVE_RELATIVE_RE = /^[A-Za-z]:(?![\\/])/

function tryRealpath(dir: string): string {
  try {
    return realpathSync(dir)
  } catch {
    return resolve(dir)
  }
}

function isPathWithinRoot(rootPath: string, targetPath: string): boolean {
  const r = normalize(tryRealpath(rootPath))
  const t = normalize(tryRealpath(targetPath))
  const normRoot = process.platform === 'win32' ? r.toLowerCase() : r
  const normTarget = process.platform === 'win32' ? t.toLowerCase() : t
  if (normTarget === normRoot) {
    return true
  }
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`
  return normTarget.startsWith(prefix)
}

/** Validates shell gate cwd against NUL/control chars, UNC/device paths, Windows ADS, and root escapes. */
export function resolveSafePipelineCwd(
  rawCwd?: string | null,
  fallbackDir?: string,
  allowedRoots?: readonly string[]
): string {
  const base = resolve(fallbackDir || homedir())
  const candidate = rawCwd?.trim()
  if (!candidate) {
    return base
  }
  if (
    candidate.includes('\0') ||
    CONTROL_CHAR_RE.test(candidate) ||
    MIXED_UNC_OR_DEVICE_RE.test(candidate)
  ) {
    throw new Error('Shell gate cwd cannot contain NUL/control chars or UNC/device paths.')
  }
  if (process.platform === 'win32' && WIN_DRIVE_RELATIVE_RE.test(candidate)) {
    throw new Error('Shell gate cwd cannot use Windows drive-relative paths.')
  }
  const segments = candidate.replace(/\\/g, '/').split('/').filter(Boolean)
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!
    const isDrive = i === 0 && /^[A-Za-z]:$/.test(seg)
    if (seg.includes(':') && !isDrive) {
      throw new Error('Shell gate cwd cannot contain alternate data stream syntax.')
    }
  }
  const resolved = isAbsolute(candidate) ? resolve(candidate) : resolve(base, candidate)
  const roots = [base, ...(allowedRoots ?? [])].filter((r) => r.trim().length > 0)
  const insideAny = roots.some((root) => isPathWithinRoot(root, resolved))
  if (!insideAny) {
    throw new Error('Shell gate cwd must remain within the active workspace or allowed bot roots.')
  }
  return resolved
}

function buildAllowlistedShellEnv(
  runId: string,
  boundVars: Record<string, string>
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string' && SHELL_ENV_ALLOWLIST.has(k)) {
      env[k] = v
    }
  }
  env.PELAGO_PIPELINE_RUN_ID = runId
  for (const [k, v] of Object.entries(boundVars)) {
    env[k] = v
  }
  return env
}

function runIsolatedShellCommand(args: {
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
      passed: true,
      reason: 'Dry-run eval mode: shell gate simulated pass without executing local command.',
      exitCode: 0,
      evaluatedAt: options.now
    }
  }
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const bound = bindSafeShellTemplateEnv(gate.command, evalRoot, process.platform, options.now)
  const cwd = resolveSafePipelineCwd(gate.cwd, options.fallbackCwd, options.allowedRoots)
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
  return {
    gateKind: 'shell',
    passed,
    reason: passed
      ? `Shell gate exited ${outcome.exitCode ?? 0}`
      : outcome.timedOut
        ? `Shell gate timed out after ${timeoutMs}ms`
        : `Shell gate exited ${outcome.exitCode ?? 'null'} (expected ${expectedExit}): ${cleanStderr.slice(0, 240) || cleanStdout.slice(0, 240)}`,
    exitCode: outcome.exitCode,
    stdoutPreview: cleanStdout.slice(0, 1_500),
    capturedJson,
    evaluatedAt: options.now
  }
}

const RESERVED_EVAL_ROOT_KEYS = new Set([
  'input',
  'state',
  'steps',
  'prev',
  'output',
  'verification',
  'loop'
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
    return {
      gateKind: 'json_path',
      passed,
      reason: passed
        ? 'JSON condition gate passed (0 tokens).'
        : missingKeys.length > 0
          ? `Missing required keys: ${missingKeys.join(', ')}`
          : 'JSON condition evaluated to false.',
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
    evaluatedAt: now
  }
}
