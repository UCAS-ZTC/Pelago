// Inspects package.json scripts (npm/pnpm/yarn/bun) and Makefile/justfile recipes (make/just)
// before deciding whether a project runner is sensitive (asks standalone) or opaque (passes fresh, asks after web).
import { existsSync } from 'node:fs'
import { posix } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type { ShellCommand } from './pelago-direct-command-words'
import { type DirectReadScope, allLookFolders } from './pelago-direct-plain-read'
import { withoutOwnDeletes } from './pelago-direct-own-build-deletes'
import {
  findMatchedRootFolder,
  inspectShellScriptContent,
  isInsideAnyFolder,
  writableScopeFolders
} from './pelago-direct-script-boundary'
import {
  readScriptFileNoFollowSync,
  resolveContainedPath,
  type OrdinaryWorkScriptPin,
  type SyncScriptReadResult
} from './pelago-direct-script-io'

export type ProjectRunnerHelpers = {
  home: string
  pins: OrdinaryWorkScriptPin[]
  seenFiles: Set<string>
  readCache: Map<string, SyncScriptReadResult>
  inspectShellLine: (line: string, cwd: string) => 'ok' | 'sensitive'
}

export type ProjectRunnerVerdict = 'sensitive' | 'opaque'

const PKG_BUILTIN_NO_SCRIPT = new Set([
  'install', 'i', 'ci', 'add', 'remove', 'rm', 'uninstall', 'update', 'up', 'upgrade', 'audit',
  'init', 'create', 'dlx', 'exec', 'x', 'link', 'unlink', 'pack', 'cache', 'config', 'set', 'get',
  'dedupe', 'prune', 'rebuild', 'doctor', 'fund', 'help', 'store', 'fetch', 'patch', 'import'
])
const PKG_LIFECYCLE_SHORTCUTS: Readonly<Record<string, string>> = {
  t: 'test', tst: 'test', test: 'test', start: 'start', stop: 'stop', restart: 'restart'
}
const PKG_DIR_FLAGS = new Set(['--prefix', '-c', '--dir', '--cwd'])

function readAndPinFile(
  rawPath: string,
  cwd: string,
  scope: DirectReadScope,
  helpers: ProjectRunnerHelpers
): { kind: 'ok'; text: string; dir: string } | { kind: 'sensitive' } | { kind: 'opaque' } {
  const allowedRead = allLookFolders(scope)
  const resolved = resolveContainedPath(rawPath, cwd, allowedRead)
  if (!resolved) { return { kind: 'sensitive' } }
  const matchedRoot = findMatchedRootFolder(resolved, allowedRead)
  if (!matchedRoot) { return { kind: 'sensitive' } }
  const displayPath = resolved.toLowerCase().startsWith(`${helpers.home.toLowerCase()}/`)
    ? resolved.slice(helpers.home.length + 1)
    : resolved
  const res = readScriptFileNoFollowSync(matchedRoot, resolved, displayPath, helpers.readCache)
  if (res.kind === 'sensitive') { return { kind: 'sensitive' } }
  if (res.kind === 'opaque') { return { kind: 'opaque' } }
  const key = resolved.toLowerCase()
  if (!helpers.seenFiles.has(key)) {
    helpers.seenFiles.add(key)
    helpers.pins.push({ absPath: res.absPath, displayPath: res.displayPath, sha256: res.sha256 })
  }
  return { kind: 'ok', text: res.text, dir: posix.dirname(resolved) }
}

/** Inspects `pre<script>`, `<script>`, and `post<script>` in `package.json` plus 1-level scripts they start. */
export function inspectPackageJsonRunner(
  cmd: ShellCommand,
  curCwd: string,
  scope: DirectReadScope,
  helpers: ProjectRunnerHelpers
): ProjectRunnerVerdict {
  const { args } = cmd
  let targetDir = curCwd
  const positional: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    const low = a.toLowerCase()
    if (a === '--') { break }
    if (PKG_DIR_FLAGS.has(low) && args[i + 1]) {
      const next = resolveContainedPath(args[i + 1]!, curCwd, writableScopeFolders(scope))
      if (!next) { return 'sensitive' }
      targetDir = next
      i += 1
      continue
    }
    const eqDir = /^--(?:prefix|dir|cwd)=(.+)$/i.exec(a)
    if (eqDir) {
      const next = resolveContainedPath(eqDir[1]!, curCwd, writableScopeFolders(scope))
      if (!next) { return 'sensitive' }
      targetDir = next
      continue
    }
    if (a.startsWith('-')) { continue }
    positional.push(a)
  }
  let scriptName: string | null = null
  const first = (positional[0] ?? '').toLowerCase()
  if (first === 'run' || first === 'run-script') {
    scriptName = positional[1] ?? null
  } else if (PKG_LIFECYCLE_SHORTCUTS[first]) {
    scriptName = PKG_LIFECYCLE_SHORTCUTS[first]!
  } else if (first && !PKG_BUILTIN_NO_SCRIPT.has(first)) {
    scriptName = positional[0]!
  }
  if (!scriptName) { return 'opaque' }

  const pkgRead = readAndPinFile(posix.join(targetDir, 'package.json'), targetDir, scope, helpers)
  if (pkgRead.kind === 'sensitive') { return 'sensitive' }
  if (pkgRead.kind === 'opaque') { return 'opaque' }

  let parsed: unknown
  try { parsed = JSON.parse(pkgRead.text) } catch { return 'opaque' }
  const scripts =
    parsed && typeof parsed === 'object' && 'scripts' in parsed &&
    (parsed as { scripts?: unknown }).scripts && typeof (parsed as { scripts?: unknown }).scripts === 'object'
      ? (parsed as { scripts: Record<string, unknown> }).scripts
      : null
  if (!scripts) { return 'opaque' }

  const names = scriptName === 'restart'
    ? ['prerestart', 'prestop', 'stop', 'poststop', 'restart', 'prestart', 'start', 'poststart', 'postrestart']
    : [`pre${scriptName}`, scriptName, `post${scriptName}`]
  for (const name of names) {
    const written = scripts[name]
    if (typeof written !== 'string' || !written.trim()) { continue }
    const body = withoutOwnDeletes(written)
    const shellCheck = inspectShellScriptContent(body, pkgRead.dir, scope, false)
    if (shellCheck.status === 'sensitive') { return 'sensitive' }
    if (helpers.inspectShellLine(body, pkgRead.dir) === 'sensitive') { return 'sensitive' }
  }
  return 'opaque'
}

type ParsedRecipes = {
  order: string[]
  defaultGoal?: string
  targets: Map<string, { deps: string[]; lines: string[] }>
  allLines: string[]
  hasDynamicIncludeOrShell: boolean
}

function parseBuildRecipes(text: string, isJust: boolean): ParsedRecipes {
  const targets = new Map<string, { deps: string[]; lines: string[] }>()
  const order: string[] = []
  const allLines: string[] = []
  let defaultGoal: string | undefined
  let hasDynamicIncludeOrShell = false

  // Join backslash line continuations so multi-line commands stay intact.
  const logical = text.replace(/\\\r?\n/g, ' ').split(/\r?\n/)
  let curTargets: string[] = []

  for (const rawLine of logical) {
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith('#')) { continue }
    if (!isJust) {
      const dg = /^\.DEFAULT_GOAL\s*:?=\s*(\S+)/.exec(trimmed)
      if (dg) { defaultGoal = dg[1]!; continue }
      if (/^(?:-?include|sinclude)\b/.test(trimmed)) { hasDynamicIncludeOrShell = true; continue }
      for (const sm of rawLine.matchAll(/\$\(\s*shell\s+([^)]+)\)/g)) {
        hasDynamicIncludeOrShell = true
        allLines.push(sm[1]!.trim())
      }
    } else {
      for (const bt of rawLine.matchAll(/`([^`]+)`/g)) {
        allLines.push(bt[1]!.trim())
      }
    }
    const isRecipe = isJust ? /^[ \t]+/.test(rawLine) : rawLine.startsWith('\t')
    if (isRecipe && curTargets.length > 0) {
      const cmdLine = trimmed.replace(/^[@+-]+/, '').trim()
      if (cmdLine) {
        allLines.push(cmdLine)
        for (const t of curTargets) { targets.get(t)?.lines.push(cmdLine) }
      }
      continue
    }
    const hdr = isJust
      ? /^@?([A-Za-z_][\w-]*)(?:\s+[^:=]*)?:(?!=)(.*)$/.exec(trimmed)
      : /^([^:=\s#][^:=]*?):(?!=)(.*)$/.exec(trimmed)
    if (hdr) {
      const left = hdr[1]!.trim()
      const right = hdr[2]!.trim()
      if (!isJust && left.startsWith('.')) { curTargets = []; continue }
      const [depPart = '', inlineCmd = ''] = right.split(';', 2)
      const deps = depPart.trim().split(/\s+/).filter((d) => d && !d.includes('='))
      curTargets = isJust ? [left] : left.split(/\s+/).filter(Boolean)
      for (const t of curTargets) {
        if (!targets.has(t)) {
          targets.set(t, { deps: [], lines: [] })
          order.push(t)
        }
        const entry = targets.get(t)!
        entry.deps.push(...deps)
        const cleanInline = inlineCmd.trim().replace(/^[@+-]+/, '').trim()
        if (cleanInline) {
          entry.lines.push(cleanInline)
          allLines.push(cleanInline)
        }
      }
      continue
    }
    curTargets = []
  }
  return { order, defaultGoal, targets, allLines, hasDynamicIncludeOrShell }
}

/** Inspects `Makefile` / `justfile` target recipes (or entire file if unresolved) plus 1-level scripts they invoke. */
export function inspectMakeOrJustRunner(
  cmd: ShellCommand,
  curCwd: string,
  scope: DirectReadScope,
  helpers: ProjectRunnerHelpers
): ProjectRunnerVerdict {
  const isJust = cmd.program === 'just'
  let targetDir = curCwd
  let explicitFile: string | null = null
  const requestedTargets: string[] = []
  const args = cmd.args

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    if (a === '--') { break }
    if ((a === '-C' || a === '--directory' || a === '-d' || a === '--working-directory') && args[i + 1]) {
      const next = resolveContainedPath(args[i + 1]!, curCwd, writableScopeFolders(scope))
      if (!next || !isInsideAnyFolder(next, writableScopeFolders(scope))) { return 'sensitive' }
      targetDir = next
      i += 1
      continue
    }
    if ((a === '-f' || a === '--file' || a === '--makefile' || a === '--justfile') && args[i + 1]) {
      explicitFile = args[i + 1]!
      i += 1
      continue
    }
    const eqFile = /^--(?:file|makefile|justfile)=(.+)$/.exec(a)
    if (eqFile) { explicitFile = eqFile[1]!; continue }
    if (a.startsWith('-')) { continue }
    if (/^[A-Za-z_]\w*=/.test(a)) { continue }
    requestedTargets.push(a)
  }

  const allowedRead = allLookFolders(scope)
  const candidates = explicitFile
    ? [explicitFile]
    : isJust
      ? ['justfile', 'Justfile', '.justfile']
      : ['GNUmakefile', 'makefile', 'Makefile']
  const foundPath = candidates
    .map((name) => resolveContainedPath(name, targetDir, allowedRead))
    .find((p): p is string => Boolean(p && existsSync(windowsFsPath(p))))
  if (explicitFile && !foundPath) {
    if (!resolveContainedPath(explicitFile, targetDir, allowedRead)) { return 'sensitive' }
    return 'opaque'
  }
  if (!foundPath) { return 'opaque' }

  const fileRead = readAndPinFile(foundPath, targetDir, scope, helpers)
  if (fileRead.kind === 'sensitive') { return 'sensitive' }
  if (fileRead.kind === 'opaque') { return 'opaque' }

  const parsed = parseBuildRecipes(fileRead.text, isJust)
  const roots = requestedTargets.length > 0
    ? requestedTargets
    : parsed.defaultGoal
      ? [parsed.defaultGoal]
      : parsed.order.slice(0, 1)

  const unknownTarget = roots.length === 0 || roots.some((r) => !parsed.targets.has(r))
  const linesToCheck: string[] = []
  if (unknownTarget || parsed.hasDynamicIncludeOrShell) {
    linesToCheck.push(...parsed.allLines)
  } else {
    const visited = new Set<string>()
    const queue = [...roots]
    while (queue.length > 0) {
      const name = queue.shift()!
      if (visited.has(name)) { continue }
      visited.add(name)
      const entry = parsed.targets.get(name)
      if (!entry) { continue }
      linesToCheck.push(...entry.lines)
      for (const dep of entry.deps) {
        if (!visited.has(dep) && parsed.targets.has(dep)) { queue.push(dep) }
      }
    }
  }

  for (const line of linesToCheck.map(withoutOwnDeletes)) {
    const shellCheck = inspectShellScriptContent(line, fileRead.dir, scope, false)
    if (shellCheck.status === 'sensitive') { return 'sensitive' }
    if (helpers.inspectShellLine(line, fileRead.dir) === 'sensitive') { return 'sensitive' }
  }
  return 'opaque'
}
