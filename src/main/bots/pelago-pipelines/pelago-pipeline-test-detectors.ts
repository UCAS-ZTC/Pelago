// Node and Python workspace test-runner detectors for SOP Pipeline shell gates.
import { access, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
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

export async function fileExists(absPath: string): Promise<boolean> {
  try {
    await access(windowsFsPath(absPath))
    return true
  } catch {
    return false
  }
}

export async function readTextSafe(absPath: string, maxBytes = 64 * 1024): Promise<string | null> {
  try {
    const raw = await readFile(windowsFsPath(absPath), 'utf8')
    return raw.length > maxBytes ? raw.slice(0, maxBytes) : raw
  } catch {
    return null
  }
}

export async function detectNodeTestCommand(
  cwd: string
): Promise<DetectedWorkspaceTestCommand | null> {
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

export async function detectPythonTestCommand(
  cwd: string
): Promise<DetectedWorkspaceTestCommand | null> {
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
  const testDirName = entries.find(
    (e) => e.isDirectory() && (e.name === 'tests' || e.name === 'test')
  )?.name
  let testsDirHasPy = false
  let testsDirHasInitPy = false
  if (testDirName) {
    const testEntries = await readdir(windowsFsPath(join(cwd, testDirName)), {
      withFileTypes: true
    }).catch(() => [])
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
      testsDirHasPy && !hasTestPyFile && !testsDirHasInitPy && testDirName
        ? `-m unittest discover -s ${testDirName}`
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
