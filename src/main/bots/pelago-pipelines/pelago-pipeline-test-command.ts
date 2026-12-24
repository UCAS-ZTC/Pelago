// Cross-language test command auto-detection & fail-closed shell-gate command resolution for SOP Pipelines.
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import type { PelagoPipelineGateSpec } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { bindSafeShellTemplateEnv } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { tokenizeStrictSingleCommand } from '../../pelago-direct/pelago-direct-command-tokenizer'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  detectNodeTestCommand,
  detectPythonTestCommand,
  fileExists,
  readTextSafe,
  type DetectedWorkspaceTestCommand,
  type PelagoDetectedTestStack
} from './pelago-pipeline-test-detectors'

export type { DetectedWorkspaceTestCommand, PelagoDetectedTestStack } from './pelago-pipeline-test-detectors'

const CONTROL_CHAR_RE = /\p{Cc}/u
const MAX_OVERRIDE_COMMAND_CHARS = 1_000

/** Auto-detects a safe, zero-config verification test command across Node, Python, Go, Rust, JVM, and Make. */
export async function detectWorkspaceTestCommand(
  cwd: string
): Promise<DetectedWorkspaceTestCommand> {
  const nodeHit = await detectNodeTestCommand(cwd)
  if (nodeHit) {
    return nodeHit
  }
  const pyHit = await detectPythonTestCommand(cwd)
  if (pyHit) {
    return pyHit
  }
  if (await fileExists(join(cwd, 'go.mod'))) {
    return { command: 'go test ./...', stack: 'go', packageManager: 'go', reason: 'Detected Go module (go.mod).' }
  }
  if (await fileExists(join(cwd, 'Cargo.toml'))) {
    return { command: 'cargo test', stack: 'rust', packageManager: 'cargo', reason: 'Detected Rust crate (Cargo.toml).' }
  }
  if (await fileExists(join(cwd, 'pom.xml'))) {
    return { command: 'mvn test', stack: 'java-maven', packageManager: 'maven', reason: 'Detected Maven project (pom.xml).' }
  }
  if ((await fileExists(join(cwd, 'build.gradle'))) || (await fileExists(join(cwd, 'build.gradle.kts')))) {
    const hasWin = process.platform === 'win32' && (await fileExists(join(cwd, 'gradlew.bat')))
    const hasPosix = process.platform !== 'win32' && (await fileExists(join(cwd, 'gradlew')))
    return {
      command: hasWin ? 'gradlew.bat test' : hasPosix ? './gradlew test' : 'gradle test',
      stack: 'java-gradle',
      packageManager: 'gradle',
      reason: 'Detected Gradle project.'
    }
  }
  const makefile = await readTextSafe(join(cwd, 'Makefile'))
  if (makefile && /^test\s*:/m.test(makefile)) {
    return { command: 'make test', stack: 'make', packageManager: 'make', reason: 'Detected Makefile test target.' }
  }
  // 1-level monorepo fallback (e.g. backend/pytest, frontend/npm, api/go) — strictly non-symlink subdirs
  for (const sub of ['backend', 'frontend', 'server', 'client', 'api', 'web']) {
    const subDir = join(cwd, sub)
    const subStat = await lstat(windowsFsPath(subDir)).catch(() => null)
    if (!subStat || subStat.isSymbolicLink() || !subStat.isDirectory()) {
      continue
    }
    const subPy = await detectPythonTestCommand(subDir)
    if (subPy?.command) {
      let cmd: string
      if (subPy.packageManager === 'pytest') {
        const subVenvPytest =
          process.platform === 'win32'
            ? `${sub}\\.venv\\Scripts\\pytest.exe`
            : `./${sub}/.venv/bin/pytest`
        const hasSubVenv = await fileExists(join(cwd, sub, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'pytest.exe' : 'pytest'))
        cmd = hasSubVenv ? `${subVenvPytest} -q ${sub}` : `pytest -q ${sub}`
      } else {
        const hasSubVenvPy = await fileExists(join(cwd, sub, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python'))
        const pyBin = hasSubVenvPy
          ? process.platform === 'win32'
            ? `${sub}\\.venv\\Scripts\\python.exe`
            : `./${sub}/.venv/bin/python`
          : process.platform === 'win32'
            ? 'python'
            : 'python3'
        const subdirTargetMatch = /-s\s+(\S+)/.exec(subPy.command)
        const targetDir = subdirTargetMatch?.[1] ? `${sub}/${subdirTargetMatch[1]}` : sub
        cmd = `${pyBin} -m unittest discover -s ${targetDir}`
      }
      return { command: cmd, stack: 'python', packageManager: subPy.packageManager, reason: `Detected Python suite in ${sub}/.` }
    }
    const subNode = await detectNodeTestCommand(subDir)
    if (subNode?.command) {
      const scriptArg = subNode.command.includes('test:unit') ? 'run test:unit' : 'test'
      const cmd =
        subNode.packageManager === 'pnpm'
          ? `pnpm --dir ${sub} ${scriptArg}`
          : subNode.packageManager === 'yarn'
            ? `yarn --cwd ${sub} ${scriptArg}`
            : subNode.packageManager === 'bun'
              ? `bun --cwd ${sub} ${scriptArg}`
              : `npm --prefix ${sub} ${scriptArg}`
      return { command: cmd, stack: 'node', packageManager: subNode.packageManager, reason: `Detected Node test script in ${sub}/.` }
    }
    if (await fileExists(join(subDir, 'go.mod'))) {
      return { command: `go test -C ${sub} ./...`, stack: 'go', packageManager: 'go', reason: `Detected Go module in ${sub}/.` }
    }
    if (await fileExists(join(subDir, 'Cargo.toml'))) {
      return { command: `cargo test --manifest-path ${sub}/Cargo.toml`, stack: 'rust', packageManager: 'cargo', reason: `Detected Rust crate in ${sub}/.` }
    }
  }
  return {
    command: null,
    stack: 'unknown',
    reason: 'No standard test runner detected in this workspace. Provide a custom testCommand input to run verification.'
  }
}

export type ResolvedShellGateCommand =
  | {
      ok: true
      command: string
      envVars: Record<string, string>
      source: 'literal' | 'input_override' | 'auto_detected'
      stack?: PelagoDetectedTestStack
    }
  | {
      ok: false
      reason: string
      reasonCode: 'shell_no_test_command' | 'shell_override_forbidden' | 'shell_invalid_override'
    }

function readInputOverrideCommand(evalRoot: Record<string, unknown>, key: string): string | null {
  const inputObj =
    evalRoot.input && typeof evalRoot.input === 'object' && !Array.isArray(evalRoot.input)
      ? (evalRoot.input as Record<string, unknown>)
      : null
  const raw = typeof inputObj?.[key] === 'string' ? inputObj[key] : ''
  const trimmed = raw.trim()
  return !trimmed || trimmed.toLowerCase() === 'auto' ? null : trimmed
}

/** Resolves a shell gate's executable command with fail-closed single-command override validation. */
export async function resolveShellGateCommand(
  gate: Extract<PelagoPipelineGateSpec, { kind: 'shell' }>,
  evalRoot: Record<string, unknown>,
  cwd: string,
  now: number,
  options?: { allowInputOverride?: boolean }
): Promise<ResolvedShellGateCommand> {
  if (gate.commandMode !== 'auto_test') {
    const bound = bindSafeShellTemplateEnv(gate.command, evalRoot, process.platform, now)
    return { ok: true, command: bound.command, envVars: bound.envVars, source: 'literal' }
  }
  const overrideKey = gate.commandOverrideInputKey?.trim() || 'testCommand'
  const overrideCmd = readInputOverrideCommand(evalRoot, overrideKey)
  if (overrideCmd) {
    if (options?.allowInputOverride !== true) {
      return {
        ok: false,
        reasonCode: 'shell_override_forbidden',
        reason: `Custom test command override (input.${overrideKey}) is only allowed on direct desktop owner runs.`
      }
    }
    if (overrideCmd.length > MAX_OVERRIDE_COMMAND_CHARS || CONTROL_CHAR_RE.test(overrideCmd)) {
      return {
        ok: false,
        reasonCode: 'shell_invalid_override',
        reason: `Invalid custom test command in input.${overrideKey}: must be a single line under ${MAX_OVERRIDE_COMMAND_CHARS} chars.`
      }
    }
    // Reject shell chaining, pipes, redirects, and command/variable expansion in override commands.
    const tokens = tokenizeStrictSingleCommand(overrideCmd)
    if (!tokens || tokens.length === 0 || /[$`%<>|&;]/.test(overrideCmd)) {
      return {
        ok: false,
        reasonCode: 'shell_invalid_override',
        reason: `Refusing custom test command in input.${overrideKey}: shell chaining, redirects, or variable expansions are not permitted.`
      }
    }
    return { ok: true, command: overrideCmd, envVars: {}, source: 'input_override', stack: 'custom' }
  }
  const detected = await detectWorkspaceTestCommand(cwd)
  if (!detected.command) {
    return { ok: false, reasonCode: 'shell_no_test_command', reason: detected.reason }
  }
  return { ok: true, command: detected.command, envVars: {}, source: 'auto_detected', stack: detected.stack }
}
