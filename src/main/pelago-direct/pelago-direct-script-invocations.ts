// Command invocation extraction, runner unwrapping, cwd tracking, chained-write body scan, and symlink escape check.
import { existsSync, lstatSync } from 'node:fs'
import { extname, posix } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { fileArguments, PRINTERS } from './pelago-direct-command-data'
import { type ShellCommand, startedProgram } from './pelago-direct-command-words'
import { type DirectReadScope, allLookFolders } from './pelago-direct-plain-read'
import { PURE_PYTHON_STDLIB_CLI_MODULES } from './pelago-direct-program-classes'
import {
  findMatchedRootFolder,
  inspectShellScriptContent,
  normPosixPath
} from './pelago-direct-script-boundary'
import {
  inspectJsSourceContent,
  inspectPythonSourceContent,
  PYTHON_SENSITIVE_MODULES
} from './pelago-direct-script-content-rules'
import {
  DIRECT_SCRIPT_EXTS,
  hasExistingDiskSymlinkEscape,
  resolveContainedPath,
  type ScriptKind
} from './pelago-direct-script-io'
import { readShell, type ShellEscape } from './pelago-direct-shell-reader'

export type ScriptInvocation = { rawPath: string; cwd: string; kindHint?: ScriptKind }
export type InlineInvocation = { kind: 'python' | 'js'; code: string; cwd: string }
export type ExtractedInvocations = {
  scripts: ScriptInvocation[]
  inlineCode: InlineInvocation[]
  opaque?: string
  sensitive?: string
}

export const CD_PROGS = new Set(['cd', 'chdir', 'pushd', 'sl', 'set-location', 'push-location'])
export const POP_PROGS = new Set(['popd', 'pop-location'])
export const SYSTEM_BIN_PATH_RE =
  /^(?:[\\/](?:usr|bin|sbin|opt|lib|etc|System|nix)|[a-z]:[\\/](?:windows|program files(?: \(x86\))?|programdata)[\\/])/i

const PY_RUNNER_RE = /^(?:python[\d.]*|py)$/
const JS_RUNNER_RE = /^(?:node|deno|bun|tsx|ts-node)$/
const PS_RUNNER_RE = /^(?:powershell|pwsh)$/
const SH_RUNNER_RE = /^(?:sh|bash|zsh|dash|ksh|fish)$/
const PIP_PURE_SUBS = new Set(['list', 'freeze', 'show', 'check', '--version', '-v', '--help', '-h'])
const LOCAL_BINARY_EXT_RE = /\.(?:exe|com|bin|out|appimage)$/i
const PY_VAL_FLAGS = new Set(['-W', '-X', '--check-hash-based-pycs'])
const JS_PRELOAD_FLAGS = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader'])
const JS_VAL_FLAGS = new Set(['--env-file', '--conditions', '-C', '--inspect', '--inspect-brk', '--max-old-space-size', '--tsconfig'])
const PS_VAL_FLAGS = new Set(['-executionpolicy', '-ep', '-windowstyle', '-w', '-outputformat', '-of', '-inputformat', '-if', '-version', '-v', '-workingdirectory', '-wd'])

export function inspectSourceByKind(kind: ScriptKind, text: string, cwd: string, scope: DirectReadScope) {
  if (kind === 'python') { return inspectPythonSourceContent(text, cwd, scope) }
  if (kind === 'js') { return inspectJsSourceContent(text, cwd, scope) }
  return inspectShellScriptContent(text, cwd, scope, kind === 'powershell')
}

export function advanceCwd(cmd: ShellCommand, curCwd: string, home: string, stack: string[]): string {
  if (POP_PROGS.has(cmd.program)) { return stack.pop() ?? home }
  if (!CD_PROGS.has(cmd.program)) { return curCwd }
  const target = cmd.args.find((a) => !/^(?:-\w+|\/d)$/i.test(a))
  if (target && !/^[~%]|\$/.test(target)) {
    stack.push(curCwd)
    return normPosixPath(
      target.startsWith('/') || /^[a-z]:\//i.test(target.replaceAll('\\', '/'))
        ? target
        : posix.join(curCwd, target)
    )
  }
  return curCwd
}

function unwrapRunner(cmd: ShellCommand): { program: string; rawProgram: string; args: readonly string[] } {
  const rawProgram = startedProgram(cmd)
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

export function extractCommandInvocation(
  cmd: ShellCommand,
  curCwd: string,
  allowedRead: readonly string[],
  out: ExtractedInvocations
): void {
  const push = (rawPath: string, kindHint?: ScriptKind) => {
    if (!rawPath || rawPath === '-') { return }
    if (/[$%]/.test(rawPath)) { out.opaque ??= 'dynamic_script_target'; return }
    out.scripts.push({ rawPath, cwd: curCwd, kindHint })
  }
  const { program, rawProgram, args } = unwrapRunner(cmd)
  if (PY_RUNNER_RE.test(program)) {
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!
      if (a === '-c' && args[i + 1] !== undefined) {
        out.inlineCode.push({ kind: 'python', code: args[i + 1]!, cwd: curCwd })
        return
      }
      if (a === '-m' && args[i + 1]) {
        const mod = args[i + 1]!
        const rootMod = mod.split('.')[0]!
        if (PYTHON_SENSITIVE_MODULES.has(rootMod) || (rootMod === 'urllib' && mod !== 'urllib.parse')) {
          out.sensitive = `python_module:${mod}`
          return
        }
        if (PURE_PYTHON_STDLIB_CLI_MODULES.has(mod) || PURE_PYTHON_STDLIB_CLI_MODULES.has(rootMod)) { return }
        if (mod === 'pip') {
          const sub = (args.slice(i + 2).find((x) => !x.startsWith('-')) ?? args[i + 2] ?? '').toLowerCase()
          if (!PIP_PURE_SUBS.has(sub)) { out.opaque ??= 'python_module:pip' }
          return
        }
        const rel = mod.replaceAll('.', '/')
        const localHit = [`${rel}.py`, `${rel}/__main__.py`, `${rel}/__init__.py`].find((cand) => {
          const p = resolveContainedPath(cand, curCwd, allowedRead)
          return Boolean(p && existsSync(windowsFsPath(p)))
        })
        if (localHit) { push(localHit, 'python') } else { out.opaque ??= `python_module:${mod}` }
        return
      }
      if (PY_VAL_FLAGS.has(a)) { i += 1; continue }
      if (a.startsWith('-')) { continue }
      push(a, 'python')
      return
    }
    return
  }
  if (JS_RUNNER_RE.test(program)) {
    let i = (program === 'deno' || program === 'bun') && args[0] === 'run' ? 1 : 0
    for (; i < args.length; i += 1) {
      const a = args[i]!
      if ((a === '-e' || a === '--eval' || a === '-p' || a === '--print') && args[i + 1] !== undefined) {
        out.inlineCode.push({ kind: 'js', code: args[i + 1]!, cwd: curCwd })
        return
      }
      if (JS_PRELOAD_FLAGS.has(a) && args[i + 1]) { push(args[i + 1]!, 'js'); i += 1; continue }
      if (JS_VAL_FLAGS.has(a)) { i += 1; continue }
      if (a.startsWith('-')) { continue }
      if (program !== 'bun' || /[.\\/]/.test(a)) { push(a, 'js') }
      return
    }
    return
  }
  if (PS_RUNNER_RE.test(program)) {
    for (let i = 0; i < args.length; i += 1) {
      const low = args[i]!.toLowerCase()
      if (/^-(?:f|fi|fil|file)$/.test(low) && args[i + 1]) { push(args[i + 1]!, 'powershell'); return }
      if (/^-(?:f|fi|fil|file):(.+)$/.test(low)) { push(args[i]!.slice(args[i]!.indexOf(':') + 1), 'powershell'); return }
      if (/^-(?:c|co|com|comm|comma|comman|command)$/.test(low)) { return }
      if (PS_VAL_FLAGS.has(low)) { i += 1; continue }
      if (!low.startsWith('-') && /\.ps1$/i.test(args[i]!)) { push(args[i]!, 'powershell'); return }
    }
    return
  }
  if (SH_RUNNER_RE.test(program)) {
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!
      if (/^-[a-z]*c$/i.test(a)) { return }
      if (a === '-o' || a === '+o') { i += 1; continue }
      if (a.startsWith('-') || a.startsWith('+')) { continue }
      push(a, 'shell')
      return
    }
    return
  }
  if (program === 'source' || program === '.') { if (args[0]) { push(args[0], 'shell') }; return }
  if (program === 'cmd') {
    const cIdx = args.findIndex((a) => /^\/[ck]$/i.test(a))
    const next = cIdx !== -1 ? args[cIdx + 1] : undefined
    if (next && /\.(?:bat|cmd)$/i.test(next)) { push(next, 'shell') }
    return
  }
  if (program === 'perl' || program === 'ruby' || program === 'php') {
    const hasInline = args.some((a) => /^-(?:e|E|r)$/.test(a))
    const first = hasInline ? undefined : args.find((a) => !a.startsWith('-'))
    if (first) { push(first, 'shell') }
    return
  }
  const ext = extname(rawProgram).toLowerCase()
  const hasSep = /[\\/]/.test(rawProgram)
  const isLocalBin = LOCAL_BINARY_EXT_RE.test(rawProgram) && (() => {
    const p = resolveContainedPath(rawProgram, curCwd, allowedRead)
    return Boolean(p && existsSync(windowsFsPath(p)))
  })()
  if ((hasSep || Boolean(DIRECT_SCRIPT_EXTS[ext]) || isLocalBin) && !SYSTEM_BIN_PATH_RE.test(rawProgram)) {
    if (hasSep && !DIRECT_SCRIPT_EXTS[ext] && !isLocalBin) {
      const p = resolveContainedPath(rawProgram, curCwd, allowedRead)
      const root = p ? findMatchedRootFolder(p, allowedRead) : null
      if (p && root && !hasExistingDiskSymlinkEscape(root, p)) {
        try {
          const st = lstatSync(windowsFsPath(p))
          if (!st.isSymbolicLink() && st.isDirectory()) {
            return
          }
        } catch {
          // Fall through so inspectFile handles missing or unreadable targets conservatively.
        }
      }
    }
    push(rawProgram, DIRECT_SCRIPT_EXTS[ext])
  }
}

/** Catches write-then-run / stdlib-shadowing chains whose heredoc bodies were stripped as plain file data by `contentOf`. */
export function hasSensitiveChainedScriptWrite(command: string, effectiveCwd: string, scope: DirectReadScope): string | null {
  const escapes: ShellEscape[] = /[\\\x60^]/.test(command) ? ['\\', '\x60'] : ['\\']
  for (const escape of escapes) {
    const { commands: raws, complete } = readShell(command, escape)
    if (!complete || raws.length <= 1) { continue }
    for (const raw of raws) {
      const scriptTarget = [...raw.targets, ...raw.words.map((w) => w.text)].find((w) => Boolean(DIRECT_SCRIPT_EXTS[extname(w).toLowerCase()]))
      if (!scriptTarget) { continue }
      const kind = DIRECT_SCRIPT_EXTS[extname(scriptTarget).toLowerCase()]!
      const texts = raw.bodies.map((b) => b.text)
      const prog = (raw.words[0]?.text ?? '').replace(/^.*[\\/]/, '').toLowerCase()
      if (texts.length === 0 && PRINTERS.has(prog)) { texts.push(...raw.words.slice(1).map((w) => w.text)) }
      for (const body of texts) {
        const res = inspectSourceByKind(kind, body, effectiveCwd, scope)
        if (res.status === 'sensitive') { return res.reason ?? 'sensitive_written_script' }
      }
    }
  }
  return null
}

export function hasDiskSymlinkEscapeInCommand(
  commands: readonly ShellCommand[],
  initialCwd: string,
  home: string,
  scope: DirectReadScope
): boolean {
  const allowed = allLookFolders(scope)
  let curCwd = initialCwd
  const stack: string[] = []
  for (const cmd of commands) {
    if (CD_PROGS.has(cmd.program) || POP_PROGS.has(cmd.program)) { curCwd = advanceCwd(cmd, curCwd, home, stack); continue }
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
      const resolved = resolveContainedPath(raw, curCwd, allowed)
      if (!resolved) { continue }
      const root = findMatchedRootFolder(resolved, allowed)
      if (root && hasExistingDiskSymlinkEscape(root, resolved)) { return true }
    }
  }
  return false
}
