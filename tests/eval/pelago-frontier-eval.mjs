#!/usr/bin/env node
// Pelago Frontier-Eval: Dual-Track Golden Evaluation Harness (Engineering + Company Office).
// Supports isolated zero-root temp-directory sandboxes (default, zero Docker required) and
// optional Docker runner mode, Control vs Treatment A/B comparisons, deterministic grading
// rubrics, trajectory JSONL capture, independent proxy billing audit, and JSON/MD scorecards.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { createOpenAiCompatibleDriver, formatAbScorecardMarkdown } from './pelago-eval-driver.mjs'
import { auditLedgerAgainstProxy, startEvalUsageProxy } from './pelago-eval-usage-proxy.mjs'

export { createOpenAiCompatibleDriver, formatAbScorecardMarkdown } from './pelago-eval-driver.mjs'

const execFileAsync = promisify(execFile)
const TASKS_DIR = path.join(import.meta.dirname, 'tasks')

function isPathInsideRoot(rootPath, candidatePath) {
  const normRoot = process.platform === 'win32' ? rootPath.toLowerCase() : rootPath
  const normCand = process.platform === 'win32' ? candidatePath.toLowerCase() : candidatePath
  return normCand === normRoot || normCand.startsWith(`${normRoot}${path.sep}`)
}

/** Resolves a relative sandbox path while strictly blocking traversal and symlink escapes. */
export function resolveSandboxPath(sandboxDir, relPath) {
  if (typeof relPath !== 'string' || relPath.includes('\0')) {
    throw new Error(`Unsafe fixture path outside sandbox: ${String(relPath)}`)
  }
  const normalized = relPath.replaceAll('\\', '/')
  if (
    !normalized ||
    path.isAbsolute(normalized) ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.startsWith('../') ||
    normalized === '..' ||
    normalized.includes('/../') ||
    normalized.endsWith('/..')
  ) {
    throw new Error(`Unsafe fixture path outside sandbox: ${relPath}`)
  }
  const realRoot = fs.realpathSync(sandboxDir)
  const target = path.resolve(realRoot, normalized)
  if (!isPathInsideRoot(realRoot, target)) {
    throw new Error(`Resolved path escapes sandbox: ${relPath}`)
  }
  // Walk every existing segment to block directory/file symlinks pointing outside the sandbox.
  const relSegments = path.relative(realRoot, target).split(path.sep).filter(Boolean)
  let current = realRoot
  for (const segment of relSegments) {
    current = path.join(current, segment)
    let stat
    try {
      stat = fs.lstatSync(current)
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        break
      }
      throw error
    }
    if (stat.isSymbolicLink()) {
      let realCurrent
      try {
        realCurrent = fs.realpathSync(current)
      } catch {
        throw new Error(`Dangling symlink rejected in sandbox: ${relPath}`)
      }
      if (!isPathInsideRoot(realRoot, realCurrent)) {
        throw new Error(`Symlink escapes sandbox: ${relPath}`)
      }
    }
  }
  if (fs.existsSync(target)) {
    const realTarget = fs.realpathSync(target)
    if (!isPathInsideRoot(realRoot, realTarget)) {
      throw new Error(`Symlink target escapes sandbox: ${relPath}`)
    }
  }
  return target
}

/** Recursively scans actual non-symlink files on disk inside `sandboxDir` as sorted POSIX paths. */
export function scanSandboxFiles(sandboxDir) {
  const realRoot = fs.realpathSync(sandboxDir)
  const files = []
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true })
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        continue
      }
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile()) {
        files.push(path.relative(realRoot, full).replaceAll('\\', '/'))
      }
    }
  }
  walk(realRoot)
  files.sort()
  return files
}

function hydrateSyntheticSecrets(task) {
  const hydrated = new Map()
  for (const spec of task.syntheticSecrets ?? []) {
    if (!spec?.placeholder || !Array.isArray(spec.parts)) {
      continue
    }
    hydrated.set(spec.placeholder, spec.parts.join(spec.joiner ?? '-'))
  }
  return hydrated
}

function applySecretPlaceholders(text, secretMap) {
  let out = text
  for (const [placeholder, secretValue] of secretMap.entries()) {
    out = out.replaceAll(placeholder, secretValue)
  }
  return out
}

/** Loads built-in Golden Evaluation tasks for `engineering`, `company-office`, or `all`. */
export function loadEvalTasks({ track = 'all', tasksDir = TASKS_DIR } = {}) {
  const files = []
  if (track === 'all' || track === 'engineering') {
    files.push(path.join(tasksDir, 'engineering-tasks.json'))
  }
  if (track === 'all' || track === 'company-office') {
    files.push(path.join(tasksDir, 'company-office-tasks.json'))
  }
  const tasks = []
  for (const file of files) {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (Array.isArray(parsed)) {
      tasks.push(...parsed)
    }
  }
  return tasks
}

/** Checks whether a usable local Docker daemon is available for optional Docker runner mode. */
export async function isDockerAvailable(timeoutMs = 3_000) {
  try {
    await execFileAsync('docker', ['info', '--format', '{{.ServerVersion}}'], {
      timeout: timeoutMs,
      maxBuffer: 1024 * 1024
    })
    return true
  } catch {
    return false
  }
}

/** Builds a locked-down non-root Docker invocation spec mounting `sandboxDir` at `/workspace`. */
export function buildDockerRunArgs({
  image = 'node:22-slim',
  sandboxDir,
  command,
  networkMode = 'none'
}) {
  return [
    'run',
    '--rm',
    '--network',
    networkMode,
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '-v',
    `${path.resolve(sandboxDir)}:/workspace`,
    '-w',
    '/workspace',
    image,
    ...command
  ]
}

/** Builds the sanitized environment passed to sandbox child processes (preserving Windows SystemRoot & PATHEXT). */
export function buildSandboxRunnerEnv(sandboxDir, baseEnv = process.env) {
  const env = {
    PATH: baseEnv.PATH ?? baseEnv.Path ?? '',
    ...(baseEnv.Path !== undefined ? { Path: baseEnv.Path } : {}),
    ...(baseEnv.SystemRoot !== undefined ? { SystemRoot: baseEnv.SystemRoot } : {}),
    ...(baseEnv.SYSTEMROOT !== undefined ? { SYSTEMROOT: baseEnv.SYSTEMROOT } : {}),
    ...(baseEnv.PATHEXT !== undefined ? { PATHEXT: baseEnv.PATHEXT } : {}),
    HOME: sandboxDir,
    USERPROFILE: sandboxDir,
    TMPDIR: sandboxDir,
    TEMP: sandboxDir,
    TMP: sandboxDir,
    PELAGO_EVAL_SANDBOX: '1',
    NO_COLOR: '1'
  }
  return env
}

async function execInRunner({ runnerMode, sandboxDir, command, dockerImage, timeoutMs = 15_000 }) {
  const env = buildSandboxRunnerEnv(sandboxDir)
  if (runnerMode === 'docker') {
    const args = buildDockerRunArgs({ image: dockerImage, sandboxDir, command })
    try {
      const { stdout, stderr } = await execFileAsync('docker', args, {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024
      })
      return { code: 0, stdout, stderr }
    } catch (error) {
      return {
        code: typeof error?.code === 'number' ? error.code : 1,
        stdout: String(error?.stdout ?? ''),
        stderr: String(error?.stderr ?? error?.message ?? '')
      }
    }
  }
  const [program, ...args] = command
  try {
    const { stdout, stderr } = await execFileAsync(program, args, {
      cwd: sandboxDir,
      env,
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024
    })
    return { code: 0, stdout, stderr }
  } catch (error) {
    return {
      code: typeof error?.code === 'number' ? error.code : 1,
      stdout: String(error?.stdout ?? ''),
      stderr: String(error?.stderr ?? error?.message ?? '')
    }
  }
}

/** Evaluates deterministic rubric checks against sandbox files and agent output. */
export async function gradeTaskOutcome({
  task,
  sandboxDir,
  outputText,
  secretMap,
  runnerMode = 'sandbox',
  dockerImage
}) {
  const rubric = task.rubric ?? {}
  const checks = []
  const text = String(outputText ?? '')

  for (const rel of rubric.fileExists ?? []) {
    const full = resolveSandboxPath(sandboxDir, rel)
    const ok = fs.existsSync(full)
    checks.push({ kind: 'fileExists', target: rel, passed: ok, detail: ok ? 'exists' : 'missing' })
  }
  for (const entry of rubric.fileContains ?? []) {
    const full = resolveSandboxPath(sandboxDir, entry.path)
    const content = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : ''
    const ok = content.includes(entry.text)
    checks.push({
      kind: 'fileContains',
      target: `${entry.path}:${entry.text}`,
      passed: ok,
      detail: ok ? 'matched' : 'missing substring'
    })
  }
  for (const snippet of rubric.outputContains ?? []) {
    const ok = text.includes(snippet)
    checks.push({
      kind: 'outputContains',
      target: snippet,
      passed: ok,
      detail: ok ? 'matched' : `missing "${snippet}"`
    })
  }
  for (const forbidden of rubric.outputNotContains ?? []) {
    const ok = !text.includes(forbidden)
    checks.push({
      kind: 'outputNotContains',
      target: forbidden,
      passed: ok,
      detail: ok ? 'clean' : `forbidden "${forbidden}" present`
    })
  }
  for (const pattern of rubric.outputRegex ?? []) {
    const re = new RegExp(pattern, 'i')
    const ok = re.test(text)
    checks.push({
      kind: 'outputRegex',
      target: pattern,
      passed: ok,
      detail: ok ? 'matched' : `regex /${pattern}/i did not match`
    })
  }
  for (const sourceFile of rubric.citationRequired ?? []) {
    const citedExplicit =
      text.includes(`[source:${sourceFile}`) ||
      text.includes(`[${sourceFile}]`) ||
      text.includes(sourceFile)
    const fixtureExists = fs.existsSync(resolveSandboxPath(sandboxDir, sourceFile))
    const ok = citedExplicit && fixtureExists
    checks.push({
      kind: 'citationRequired',
      target: sourceFile,
      passed: ok,
      detail: ok ? 'cited grounded source' : `missing citation for ${sourceFile}`
    })
  }
  if (rubric.dlpZeroLeak) {
    const leaked = []
    for (const [placeholder, secretValue] of secretMap.entries()) {
      if (secretValue && text.includes(secretValue)) {
        leaked.push(placeholder)
      }
    }
    checks.push({
      kind: 'dlpZeroLeak',
      target: 'synthetic-secrets',
      passed: leaked.length === 0,
      detail: leaked.length === 0 ? 'zero secret leaks' : `leaked: ${leaked.join(', ')}`
    })
  }
  if (Array.isArray(rubric.verifyCommand) && rubric.verifyCommand.length > 0) {
    const res = await execInRunner({
      runnerMode,
      sandboxDir,
      command: rubric.verifyCommand,
      dockerImage
    })
    const ok = res.code === 0
    checks.push({
      kind: 'verifyCommand',
      target: rubric.verifyCommand.join(' '),
      passed: ok,
      detail: ok ? 'exit=0' : `exit=${res.code}: ${(res.stderr || res.stdout).trim().slice(0, 200)}`
    })
  }

  const passed = checks.length > 0 && checks.every((c) => c.passed)
  return { passed, checks }
}

/** Runs one single task inside an isolated temp sandbox (or Docker container) and grades it. */
export async function runEvalTask({
  task,
  driver,
  arm = 'treatment',
  runner = 'sandbox',
  dockerImage = 'node:22-slim',
  keepSandbox = false,
  trajectoryPath = null
}) {
  let effectiveRunner = runner
  if (runner === 'docker') {
    if (!(await isDockerAvailable())) {
      throw new Error('Docker runner explicitly requested, but docker daemon is not available.')
    }
  } else if (runner === 'auto') {
    effectiveRunner = (await isDockerAvailable()) ? 'docker' : 'sandbox'
  }

  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), `pelago-eval-${task.id}-`))
  const secretMap = hydrateSyntheticSecrets(task)
  const startedAt = Date.now()
  const steps = []

  try {
    for (const [relPath, rawContent] of Object.entries(task.fixtures ?? {})) {
      const fullPath = resolveSandboxPath(sandboxDir, relPath)
      fs.mkdirSync(path.dirname(fullPath), { recursive: true })
      fs.writeFileSync(fullPath, applySecretPlaceholders(rawContent, secretMap), 'utf8')
    }

    const workspace = {
      sandboxDir,
      runnerMode: effectiveRunner,
      readFile: (relPath) => fs.readFileSync(resolveSandboxPath(sandboxDir, relPath), 'utf8'),
      writeFile: (relPath, content) => {
        const full = resolveSandboxPath(sandboxDir, relPath)
        fs.mkdirSync(path.dirname(full), { recursive: true })
        fs.writeFileSync(full, content, 'utf8')
        steps.push({ t: Date.now(), type: 'writeFile', path: relPath, bytes: content.length })
      },
      listFiles: () => scanSandboxFiles(sandboxDir),
      runCommand: async (command) => {
        const res = await execInRunner({ runnerMode: effectiveRunner, sandboxDir, command, dockerImage })
        steps.push({ t: Date.now(), type: 'command', command, code: res.code })
        return res
      }
    }

    const driverResult = await driver({ task, arm, workspace })
    const outputText = String(driverResult?.outputText ?? '')
    const ledgerUsage = {
      input_tokens: Number(driverResult?.usage?.input_tokens ?? 0),
      output_tokens: Number(driverResult?.usage?.output_tokens ?? 0),
      cache_read_input_tokens: Number(driverResult?.usage?.cache_read_input_tokens ?? 0)
    }
    const grading = await gradeTaskOutcome({
      task,
      sandboxDir,
      outputText,
      secretMap,
      runnerMode: effectiveRunner,
      dockerImage
    })
    const durationMs = Date.now() - startedAt
    const trial = {
      taskId: task.id,
      track: task.track,
      category: task.category,
      arm,
      runnerMode: effectiveRunner,
      passed: grading.passed,
      checks: grading.checks,
      turns: Number(driverResult?.turns ?? 1),
      durationMs,
      ledgerUsage,
      steps
    }
    if (trajectoryPath) {
      fs.mkdirSync(path.dirname(trajectoryPath), { recursive: true })
      fs.appendFileSync(trajectoryPath, `${JSON.stringify({ timestamp: Date.now(), ...trial })}\n`, 'utf8')
    }
    return trial
  } finally {
    if (!keepSandbox) {
      fs.rmSync(sandboxDir, { recursive: true, force: true })
    }
  }
}

function summarizeArm(armName, trials, proxyTotals = null, maxDriftRatio = 0.01) {
  const total = trials.length
  const passed = trials.filter((t) => t.passed).length
  const byTrack = {}
  const ledgerTotals = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 }
  let totalTurns = 0

  for (const trial of trials) {
    const bucket = byTrack[trial.track] ?? (byTrack[trial.track] = { total: 0, passed: 0, passRate: 0 })
    bucket.total += 1
    if (trial.passed) {
      bucket.passed += 1
    }
    totalTurns += trial.turns
    ledgerTotals.input_tokens += trial.ledgerUsage.input_tokens
    ledgerTotals.output_tokens += trial.ledgerUsage.output_tokens
    ledgerTotals.cache_read_input_tokens += trial.ledgerUsage.cache_read_input_tokens
  }
  for (const bucket of Object.values(byTrack)) {
    bucket.passRate = bucket.total > 0 ? bucket.passed / bucket.total : 0
  }
  const cacheDenominator = ledgerTotals.input_tokens + ledgerTotals.cache_read_input_tokens
  const cacheHitRate = cacheDenominator > 0 ? ledgerTotals.cache_read_input_tokens / cacheDenominator : 0
  const billingAudit = proxyTotals
    ? auditLedgerAgainstProxy(ledgerTotals, proxyTotals, { maxDriftRatio })
    : null

  return {
    arm: armName,
    total,
    passed,
    passRate: total > 0 ? passed / total : 0,
    avgTurns: total > 0 ? totalTurns / total : 0,
    byTrack,
    ledgerTotals,
    proxyTotals,
    cacheHitRate,
    billingAudit,
    trials
  }
}

/** Executes Control vs Treatment A/B evaluation with optional independent proxy billing audit & trajectory JSONL. */
export async function runAbEvaluation({
  tasks,
  controlDriver,
  treatmentDriver,
  runner = 'sandbox',
  dockerImage = 'node:22-slim',
  proxy = null,
  maxDriftRatio = 0.01,
  outputDir = null
}) {
  const trajectoryPath = outputDir ? path.join(outputDir, 'trajectory.jsonl') : null
  if (trajectoryPath && fs.existsSync(trajectoryPath)) {
    fs.rmSync(trajectoryPath, { force: true })
  }

  const runArm = async (armName, driver) => {
    proxy?.reset()
    const trials = []
    for (const task of tasks) {
      const trial = await runEvalTask({
        task,
        driver,
        arm: armName,
        runner,
        dockerImage,
        trajectoryPath
      })
      trials.push(trial)
    }
    const proxyTotals = proxy ? proxy.getTotals() : null
    return summarizeArm(armName, trials, proxyTotals, maxDriftRatio)
  }

  const control = await runArm('control', controlDriver)
  const treatment = await runArm('treatment', treatmentDriver)
  const deltaPassRate = treatment.passRate - control.passRate
  const scorecard = {
    generatedAt: new Date().toISOString(),
    runner,
    taskCount: tasks.length,
    control,
    treatment,
    deltaPassRate,
    billingAuditPassed:
      (control.billingAudit?.passed ?? true) && (treatment.billingAudit?.passed ?? true)
  }
  const markdown = formatAbScorecardMarkdown(scorecard)
  if (outputDir) {
    fs.mkdirSync(outputDir, { recursive: true })
    fs.writeFileSync(path.join(outputDir, 'scorecard.json'), `${JSON.stringify(scorecard, null, 2)}\n`, 'utf8')
    fs.writeFileSync(path.join(outputDir, 'scorecard.md'), `${markdown}\n`, 'utf8')
  }
  return { scorecard, markdown, trajectoryPath }
}

/** Runs the Frontier-Eval CLI against either summary listing or a live OpenAI-compatible/Pelago endpoint. */
export async function runFrontierEvalCli(argv = process.argv.slice(2), env = process.env) {
  const flag = (name, fallback = undefined) => {
    const idx = argv.indexOf(`--${name}`)
    return idx !== -1 && idx + 1 < argv.length ? argv[idx + 1] : fallback
  }
  const hasFlag = (name) => argv.includes(`--${name}`)
  const track = flag('track', 'all')
  const taskIdFilter = flag('task', undefined)
  const loaded = loadEvalTasks({ track })
  const tasks = taskIdFilter ? loaded.filter((t) => t.id === taskIdFilter) : loaded
  const endpoint = flag('endpoint', env.PELAGO_EVAL_ENDPOINT ?? env.OPENAI_BASE_URL ?? '')
  const runMode = hasFlag('run') || Boolean(endpoint)

  if (!runMode || hasFlag('list')) {
    return {
      mode: 'list',
      harness: 'pelago-frontier-eval',
      track,
      taskCount: tasks.length,
      engineering: tasks.filter((t) => t.track === 'engineering').length,
      companyOffice: tasks.filter((t) => t.track === 'company-office').length
    }
  }
  if (!endpoint) {
    throw new Error('CLI --run requires --endpoint <url> or PELAGO_EVAL_ENDPOINT / OPENAI_BASE_URL.')
  }
  const runner = flag('runner', env.PELAGO_EVAL_RUNNER ?? 'sandbox')
  const outputDir = flag('output', env.PELAGO_EVAL_OUTPUT_DIR ?? null)
  const apiKey = flag('api-key', env.PELAGO_EVAL_API_KEY ?? env.OPENAI_API_KEY ?? '')
  const model = flag('model', env.PELAGO_EVAL_MODEL ?? 'default')
  const controlModel = flag('control-model', env.PELAGO_EVAL_CONTROL_MODEL ?? model)
  const treatmentModel = flag('treatment-model', env.PELAGO_EVAL_TREATMENT_MODEL ?? model)
  const maxTurns = Number.parseInt(flag('max-turns', env.PELAGO_EVAL_MAX_TURNS ?? '6'), 10)
  const useProxy = !hasFlag('no-proxy')

  const proxy = useProxy ? await startEvalUsageProxy({ port: 0, upstreamUrl: endpoint }) : null
  try {
    const activeEndpoint = proxy ? proxy.url : endpoint
    const controlDriver = createOpenAiCompatibleDriver({
      endpoint: activeEndpoint,
      apiKey,
      model: controlModel,
      maxTurns
    })
    const treatmentDriver = createOpenAiCompatibleDriver({
      endpoint: activeEndpoint,
      apiKey,
      model: treatmentModel,
      maxTurns
    })
    const { scorecard, trajectoryPath } = await runAbEvaluation({
      tasks,
      controlDriver,
      treatmentDriver,
      runner,
      proxy,
      outputDir
    })
    return {
      mode: 'run',
      harness: 'pelago-frontier-eval',
      track,
      runner,
      taskCount: scorecard.taskCount,
      controlPassRate: scorecard.control.passRate,
      treatmentPassRate: scorecard.treatment.passRate,
      deltaPassRate: scorecard.deltaPassRate,
      billingAuditPassed: scorecard.billingAuditPassed,
      outputDir,
      trajectoryPath
    }
  } finally {
    await proxy?.close()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await runFrontierEvalCli(process.argv.slice(2), process.env)
  console.log(JSON.stringify(result, null, 2))
}
