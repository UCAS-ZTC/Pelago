// Path-boundary, size/XXE, untrusted-label, and shell integration helpers for read-only Python scripts.
import { readFileSync } from 'node:fs'
import { posix, relative, resolve } from 'node:path'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  isDocxFilePath,
  isPdfFilePath,
  isPptxFilePath,
  isXlsxFilePath
} from '../pelago-grounding/pelago-document-source-parser'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { textFileRefusal } from './pelago-direct-bot-text-file'
import { MAX_DIRECT_READ_FILE_BYTES } from './pelago-direct-file-io'
import {
  verifyOrdinaryWorkScriptPins,
  type OrdinaryWorkScriptPin
} from './pelago-direct-script-inspect'
import { ghUntrustedSourceLabel } from './pelago-direct-gh-read'
import { verifyOwnCliJsonRedirectTarget } from './pelago-direct-own-cli-extras'
import { ownCliJsonRedirectToNewFile } from './pelago-direct-own-cli-read'
import { MAX_DIRECT_READ_IMAGE_RAW_BYTES } from './pelago-direct-image-output'
import { pathInFolders } from './pelago-direct-path-in-folders'
import { resolveSandboxedDirPath, resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import {
  type DirectReadScope,
  isProtectedDirectRead,
  pathMatchesAllowedFile,
  readableFolders
} from './pelago-direct-plain-read'
import { publicWebShellUntrustedSourceLabel } from './pelago-direct-public-web-shell'
import { isPureCalculation } from './pelago-direct-pure-calculation'
import type { PythonScriptOpenTarget } from './pelago-direct-python-calls'
import { inspectReadOnlyPythonSource } from './pelago-direct-python-check'
import { extractPythonCommand, type PythonKnownShell } from './pelago-direct-python-extract'
import {
  hasUncontrolledPythonEnv,
  isSafeZipArchiveSync,
  isShadowedPythonFolder,
  isSymlinkFreeInsideRootSync,
  isWindowsPythonBatShim,
  stripUntrustedPythonEnv
} from './pelago-direct-python-zip-check'
import { resolveReadUntrustedLabel } from './pelago-direct-read-doc'
import { hasSensitiveExternalRelativePath } from './pelago-direct-readonly-allowlist'

export { stripUntrustedPythonEnv }

export type ReadOnlyPythonCommandScope = DirectReadScope & {
  cwd?: string
  platform?: NodeJS.Platform
  extraShadowNames?: readonly string[]
  knownShell?: PythonKnownShell
  env?: Readonly<Record<string, string | undefined>>
}

const externalOutputLabel = (command: string): string | undefined =>
  ghUntrustedSourceLabel(command) ?? publicWebShellUntrustedSourceLabel(command)

const IDENTITY_FILE_RE = /(?:^|[\\/])(?:bot\.json|(?:soul|agents|claude)\.md)(?:[. ]*)$/i
const XML_ENTITY_RE = /<!(?:DOCTYPE|ENTITY)\b/i

export function allAllowedReadFolders(scope: DirectReadScope): string[] {
  if (scope.actsForOwner !== true || !scope.launchDirectory) { return [] }
  return [...new Set([scope.launchDirectory, ...readableFolders(scope), ...(scope.readonlyAllowedDirs ?? [])])]
}

export function findMatchedRoot(resolvedPosix: string, folders: readonly string[]): string | null {
  const lower = resolvedPosix.toLowerCase()
  for (const folder of folders) {
    const norm = posix.normalize(folder.trim().replaceAll('\\', '/')).replace(/\/+$/, '').toLowerCase()
    if (norm && (lower === norm || lower.startsWith(`${norm}/`))) { return folder }
  }
  return null
}

function resolveLogicalTarget(
  target: PythonScriptOpenTarget,
  effectiveCwd: string,
  allowedFolders: readonly string[],
  scope: DirectReadScope
): { resolvedPosix: string; matchedRoot: string } | null {
  const inFolders = pathInFolders(target.path, effectiveCwd, allowedFolders)
  // A single file the owner named stands alone: nothing beside it is open.
  const namedFile = inFolders ? null : pathMatchesAllowedFile(target.path, scope)
  const resolvedPosix = inFolders ?? namedFile
  const matchedRoot = inFolders
    ? findMatchedRoot(inFolders, allowedFolders)
    : namedFile && target.kind !== 'listdir'
      ? posix.dirname(namedFile.replaceAll('\\', '/'))
      : null
  if (!resolvedPosix || !matchedRoot) { return null }
  const relFromRoot = relative(resolve(windowsFsPath(matchedRoot)), resolve(windowsFsPath(resolvedPosix)))
  const isGrantedDirItself =
    (target.kind === 'listdir' || target.kind === 'stat') && (relFromRoot === '' || relFromRoot === '.')
  if (!isGrantedDirItself && (IDENTITY_FILE_RE.test(resolvedPosix) || isProtectedDirectRead(resolvedPosix, scope))) {
    return null
  }
  if (matchedRoot !== scope.launchDirectory && relFromRoot !== '' && hasSensitiveExternalRelativePath(relFromRoot)) {
    return null
  }
  return { resolvedPosix, matchedRoot }
}

export function checkReadOnlyPythonTargetSync(
  target: PythonScriptOpenTarget,
  effectiveCwd: string,
  allowedFolders: readonly string[],
  scope: ReadOnlyPythonCommandScope,
  usesXml: boolean
): string | null {
  const logical = resolveLogicalTarget(target, effectiveCwd, allowedFolders, scope)
  if (!logical) { return null }
  const { resolvedPosix, matchedRoot } = logical
  const fsCheck = isSymlinkFreeInsideRootSync(matchedRoot, resolvedPosix)
  if (!fsCheck.ok) { return null }
  const st = fsCheck.stat
  if (!st) { return resolvedPosix }
  if (target.kind === 'listdir') { return st.isDirectory() ? resolvedPosix : null }
  if (st.isDirectory()) { return target.kind === 'stat' ? resolvedPosix : null }
  if (!st.isFile()) { return null }
  const sizeBytes = Number(st.size)
  if (target.kind === 'read' || target.kind === 'xml') {
    if (sizeBytes > MAX_DIRECT_READ_FILE_BYTES) { return null }
    if (target.kind === 'xml' && XML_ENTITY_RE.test(readFileSync(windowsFsPath(resolvedPosix), 'utf8'))) {
      return null
    }
  } else if (target.kind === 'image') {
    if (sizeBytes > MAX_DIRECT_READ_IMAGE_RAW_BYTES) { return null }
  } else if (target.kind === 'zip' && !isSafeZipArchiveSync(resolvedPosix, sizeBytes, usesXml)) {
    return null
  }
  return resolvedPosix
}

/** Validates a read-only Python shell command end-to-end; returns resolved opened paths or null. */
export function readOnlyPythonCommandOpens(
  command: string,
  scope: ReadOnlyPythonCommandScope
): string[] | null {
  if (scope.actsForOwner !== true || !scope.launchDirectory) { return null }
  const platform = scope.platform ?? process.platform
  const env = scope.env ?? process.env
  if (hasUncontrolledPythonEnv(env)) { return null }
  const extracted = extractPythonCommand(command, { platform, knownShell: scope.knownShell })
  if (!extracted) { return null }
  if (
    platform === 'win32' &&
    (extracted.hasCmdMetachar || extracted.hasInnerDoubleQuote) &&
    isWindowsPythonBatShim(extracted.binary, env)
  ) {
    return null
  }
  const analyzed = inspectReadOnlyPythonSource(extracted.code)
  if (!analyzed) { return null }

  const allowedFolders = allAllowedReadFolders(scope)
  const effectiveCwd = pathInFolders(scope.cwd ?? '.', scope.launchDirectory, allowedFolders)
  const cwdRoot = effectiveCwd ? findMatchedRoot(effectiveCwd, allowedFolders) : null
  if (!effectiveCwd || !cwdRoot || !isSymlinkFreeInsideRootSync(cwdRoot, effectiveCwd).ok) { return null }
  if (isShadowedPythonFolder(windowsFsPath(effectiveCwd), analyzed.hasImport, scope.extraShadowNames)) { return null }

  const opens: string[] = []
  for (const target of analyzed.targets) {
    const okPath = checkReadOnlyPythonTargetSync(target, effectiveCwd, allowedFolders, scope, analyzed.usesXml)
    if (okPath === null) { return null }
    if (!opens.includes(okPath)) { opens.push(okPath) }
  }
  return opens
}

/** Combined pure-calculation or read-only Python script check for Pelago Direct policy/governance gates. */
export function isFreeCalcOrReadOnlyPython(
  command: string,
  scope: ReadOnlyPythonCommandScope
): boolean {
  return (
    isPureCalculation(command, scope.launchDirectory, scope.cwd, scope.extraShadowNames) ||
    readOnlyPythonCommandOpens(command, scope) !== null
  )
}

/** Async Pelago Direct pre-exec sandbox verification & `read_file`-equivalent untrusted content labeling. */
export async function verifyAndLabelReadOnlyPythonCommand(
  command: string,
  ctx: DirectReadScope & {
    launchDirectory: string
    cwd?: string
    readonlyAllowedFiles?: readonly string[]
    platform?: NodeJS.Platform
    baseEnv?: Readonly<Record<string, string | undefined>>
  }
): Promise<{ isReadOnlyPython: boolean; refusal?: string; untrustedSourceLabel?: string }> {
  if (ctx.actsForOwner !== true || !ctx.launchDirectory) { return { isReadOnlyPython: false } }
  const extracted = extractPythonCommand(command, { platform: ctx.platform ?? process.platform })
  const analyzed = extracted ? inspectReadOnlyPythonSource(extracted.code) : null
  if (!analyzed) { return { isReadOnlyPython: false } }
  const allowedFolders = allAllowedReadFolders(ctx)
  const effectiveCwd = pathInFolders(ctx.cwd ?? '.', ctx.launchDirectory, allowedFolders)
  if (!effectiveCwd) { return { isReadOnlyPython: false } }
  const logicalOpens: { path: string; kind: PythonScriptOpenTarget['kind'] }[] = []
  for (const target of analyzed.targets) {
    const logical = resolveLogicalTarget(target, effectiveCwd, allowedFolders, ctx)
    if (!logical) { return { isReadOnlyPython: false } }
    logicalOpens.push({ path: logical.resolvedPosix, kind: target.kind })
  }
  const untrustedDisplays: string[] = []
  const readOpts = {
    readonlyAllowedDirs: [
      ...(ctx.readonlyAllowedDirs ?? []),
      ...(ctx.subordinateHomes ?? []),
      ...(ctx.sessionTempDirs ?? [])
    ],
    subordinateHomes: ctx.subordinateHomes,
    readonlyAllowedFiles: ctx.readonlyAllowedFiles,
    writableAllowedDirs: ctx.writableAllowedDirs,
    actsForOwner: ctx.actsForOwner
  }
  for (const target of logicalOpens) {
    try {
      const resolved = await resolveSandboxedReadPath(ctx.launchDirectory, target.path, readOpts)
      const isRichDoc =
        isPdfFilePath(resolved.targetPath) || isDocxFilePath(resolved.targetPath) ||
        isXlsxFilePath(resolved.targetPath) || isPptxFilePath(resolved.targetPath)
      const label = resolveReadUntrustedLabel(
        resolved.displayPath, resolved.targetPath, isRichDoc, resolved.isExternalReadonly === true
      )
      if (label && !untrustedDisplays.includes(resolved.displayPath)) { untrustedDisplays.push(resolved.displayPath) }
    } catch (error) {
      if (isENOENT(error)) { continue }
      try {
        await resolveSandboxedDirPath(ctx.launchDirectory, target.path, readOpts)
      } catch {
        return {
          isReadOnlyPython: true,
          refusal: `Nothing was run. ${error instanceof Error ? error.message : 'This file cannot be read.'}`
        }
      }
    }
  }
  const untrustedSourceLabel =
    untrustedDisplays.length > 0 ? `Untrusted document content (${untrustedDisplays.join(', ')})` : undefined
  return { isReadOnlyPython: true, ...(untrustedSourceLabel ? { untrustedSourceLabel } : {}) }
}

/** Combined Pelago Direct pre-exec refusal + untrusted label helper for `run_shell`. */
export async function precheckDirectRunShell(
  command: string,
  ctx: DirectReadScope & {
    launchDirectory: string
    isBotHomeSession?: boolean
    isBotSession?: boolean
    isStructuredWorkerSession?: boolean
    readonlyAllowedFiles?: readonly string[]
    platform?: NodeJS.Platform
    baseEnv?: Readonly<Record<string, string | undefined>>
    scriptPins?: readonly OrdinaryWorkScriptPin[]
  },
  cwd?: string
): Promise<{ refusal?: string; untrustedSourceLabel?: string }> {
  const textRefusal = await textFileRefusal(command, ctx, cwd)
  if (textRefusal) { return { refusal: textRefusal } }
  const jsonRedirect = ownCliJsonRedirectToNewFile(command, cwd, {
    ...ctx,
    governancePolicy: 'balanced'
  })
  if (jsonRedirect) {
    const redirectRefusal = await verifyOwnCliJsonRedirectTarget(
      jsonRedirect.writePath,
      ctx.launchDirectory
    )
    if (redirectRefusal) { return { refusal: redirectRefusal } }
  }
  if (ctx.scriptPins && ctx.scriptPins.length > 0) {
    const pinRefusal = await verifyOrdinaryWorkScriptPins(ctx.scriptPins, ctx)
    if (pinRefusal) { return { refusal: pinRefusal } }
  }
  const py = await verifyAndLabelReadOnlyPythonCommand(command, { ...ctx, cwd })
  if (py.refusal) { return { refusal: py.refusal } }
  const label = externalOutputLabel(command) ?? py.untrustedSourceLabel
  return label ? { untrustedSourceLabel: label } : {}
}

/** Synchronous fallback untrusted label for promoted background `run_shell` jobs. */
export function defaultReadOnlyPythonUntrustedLabel(
  command: string,
  scope: ReadOnlyPythonCommandScope
): string | undefined {
  const opens = readOnlyPythonCommandOpens(command, scope)
  if (!opens || opens.length === 0 || !scope.launchDirectory) { return undefined }
  const homeNorm = posix.normalize(scope.launchDirectory.trim().replaceAll('\\', '/')).replace(/\/+$/, '').toLowerCase()
  const untrusted: string[] = []
  for (const p of opens) {
    const isExt = !(p.toLowerCase() === homeNorm || p.toLowerCase().startsWith(`${homeNorm}/`))
    const isRich = isPdfFilePath(p) || isDocxFilePath(p) || isXlsxFilePath(p) || isPptxFilePath(p)
    const display = isExt ? p : p.slice(homeNorm.length + 1)
    if (resolveReadUntrustedLabel(display, p, isRich, isExt) && !untrusted.includes(display)) {
      untrusted.push(display)
    }
  }
  return untrusted.length > 0 ? `Untrusted document content (${untrusted.join(', ')})` : undefined
}

/** Combined default untrusted label for `run_shell` (`gh` or read-only Python external/rich files). */
export function shellDefaultUntrustedLabel(
  command: string,
  scope: ReadOnlyPythonCommandScope
): string | undefined {
  return externalOutputLabel(command) ?? defaultReadOnlyPythonUntrustedLabel(command, scope)
}
