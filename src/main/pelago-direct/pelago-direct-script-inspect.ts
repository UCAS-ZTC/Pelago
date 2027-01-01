// Script-file inspection, 3-class program classification, package.json/Makefile checks, and 1-level local import traversal.
import { existsSync } from 'node:fs'
import { extname, posix } from 'node:path'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { commandReadings, type CommandReading, startedProgram } from './pelago-direct-command-words'
import { type DirectReadScope, allLookFolders, isProtectedDirectRead } from './pelago-direct-plain-read'
import { classifyProgramForOrdinaryWork } from './pelago-direct-program-classes'
import {
  inspectMakeOrJustRunner,
  inspectPackageJsonRunner,
  type ProjectRunnerHelpers
} from './pelago-direct-project-runners'
import {
  checkShellCommandsBoundary,
  EMPLOYEE_IDENTITY_PATH_RE,
  findMatchedRootFolder,
  normPosixPath,
  writableScopeFolders
} from './pelago-direct-script-boundary'
import {
  advanceCwd,
  CD_PROGS,
  extractCommandInvocation,
  hasDiskSymlinkEscapeInCommand,
  hasSensitiveChainedScriptWrite,
  inspectSourceByKind,
  POP_PROGS,
  SYSTEM_BIN_PATH_RE,
  type ExtractedInvocations,
  type InlineInvocation
} from './pelago-direct-script-invocations'
import {
  DIRECT_SCRIPT_EXTS,
  MAX_ORDINARY_SCRIPT_BYTES,
  detectScriptKind,
  readScriptFileNoFollowSync,
  resolveContainedPath,
  resolveLocalImportCandidates,
  verifyOrdinaryWorkScriptPins,
  type OrdinaryWorkScriptPin,
  type ScriptKind,
  type SyncScriptReadResult
} from './pelago-direct-script-io'

export { MAX_ORDINARY_SCRIPT_BYTES, verifyOrdinaryWorkScriptPins, writableScopeFolders, type OrdinaryWorkScriptPin }

/** Scripts that start each other in a longer row are not followed any further. */
const MAX_RUNNER_DEPTH = 4

export type ScriptInspectionOutcome =
  | { status: 'clean'; pins: OrdinaryWorkScriptPin[] }
  | { status: 'sensitive'; reason: string; pins: OrdinaryWorkScriptPin[] }
  | { status: 'opaque'; reason: string; pins: OrdinaryWorkScriptPin[] }

/** Inspects all commands, scripts, inline code, package.json/Makefile targets, and 1-level local imports. */
export function inspectCommandScripts(
  command: string,
  scope: DirectReadScope,
  cwd?: string,
  preParsedReadings?: readonly CommandReading[]
): ScriptInspectionOutcome {
  if (!scope.launchDirectory) { return { status: 'clean', pins: [] } }
  const home = normPosixPath(scope.launchDirectory)
  const effectiveCwd = cwd
    ? normPosixPath(cwd.startsWith('/') || /^[a-z]:\//i.test(cwd.replaceAll('\\', '/')) ? cwd : posix.join(home, cwd))
    : home
  const trimmed = command.trim()
  const readings = preParsedReadings ?? commandReadings(trimmed)
  if (readings.length === 0) { return { status: 'sensitive', reason: 'unparseable_command', pins: [] } }
  const writtenSens = hasSensitiveChainedScriptWrite(trimmed, effectiveCwd, scope)
  if (writtenSens !== null) { return { status: 'sensitive', reason: writtenSens, pins: [] } }
  const allowedRead = allLookFolders(scope)
  const pins: OrdinaryWorkScriptPin[] = []
  const seenFiles = new Set<string>()
  const readCache = new Map<string, SyncScriptReadResult>()
  let opaqueReason: string | null = null

  const inspectFile = (rawPath: string, fileCwd: string, kindHint: ScriptKind | undefined, depth: number): 'ok' | 'sensitive' | 'opaque' => {
    const resolved = resolveContainedPath(rawPath, fileCwd, allowedRead)
    if (!resolved || EMPLOYEE_IDENTITY_PATH_RE.test(resolved) || isProtectedDirectRead(resolved, scope)) { return 'sensitive' }
    const key = resolved.toLowerCase()
    if (seenFiles.has(key)) { return 'ok' }
    seenFiles.add(key)
    const matchedRoot = findMatchedRootFolder(resolved, allowedRead)
    if (!matchedRoot) { return 'sensitive' }
    const displayPath = resolved.toLowerCase().startsWith(`${home.toLowerCase()}/`) ? resolved.slice(home.length + 1) : resolved
    const readRes = readScriptFileNoFollowSync(matchedRoot, resolved, displayPath, readCache)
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
        if (isRel && cands.some((cand) => resolveContainedPath(cand, scriptDir, allowedRead) === null)) { return 'sensitive' }
        const existing = cands.find((cand) => {
          const inFolder = resolveContainedPath(cand, scriptDir, allowedRead)
          return Boolean(inFolder && existsSync(windowsFsPath(inFolder)))
        })
        if (!existing) { if (isRel) { opaqueReason ??= 'missing_relative_import' }; continue }
        if (depth >= 1) { opaqueReason ??= 'import_depth_exceeded'; continue }
        if (inspectFile(existing, scriptDir, kind, depth + 1) === 'sensitive') { return 'sensitive' }
      }
      return 'ok'
    }
    return follow(check.relativeImports, true) === 'sensitive' || follow(check.localImports, false) === 'sensitive' ? 'sensitive' : 'ok'
  }

  const inspectInline = (inline: InlineInvocation): 'ok' | 'sensitive' => {
    const res = inspectSourceByKind(inline.kind, inline.code, inline.cwd, scope)
    if (res.status === 'sensitive') { return 'sensitive' }
    if (res.status === 'opaque') { opaqueReason ??= res.reason ?? 'opaque_inline_code' }
    for (const spec of [...res.relativeImports, ...res.localImports]) {
      const isRel = res.relativeImports.includes(spec)
      const cands = resolveLocalImportCandidates(spec, inline.cwd, inline.kind, isRel)
      if (isRel && cands.some((cand) => resolveContainedPath(cand, inline.cwd, allowedRead) === null)) { return 'sensitive' }
      const existing = cands.find((cand) => {
        const inFolder = resolveContainedPath(cand, inline.cwd, allowedRead)
        return Boolean(inFolder && existsSync(windowsFsPath(inFolder)))
      })
      if (existing) {
        if (inspectFile(existing, inline.cwd, inline.kind, 1) === 'sensitive') { return 'sensitive' }
      } else if (isRel) { opaqueReason ??= 'missing_relative_import' }
    }
    return 'ok'
  }

  let runnerDepth = 0
  const runnerHelpers: ProjectRunnerHelpers = {
    home,
    pins,
    seenFiles,
    readCache,
    inspectShellLine: (line, lineCwd) => {
      for (const { commands: subCmds } of commandReadings(line.trim())) {
        let subCwd = lineCwd
        const subStack: string[] = []
        for (const subCmd of subCmds) {
          if (CD_PROGS.has(subCmd.program) || POP_PROGS.has(subCmd.program)) {
            subCwd = advanceCwd(subCmd, subCwd, home, subStack)
            continue
          }
          const subCls = classifyProgramForOrdinaryWork(subCmd, scope, subCwd)
          if (subCls === 'sensitive') { return 'sensitive' }
          if (subCls === 'package_runner' || subCls === 'make_runner') {
            // `ship: npm run build && npm run up`: what a project's script starts is part of it.
            if (runnerDepth >= MAX_RUNNER_DEPTH) { return 'sensitive' }
            runnerDepth += 1
            const inspect = subCls === 'package_runner' ? inspectPackageJsonRunner : inspectMakeOrJustRunner
            const verdict = inspect(subCmd, subCwd, scope, runnerHelpers)
            runnerDepth -= 1
            if (verdict === 'sensitive') { return 'sensitive' }
            continue
          }
          const subOut: ExtractedInvocations = { scripts: [], inlineCode: [] }
          extractCommandInvocation(subCmd, subCwd, allowedRead, subOut)
          if (subOut.sensitive) { return 'sensitive' }
          if (subOut.inlineCode.some((inl) => inspectInline(inl) === 'sensitive')) { return 'sensitive' }
          if (subOut.scripts.some((inv) => inspectFile(inv.rawPath, inv.cwd, inv.kindHint, 0) === 'sensitive')) { return 'sensitive' }
        }
      }
      return 'ok'
    }
  }

  for (const { commands } of readings) {
    const boundary = checkShellCommandsBoundary(commands, scope, effectiveCwd)
    if (boundary !== null) { return { status: 'sensitive', reason: boundary, pins } }
    if (hasDiskSymlinkEscapeInCommand(commands, effectiveCwd, home, scope)) { return { status: 'sensitive', reason: 'symlink_escape', pins } }
    let curCwd = effectiveCwd
    const stack: string[] = []
    const extracted: ExtractedInvocations = { scripts: [], inlineCode: [] }
    for (const cmd of commands) {
      if (CD_PROGS.has(cmd.program) || POP_PROGS.has(cmd.program)) { curCwd = advanceCwd(cmd, curCwd, home, stack); continue }
      const rawProgram = startedProgram(cmd)
      const isDirectTextScript = Boolean(DIRECT_SCRIPT_EXTS[extname(rawProgram).toLowerCase()]) && !SYSTEM_BIN_PATH_RE.test(rawProgram)
      const cls = isDirectTextScript ? 'inspectable' : classifyProgramForOrdinaryWork(cmd, scope, curCwd)
      if (cls === 'sensitive') { return { status: 'sensitive', reason: `sensitive_program:${cmd.program}`, pins } }
      if (cls === 'package_runner') {
        if (inspectPackageJsonRunner(cmd, curCwd, scope, runnerHelpers) === 'sensitive') {
          return { status: 'sensitive', reason: 'sensitive_package_script', pins }
        }
        opaqueReason ??= `project_runner:${cmd.program}`
        continue
      }
      if (cls === 'make_runner') {
        if (inspectMakeOrJustRunner(cmd, curCwd, scope, runnerHelpers) === 'sensitive') {
          return { status: 'sensitive', reason: 'sensitive_make_recipe', pins }
        }
        opaqueReason ??= `make_runner:${cmd.program}`
        continue
      }
      if (cls === 'opaque') { opaqueReason ??= `opaque_program:${cmd.program}` }
      extractCommandInvocation(cmd, curCwd, allowedRead, extracted)
      if (extracted.sensitive) { return { status: 'sensitive', reason: extracted.sensitive, pins } }
    }
    if (extracted.opaque) { opaqueReason ??= extracted.opaque }
    if (extracted.inlineCode.some((inl) => inspectInline(inl) === 'sensitive')) { return { status: 'sensitive', reason: 'sensitive_inline_code', pins } }
    if (extracted.scripts.some((inv) => inspectFile(inv.rawPath, inv.cwd, inv.kindHint, 0) === 'sensitive')) { return { status: 'sensitive', reason: 'sensitive_script_content', pins } }
  }
  return opaqueReason ? { status: 'opaque', reason: opaqueReason, pins } : { status: 'clean', pins }
}
