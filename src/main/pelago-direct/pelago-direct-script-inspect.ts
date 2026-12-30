// Script-file discovery and 1-level local import inspection for ordinary-work shell commands.
import { existsSync } from 'node:fs'
import { extname, posix } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { fileArguments, PRINTERS } from './pelago-direct-command-data'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import { pathInFolders } from './pelago-direct-path-in-folders'
import { type DirectReadScope, allLookFolders, isProtectedDirectRead } from './pelago-direct-plain-read'
import { checkShellCommandsBoundary, EMPLOYEE_IDENTITY_PATH_RE, findMatchedRootFolder, inspectShellScriptContent, normPosixPath, writableScopeFolders } from './pelago-direct-script-boundary'
import { inspectJsSourceContent, inspectPythonSourceContent, PYTHON_SENSITIVE_MODULES } from './pelago-direct-script-content-rules'
import { DIRECT_SCRIPT_EXTS, MAX_ORDINARY_SCRIPT_BYTES, detectScriptKind, hasExistingDiskSymlinkEscape, readScriptFileNoFollowSync, resolveLocalImportCandidates, verifyOrdinaryWorkScriptPins, type OrdinaryWorkScriptPin, type ScriptKind } from './pelago-direct-script-io'
import { readShell, type ShellEscape } from './pelago-direct-shell-reader'

export { MAX_ORDINARY_SCRIPT_BYTES, verifyOrdinaryWorkScriptPins, writableScopeFolders, type OrdinaryWorkScriptPin }

export type ScriptInspectionOutcome =
  | { status: 'clean'; pins: OrdinaryWorkScriptPin[] }
  | { status: 'sensitive'; reason: string; pins: OrdinaryWorkScriptPin[] }
  | { status: 'opaque'; reason: string; pins: OrdinaryWorkScriptPin[] }

type ScriptInvocation = { rawPath: string; cwd: string; kindHint?: ScriptKind }

const PY_RUNNER_RE = /^(?:python[\d.]*|py)$/
const JS_RUNNER_RE = /^(?:node|deno|bun|tsx|ts-node)$/
const PS_RUNNER_RE = /^(?:powershell|pwsh)$/
const SH_RUNNER_RE = /^(?:sh|bash|zsh|dash|ksh|fish)$/
const SYSTEM_BIN_PATH_RE = /^(?:[\\/](?:usr|bin|sbin|opt|lib|etc|System|nix)|[a-z]:[\\/](?:windows|program files(?: \(x86\))?|programdata)[\\/])/i
const LOCAL_BINARY_EXT_RE = /\.(?:exe|com|bin|out|appimage)$/i
const PY_VAL_FLAGS = new Set(['-W', '-X', '--check-hash-based-pycs'])
const JS_PRELOAD_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader'])
const JS_VAL_FLAGS = new Set(['--env-file', '--conditions', '-C', '--inspect', '--inspect-brk', '--max-old-space-size', '--tsconfig'])
const PS_VAL_FLAGS = new Set(['-executionpolicy', '-ep', '-windowstyle', '-w', '-outputformat', '-of', '-inputformat', '-if', '-version', '-v', '-workingdirectory', '-wd'])

function unwrapRunner(cmd: ShellCommand): { program: string; rawProgram: string; args: readonly string[] } {
  const rawProgram = cmd.values.at(-1) ?? cmd.program
  const { program, args } = cmd
  const norm = (s: string) => s.replace(/^.*[\\/]/, '').toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '')
  if (new Set(['uv', 'poetry', 'pdm', 'pipenv', 'rye', 'hatch', 'conda', 'mamba']).has(program) && args[0] === 'run') {
    let i = 1
    while (i < args.length && args[i]!.startsWith('-')) { i += 1 }
    if (args[i]) { return { program: norm(args[i]!), rawProgram: args[i]!, args: args.slice(i + 1) } }
  }
  if ((program === 'npx' || program === 'cross-env') && args.length > 0) {
    let i = 0
    while (i < args.length && (args[i]!.startsWith('-') || /^\w+=/.test(args[i]!))) { i += 1 }
    if (args[i]) { return { program: norm(args[i]!), rawProgram: args[i]!, args: args.slice(i + 1) } }
  }
  return { program, rawProgram, args }
}

function extractInvocations(
  commands: readonly ShellCommand[],
  initialCwd: string,
  allowedRead: readonly string[]
): { scripts: ScriptInvocation[]; inlineCode: { kind: 'python' | 'js'; code: string; cwd: string }[]; hasDynamicTarget: boolean; sensitiveMod?: string } {
  const scripts: ScriptInvocation[] = []
  const inlineCode: { kind: 'python' | 'js'; code: string; cwd: string }[] = []
  let hasDynamicTarget = false
  let curCwd = initialCwd
  const push = (rawPath: string, kindHint?: ScriptKind) => {
    if (!rawPath || rawPath === '-') { return }
    if (/[$%]/.test(rawPath)) { hasDynamicTarget = true; return }
    scripts.push({ rawPath, cwd: curCwd, kindHint })
  }

  for (const cmd of commands) {
    if (new Set(['cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location']).has(cmd.program)) {
      const target = cmd.args.find((a) => !/^(?:-\w+|\/d)$/i.test(a))
      if (target && !/^[~%]|\$/.test(target)) {
        curCwd = normPosixPath(target.startsWith('/') || /^[a-z]:\//i.test(target.replaceAll('\\', '/')) ? target : posix.join(curCwd, target))
      }
      continue
    }
    const { program, rawProgram, args } = unwrapRunner(cmd)
    if (PY_RUNNER_RE.test(program)) {
      for (let i = 0; i < args.length; i += 1) {
        const a = args[i]!
        if (a === '-c' && args[i + 1] !== undefined) { inlineCode.push({ kind: 'python', code: args[i + 1]!, cwd: curCwd }); break }
        if (a === '-m' && args[i + 1]) {
          const mod = args[i + 1]!
          const rootMod = mod.split('.')[0]!
          if (PYTHON_SENSITIVE_MODULES.has(rootMod) || (rootMod === 'urllib' && mod !== 'urllib.parse')) {
            return { scripts, inlineCode, hasDynamicTarget, sensitiveMod: mod }
          }
          const rel = mod.replaceAll('.', '/')
          const localHit = [`${rel}.py`, `${rel}/__main__.py`, `${rel}/__init__.py`].find((cand) => {
            const p = pathInFolders(cand, curCwd, allowedRead)
            return Boolean(p && existsSync(windowsFsPath(p)))
          })
          if (localHit) { push(localHit, 'python') }
          break
        }
        if (PY_VAL_FLAGS.has(a)) { i += 1; continue }
        if (a.startsWith('-')) { continue }
        push(a, 'python')
        break
      }
      continue
    }
    if (JS_RUNNER_RE.test(program)) {
      let i = (program === 'deno' || program === 'bun') && args[0] === 'run' ? 1 : 0
      for (; i < args.length; i += 1) {
        const a = args[i]!
        if ((a === '-e' || a === '--eval' || a === '-p' || a === '--print') && args[i + 1] !== undefined) {
          inlineCode.push({ kind: 'js', code: args[i + 1]!, cwd: curCwd })
          break
        }
        if (JS_PRELOAD_FLAGS.has(a) && args[i + 1]) { push(args[i + 1]!, 'js'); i += 1; continue }
        if (JS_VAL_FLAGS.has(a)) { i += 1; continue }
        if (a.startsWith('-')) { continue }
        if (program !== 'bun' || /[.\\/]/.test(a)) { push(a, 'js') }
        break
      }
      continue
    }
    if (PS_RUNNER_RE.test(program)) {
      for (let i = 0; i < args.length; i += 1) {
        const low = args[i]!.toLowerCase()
        if (/^-(?:f|fi|fil|file)$/.test(low) && args[i + 1]) { push(args[i + 1]!, 'powershell'); break }
        if (/^-(?:f|fi|fil|file):(.+)$/.test(low)) { push(args[i]!.slice(args[i]!.indexOf(':') + 1), 'powershell'); break }
        if (/^-(?:c|co|com|comm|comma|comman|command)$/.test(low)) { break }
        if (PS_VAL_FLAGS.has(low)) { i += 1; continue }
        if (!low.startsWith('-') && /\.ps1$/i.test(args[i]!)) { push(args[i]!, 'powershell'); break }
      }
      continue
    }
    if (SH_RUNNER_RE.test(program)) {
      for (let i = 0; i < args.length; i += 1) {
        const a = args[i]!
        if (/^-[a-z]*c$/i.test(a)) { break }
        if (a === '-o' || a === '+o') { i += 1; continue }
        if (a.startsWith('-') || a.startsWith('+')) { continue }
        push(a, 'shell')
        break
      }
      continue
    }
    if (program === 'source' || program === '.') { if (args[0]) { push(args[0], 'shell') }; continue }
    if (program === 'cmd') {
      const cIdx = args.findIndex((a) => /^\/[ck]$/i.test(a))
      const next = cIdx !== -1 ? args[cIdx + 1] : undefined
      if (next && /\.(?:bat|cmd)$/i.test(next)) { push(next, 'shell') }
      continue
    }
    if (program === 'perl' || program === 'ruby' || program === 'php') {
      const first = args.find((a) => !a.startsWith('-'))
      if (first) { push(first, 'shell') }
      continue
    }
    const ext = extname(rawProgram).toLowerCase()
    const hasSep = /[\\/]/.test(rawProgram)
    const isLocalBin = LOCAL_BINARY_EXT_RE.test(rawProgram) && (() => {
      const p = pathInFolders(rawProgram, curCwd, allowedRead)
      return Boolean(p && existsSync(windowsFsPath(p)))
    })()
    if ((hasSep || Boolean(DIRECT_SCRIPT_EXTS[ext]) || isLocalBin) && !SYSTEM_BIN_PATH_RE.test(rawProgram)) {
      push(rawProgram, DIRECT_SCRIPT_EXTS[ext])
    }
  }
  return { scripts, inlineCode, hasDynamicTarget }
}

function inspectSourceByKind(kind: ScriptKind, text: string, cwd: string, scope: DirectReadScope) {
  if (kind === 'python') { return inspectPythonSourceContent(text, cwd, scope) }
  if (kind === 'js') { return inspectJsSourceContent(text, cwd, scope) }
  return inspectShellScriptContent(text, cwd, scope, kind === 'powershell')
}

/** Catches write-then-run / stdlib-shadowing chains whose heredoc bodies were stripped as plain file data by `contentOf`. */
function hasSensitiveChainedScriptWrite(command: string, effectiveCwd: string, scope: DirectReadScope): string | null {
  const escapes: ShellEscape[] = /[\\\x60^]/.test(command) ? ['\\', '\x60'] : ['\\']
  for (const escape of escapes) {
    const { commands: raws, complete } = readShell(command, escape)
    if (!complete || raws.length <= 1) { continue }
    for (const raw of raws) {
      const candidates = [...raw.targets, ...raw.words.map((w) => w.text)]
      const scriptTarget = candidates.find((w) => Boolean(DIRECT_SCRIPT_EXTS[extname(w).toLowerCase()]))
      if (!scriptTarget) { continue }
      const kind = DIRECT_SCRIPT_EXTS[extname(scriptTarget).toLowerCase()]!
      const texts = raw.bodies.map((b) => b.text)
      const prog = (raw.words[0]?.text ?? '').replace(/^.*[\\/]/, '').toLowerCase()
      if (texts.length === 0 && PRINTERS.has(prog)) {
        texts.push(...raw.words.slice(1).map((w) => w.text))
      }
      for (const body of texts) {
        const res = inspectSourceByKind(kind, body, effectiveCwd, scope)
        if (res.status === 'sensitive') { return res.reason ?? 'sensitive_written_script' }
      }
    }
  }
  return null
}

function hasDiskSymlinkEscapeInCommand(commands: readonly ShellCommand[], cwd: string, scope: DirectReadScope): boolean {
  const allowed = allLookFolders(scope)
  for (const cmd of commands) {
    const args = fileArguments(cmd)
    const isCodeRunner = PY_RUNNER_RE.test(cmd.program) || JS_RUNNER_RE.test(cmd.program)
    const filtered: string[] = [...cmd.targets]
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!
      if (isCodeRunner && /^(?:-c|-e|--eval|-p|--print)$/.test(a)) { i += 1; continue }
      filtered.push(a)
    }
    for (const raw of filtered) {
      if (!raw || raw.startsWith('-') || /^\/[a-z]$/i.test(raw) || /[*?[\]$%]/.test(raw)) { continue }
      const resolved = pathInFolders(raw, cwd, allowed)
      if (!resolved) { continue }
      const root = findMatchedRootFolder(resolved, allowed)
      if (root && hasExistingDiskSymlinkEscape(root, resolved)) { return true }
    }
  }
  return false
}

/** Inspects all script files & inline code invoked by `command`, following 1 level of local imports. */
export function inspectCommandScripts(command: string, scope: DirectReadScope, cwd?: string): ScriptInspectionOutcome {
  if (!scope.launchDirectory) { return { status: 'clean', pins: [] } }
  const home = normPosixPath(scope.launchDirectory)
  const effectiveCwd = cwd
    ? normPosixPath(cwd.startsWith('/') || /^[a-z]:\//i.test(cwd.replaceAll('\\', '/')) ? cwd : posix.join(home, cwd))
    : home
  const trimmed = command.trim()
  const readings = commandReadings(trimmed)
  if (readings.length === 0) { return { status: 'sensitive', reason: 'unparseable_command', pins: [] } }
  const writtenSens = hasSensitiveChainedScriptWrite(trimmed, effectiveCwd, scope)
  if (writtenSens !== null) { return { status: 'sensitive', reason: writtenSens, pins: [] } }
  const allowedRead = allLookFolders(scope)
  const pins: OrdinaryWorkScriptPin[] = []
  const seenFiles = new Set<string>()
  let opaqueReason: string | null = null

  const inspectFile = (rawPath: string, fileCwd: string, kindHint: ScriptKind | undefined, depth: number): 'ok' | 'sensitive' | 'opaque' => {
    const resolved = pathInFolders(rawPath, fileCwd, allowedRead)
    if (!resolved || EMPLOYEE_IDENTITY_PATH_RE.test(resolved) || isProtectedDirectRead(resolved, scope)) { return 'sensitive' }
    const key = resolved.toLowerCase()
    if (seenFiles.has(key)) { return 'ok' }
    seenFiles.add(key)
    const matchedRoot = findMatchedRootFolder(resolved, allowedRead)
    if (!matchedRoot) { return 'sensitive' }
    const displayPath = resolved.toLowerCase().startsWith(`${home.toLowerCase()}/`) ? resolved.slice(home.length + 1) : resolved
    const readRes = readScriptFileNoFollowSync(matchedRoot, resolved, displayPath)
    if (readRes.kind === 'sensitive') { return 'sensitive' }
    if (readRes.kind === 'opaque') { opaqueReason ??= readRes.reason; return 'opaque' }
    pins.push({ absPath: readRes.absPath, displayPath: readRes.displayPath, sha256: readRes.sha256 })
    const kind = detectScriptKind(resolved, readRes.text, kindHint)
    const scriptDir = posix.dirname(resolved)
    const check = inspectSourceByKind(kind, readRes.text, scriptDir, scope)
    if (check.status === 'sensitive') { return 'sensitive' }
    if (check.status === 'opaque') { opaqueReason ??= check.reason ?? 'dynamic_import' }

    const follow = (specs: readonly string[], isRel: boolean): 'ok' | 'sensitive' => {
      for (const spec of specs) {
        const dirs = isRel || scriptDir === fileCwd ? [scriptDir] : [scriptDir, fileCwd]
        const cands = dirs.flatMap((dir) => resolveLocalImportCandidates(spec, dir, kind, isRel))
        if (isRel && cands.some((cand) => pathInFolders(cand, scriptDir, allowedRead) === null)) { return 'sensitive' }
        const existing = cands.find((cand) => {
          const inFolder = pathInFolders(cand, scriptDir, allowedRead)
          return Boolean(inFolder && existsSync(windowsFsPath(inFolder)))
        })
        if (!existing) { if (isRel) { opaqueReason ??= 'missing_relative_import' }; continue }
        if (depth >= 1) { opaqueReason ??= 'import_depth_exceeded'; continue }
        if (inspectFile(existing, scriptDir, kind, depth + 1) === 'sensitive') { return 'sensitive' }
      }
      return 'ok'
    }
    if (follow(check.relativeImports, true) === 'sensitive') { return 'sensitive' }
    if (follow(check.localImports, false) === 'sensitive') { return 'sensitive' }
    return 'ok'
  }

  for (const { commands } of readings) {
    const boundary = checkShellCommandsBoundary(commands, scope, effectiveCwd)
    if (boundary !== null) { return { status: 'sensitive', reason: boundary, pins } }
    if (hasDiskSymlinkEscapeInCommand(commands, effectiveCwd, scope)) { return { status: 'sensitive', reason: 'symlink_escape', pins } }
    const { scripts, inlineCode, hasDynamicTarget, sensitiveMod } = extractInvocations(commands, effectiveCwd, allowedRead)
    if (sensitiveMod) { return { status: 'sensitive', reason: `python_module:${sensitiveMod}`, pins } }
    if (hasDynamicTarget) { opaqueReason ??= 'dynamic_script_target' }
    for (const inline of inlineCode) {
      const res = inspectSourceByKind(inline.kind, inline.code, inline.cwd, scope)
      if (res.status === 'sensitive') { return { status: 'sensitive', reason: res.reason ?? 'sensitive_inline_code', pins } }
      if (res.status === 'opaque') { opaqueReason ??= res.reason ?? 'opaque_inline_code' }
      for (const spec of [...res.relativeImports, ...res.localImports]) {
        const isRel = res.relativeImports.includes(spec)
        const cands = resolveLocalImportCandidates(spec, inline.cwd, inline.kind, isRel)
        if (isRel && cands.some((cand) => pathInFolders(cand, inline.cwd, allowedRead) === null)) {
          return { status: 'sensitive', reason: 'escape_relative_import', pins }
        }
        const existing = cands.find((cand) => {
          const inFolder = pathInFolders(cand, inline.cwd, allowedRead)
          return Boolean(inFolder && existsSync(windowsFsPath(inFolder)))
        })
        if (existing) {
          if (inspectFile(existing, inline.cwd, inline.kind, 1) === 'sensitive') {
            return { status: 'sensitive', reason: 'sensitive_imported_script', pins }
          }
        } else if (isRel) { opaqueReason ??= 'missing_relative_import' }
      }
    }
    for (const inv of scripts) {
      if (inspectFile(inv.rawPath, inv.cwd, inv.kindHint, 0) === 'sensitive') {
        return { status: 'sensitive', reason: 'sensitive_script_content', pins }
      }
    }
  }
  return opaqueReason ? { status: 'opaque', reason: opaqueReason, pins } : { status: 'clean', pins }
}
