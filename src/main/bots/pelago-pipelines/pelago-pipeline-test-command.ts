// Cross-language test command auto-detection & fail-closed shell-gate command resolution for SOP Pipelines.
import { access, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { PelagoPipelineGateSpec } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { bindSafeShellTemplateEnv } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { tokenizeStrictSingleCommand } from '../../pelago-direct/pelago-direct-command-tokenizer'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

export type PelagoDetectedTestStack =
  | 'node'
  | 'python'
  | 'go'
  | 'rust'
  | 'java-maven'
  | 'java-gradle'
  | 'make'
  | 'custom'
  | 'unknown'

export type DetectedWorkspaceTestCommand = {
  command: string | null
  stack: PelagoDetectedTestStack
  packageManager?: string
  reason: string
}

const NPM_INIT_PLACEHOLDER_RE = /echo\s+["']?Error:\s*no\s+test\s+specified/i
const CONTROL_CHAR_RE = /\p{Cc}/u
const MAX_OVERRIDE_COMMAND_CHARS = 1_000

async function fileExists(absPath: string): Promise<boolean> {
  try {
    await access(windowsFsPath(absPath))
    return true
  } catch {
    return false
  }
}

async function readTextSafe(absPath: string, maxBytes = 64 * 1024): Promise<string | null> {
  try {
    const raw = await readFile(windowsFsPath(absPath), 'utf8')
    return raw.length > maxBytes ? raw.slice(0, maxBytes) : raw
  } catch {
    return null
  }
}

async function detectNodeTestCommand(cwd: string): Promise<DetectedWorkspaceTestCommand | null> {
  const pkgRaw = await readTextSafe(join(cwd, 'package.json'))
  if (!pkgRaw) {
    return null
  }
  let pkg: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(pkgRaw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    pkg = parsed as Record<string, unknown>
  } catch {
    return null
  }
  const scripts =
    pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts)
      ? (pkg.scripts as Record<string, unknown>)
      : {}
  const testScript = typeof scripts.test === 'string' ? scripts.test.trim() : ''
  const unitScript = typeof scripts['test:unit'] === 'string' ? scripts['test:unit'].trim() : ''
  const hasRealTest = Boolean(testScript) && !NPM_INIT_PLACEHOLDER_RE.test(testScript)
  const hasRealUnit = Boolean(unitScript) && !NPM_INIT_PLACEHOLDER_RE.test(unitScript)
  if (!hasRealTest && !hasRealUnit) {
    return null
  }
  const pm = (await fileExists(join(cwd, 'pnpm-lock.yaml')))
    ? 'pnpm'
    : (await fileExists(join(cwd, 'yarn.lock')))
      ? 'yarn'
      : (await fileExists(join(cwd, 'bun.lockb'))) || (await fileExists(join(cwd, 'bun.lock')))
        ? 'bun'
        : 'npm'
  const command = hasRealTest
    ? pm === 'npm'
      ? 'npm test'
      : `${pm} test`
    : pm === 'npm'
      ? 'npm run test:unit'
      : `${pm} run test:unit`
  return {
    command,
    stack: 'node',
    packageManager: pm,
    reason: `Detected package.json ${hasRealTest ? 'test' : 'test:unit'} script (${pm}).`
  }
}

async function detectPythonTestCommand(cwd: string): Promise<DetectedWorkspaceTestCommand | null> {
  const [hasPytestIni, hasConftest, pyproject, setupCfg, hasReq, entries] = await Promise.all([
    fileExists(join(cwd, 'pytest.ini')),
    fileExists(join(cwd, 'conftest.py')),
    readTextSafe(join(cwd, 'pyproject.toml')),
    readTextSafe(join(cwd, 'setup.cfg')),
    fileExists(join(cwd, 'requirements.txt')),
    readdir(windowsFsPath(cwd), { withFileTypes: true }).catch(() => [])
  ])
  const hasPyFiles = entries.some((e) => e.isFile() && e.name.endsWith('.py'))
  const hasTestPyFile = entries.some(
    (e) => e.isFile() && (/^test_.*\.py$/i.test(e.name) || /_test\.py$/i.test(e.name))
  )
  const hasTestsDir = entries.some((e) => e.isDirectory() && e.name === 'tests')
  let testsDirHasPy = false
  let testsDirHasInitPy = false
  if (hasTestsDir) {
    const testEntries = await readdir(windowsFsPath(join(cwd, 'tests')), { withFileTypes: true }).catch(
      () => []
    )
    testsDirHasPy = testEntries.some((e) => e.isFile() && e.name.endsWith('.py'))
    testsDirHasInitPy = testEntries.some((e) => e.isFile() && e.name === '__init__.py')
  }
  if (!hasPytestIni && !hasConftest && !pyproject && !setupCfg && !hasReq && !hasPyFiles && !testsDirHasPy) {
    return null
  }
  const usesPytest =
    hasPytestIni ||
    hasConftest ||
    Boolean(pyproject && /\bpytest\b/i.test(pyproject)) ||
    Boolean(setupCfg && /\[tool:pytest\]/i.test(setupCfg))
  const venvPytest =
    process.platform === 'win32'
      ? join(cwd, '.venv', 'Scripts', 'pytest.exe')
      : join(cwd, '.venv', 'bin', 'pytest')
  const venvPython =
    process.platform === 'win32'
      ? join(cwd, '.venv', 'Scripts', 'python.exe')
      : join(cwd, '.venv', 'bin', 'python')
  if (usesPytest) {
    const hasVenv = await fileExists(venvPytest)
    const cmd = hasVenv
      ? process.platform === 'win32'
        ? '.venv\\Scripts\\pytest.exe -q'
        : './.venv/bin/pytest -q'
      : 'pytest -q'
    return { command: cmd, stack: 'python', packageManager: 'pytest', reason: 'Detected Python pytest configuration.' }
  }
  if (hasTestPyFile || testsDirHasPy) {
    const hasVenv = await fileExists(venvPython)
    const pyBin = hasVenv
      ? process.platform === 'win32'
        ? '.venv\\Scripts\\python.exe'
        : './.venv/bin/python'
      : process.platform === 'win32'
        ? 'python'
        : 'python3'
    const discoverArgs =
      testsDirHasPy && !hasTestPyFile && !testsDirHasInitPy
        ? '-m unittest discover -s tests'
        : '-m unittest discover'
    return {
      command: `${pyBin} ${discoverArgs}`,
      stack: 'python',
      packageManager: 'unittest',
      reason: 'Detected Python unittest suite.'
    }
  }
  return null
}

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
