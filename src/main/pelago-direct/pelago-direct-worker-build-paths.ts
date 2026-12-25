// Sensitive build, test, hook & config entrypoint classifier for isolated coding workers (R1-14, R2-07).
import { posix } from 'node:path'

const SENSITIVE_WORKER_BUILD_FILENAMES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  'makefile',
  'gnumakefile',
  'bsdmakefile',
  'cmakelists.txt',
  'rakefile',
  'justfile',
  'taskfile.yml',
  'taskfile.yaml',
  'gradlew',
  'gradlew.bat',
  'mvnw',
  'mvnw.cmd',
  'pom.xml',
  'build.xml',
  'pyproject.toml',
  'setup.py',
  'setup.cfg',
  'conftest.py',
  'pytest.ini',
  'tox.ini',
  'noxfile.py',
  'cargo.toml',
  'build.rs',
  'tsconfig.json',
  'jsconfig.json',
  'dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
  'gemfile',
  'procfile',
  '.gitlab-ci.yml'
])

const SENSITIVE_WORKER_BUILD_FILE_RE =
  /^(?:(?:build|settings)\.gradle(?:\.kts)?|(?:vite|vitest|jest|babel|webpack|rollup|postcss|eslint|prettier|playwright|cypress|tsup|esbuild|swc|metro|next|nuxt|astro|svelte|remix|tailwind|uno|knip|biome)\.config\.(?:[cm]?[jt]sx?|json|ya?ml)|\.(?:eslintrc|babelrc|prettierrc|pnpmfile|swcrc)(?:\.[a-z0-9._-]+)?|tsconfig(?:\.[a-z0-9._-]+)?\.json)$|\.(?:sh|bash|zsh|ksh|bat|cmd|ps1|psm1|psd1|vbs|wsf)$/i

const SENSITIVE_WORKER_HOOK_SEGMENTS = new Set(['.husky', '.githooks', '.circleci'])
const SENSITIVE_VSCODE_FILES = new Set(['tasks.json', 'settings.json', 'launch.json'])

function normalizeWorkerSegment(seg: string): string {
  const lower = seg.toLowerCase()
  if (lower === '.' || lower === '..') {
    return lower
  }
  return lower.replace(/[. ]+$/, '')
}

/** Returns true for build/test/hook/script entrypoints whose edits could turn subsequent test runs into OS code execution. */
export function isSensitiveWorkerBuildScriptPath(rawPath: string): boolean {
  const slashNorm = rawPath.replace(/\\/g, '/').trim()
  if (!slashNorm) {
    return false
  }
  const normalized = posix.normalize(slashNorm)
  const segments = normalized.split('/').filter((s) => s && s !== '.')
  if (segments.length === 0) {
    return false
  }
  for (let i = 0; i < segments.length; i += 1) {
    const seg = normalizeWorkerSegment(segments[i]!)
    if (SENSITIVE_WORKER_HOOK_SEGMENTS.has(seg)) {
      return true
    }
    const next = segments[i + 1] ? normalizeWorkerSegment(segments[i + 1]!) : undefined
    if (seg === '.git' && (!next || next === 'hooks' || next === 'config' || next === 'info')) {
      return true
    }
    if (seg === '.github' && next === 'workflows') {
      return true
    }
    if (seg === '.vscode' && next && SENSITIVE_VSCODE_FILES.has(next)) {
      return true
    }
  }
  const base = normalizeWorkerSegment(segments.at(-1)!)
  return SENSITIVE_WORKER_BUILD_FILENAMES.has(base) || SENSITIVE_WORKER_BUILD_FILE_RE.test(base)
}
