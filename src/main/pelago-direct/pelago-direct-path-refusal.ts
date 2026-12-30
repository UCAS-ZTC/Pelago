// Shared allowed-folder refusal wording for Pelago Direct file tools and employee-tool CLI commands.
import { posix } from 'node:path'
import { extractPelagoCommandFilePaths } from './pelago-cli-command-check'
import { PathSandboxError } from './pelago-direct-path-primitives'
import {
  type DirectReadScope,
  isPlainCommandFilePath,
  isPlainReadOnlyCommandPath,
  isProtectedDirectRead
} from './pelago-direct-plain-read'
import { isUndoProtectedPath } from './pelago-direct-undo-tool-def'
import type { DirectReadSandboxOptions } from './pelago-direct-readonly-allowlist'
import type { GovernedParsedToken } from './pelago-direct-worker-command'
import type { DirectWriteSandboxOptions } from './pelago-direct-writable-allowlist'

export type AllowedFoldersRefusalInput = {
  rawPath: string
  access: 'read' | 'write'
  launchDirectory: string
  writableAllowedDirs?: readonly string[]
  readonlyAllowedDirs?: readonly string[]
  readonlyAllowedFiles?: readonly string[]
  subordinateHomes?: readonly string[]
  sessionTempDirs?: readonly string[]
}

function dedupeDirKey(dir: string): string {
  return process.platform === 'win32'
    ? dir.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
    : dir.replaceAll('\\', '/').replace(/\/+$/, '')
}

function uniqueExtraDirs(
  launchDirectory: string,
  lists: readonly (readonly string[] | undefined)[]
): string[] {
  const seen = new Set<string>()
  const trimmedHome = launchDirectory.trim()
  if (trimmedHome) {
    seen.add(dedupeDirKey(trimmedHome))
  }
  const out: string[] = []
  for (const list of lists) {
    for (const raw of list ?? []) {
      const trimmed = raw.trim()
      if (!trimmed) {
        continue
      }
      const key = dedupeDirKey(trimmed)
      if (!seen.has(key)) {
        seen.add(key)
        out.push(trimmed)
      }
    }
  }
  return out
}

/** One-sentence refusal naming the employee's own folder and authorized shared folders by full path. */
export function formatAllowedFoldersRefusal(input: AllowedFoldersRefusalInput): string {
  const home = input.launchDirectory.trim()
  const rawPath = input.rawPath.trim()
  const prefix = home
    ? `Path "${rawPath}" escapes workspace directory "${home}".`
    : `Path "${rawPath}" is outside your allowed folders.`
  const extras =
    input.access === 'write'
      ? uniqueExtraDirs(home, [input.writableAllowedDirs])
      : uniqueExtraDirs(home, [
          input.writableAllowedDirs,
          input.readonlyAllowedDirs,
          input.readonlyAllowedFiles,
          input.subordinateHomes,
          input.sessionTempDirs
        ])
  if (!home) {
    return extras.length > 0
      ? `${prefix} You can only ${input.access} inside: ${extras.map((d) => `"${d}"`).join(', ')}.`
      : prefix
  }
  if (extras.length === 0) {
    return `${prefix} You can only ${input.access} inside your own folder ("${home}").`
  }
  const label =
    input.access === 'write' ? 'your authorized shared deliverable folders' : 'your authorized folders'
  return `${prefix} You can only ${input.access} inside your own folder ("${home}") or ${label}: ${extras.map((d) => `"${d}"`).join(', ')}.`
}

/** Enriches a workspace-escape `PathSandboxError` with the full list of allowed folders; leaves other errors intact. */
export function withAllowedFoldersHint(
  error: unknown,
  input: AllowedFoldersRefusalInput
): unknown {
  if (error instanceof PathSandboxError && error.message.includes('escapes workspace directory')) {
    return new PathSandboxError(formatAllowedFoldersRefusal(input))
  }
  return error
}

export function combinedExternalReadOptions(
  options?: DirectReadSandboxOptions & DirectWriteSandboxOptions
): DirectReadSandboxOptions | undefined {
  if (!options) {
    return undefined
  }
  const dirs = [...(options.readonlyAllowedDirs ?? []), ...(options.writableAllowedDirs ?? [])]
  return {
    ...(dirs.length > 0 ? { readonlyAllowedDirs: dirs } : {}),
    ...(options.readonlyAllowedFiles?.length
      ? { readonlyAllowedFiles: options.readonlyAllowedFiles }
      : {})
  }
}

export function rethrowSandboxAccessError(
  error: unknown,
  rawPath: string,
  access: 'read' | 'write',
  launchDirectory: string,
  options?: DirectReadSandboxOptions & DirectWriteSandboxOptions
): never {
  throw withAllowedFoldersHint(error, {
    rawPath,
    access,
    launchDirectory,
    writableAllowedDirs: options?.writableAllowedDirs,
    readonlyAllowedDirs: options?.readonlyAllowedDirs,
    readonlyAllowedFiles: options?.readonlyAllowedFiles,
    subordinateHomes: options?.subordinateHomes
  })
}

export type EmployeeToolCommandFileCheck =
  | { ok: true; key: string; opens: string[]; readPaths: string[]; writePaths: string[] }
  | { ok: false; key: string; access: 'read' | 'write'; badPath: string; reason: string }

function normalizeForContainment(raw: string): string {
  return posix.normalize(raw.trim().replaceAll('\\', '/')).replace(/\/+$/, '')
}

function isInsideFoldersByPath(
  rawPath: string,
  launchDirectory: string | undefined,
  extraDirs: readonly (string | undefined)[]
): boolean {
  const trimmed = rawPath.trim()
  if (!trimmed || /^[-~]/.test(trimmed) || /^[\\/]{2}/.test(trimmed)) {
    return false
  }
  const norm = normalizeForContainment(trimmed)
  const isAbs = norm.startsWith('/') || /^[a-z]:\//i.test(norm)
  if (!isAbs) {
    return Boolean(launchDirectory?.trim()) && norm !== '..' && !norm.startsWith('../')
  }
  const lower = norm.toLowerCase()
  for (const dir of [launchDirectory, ...extraDirs]) {
    if (!dir?.trim()) {
      continue
    }
    const base = normalizeForContainment(dir).toLowerCase()
    if (lower === base || lower.startsWith(`${base}/`)) {
      return true
    }
  }
  return false
}

/** Validates file-path flags on an already-matched employee-tool CLI command and formats direct refusals. */
export function evaluateEmployeeToolCommandFiles(
  key: string,
  argWords: readonly string[],
  scope: DirectReadScope,
  tokens: readonly GovernedParsedToken[],
  startIdx: number
): EmployeeToolCommandFileCheck | null {
  const extracted = extractPelagoCommandFilePaths(key, argWords, tokens, startIdx)
  if (extracted.hasDisallowedFileFlag) {
    return null
  }
  const { readPaths, readOnlySourcePaths = [], writePaths } = extracted
  const home = scope.launchDirectory ?? ''
  for (const path of writePaths) {
    if (
      !path ||
      /^[-~]/.test(path) ||
      !isPlainCommandFilePath(path, scope, 'write') ||
      (key === 'bot doc undo' && isUndoProtectedPath(path, scope))
    ) {
      const inside = isInsideFoldersByPath(path, home, scope.writableAllowedDirs ?? [])
      return {
        ok: false,
        key,
        access: 'write',
        badPath: path,
        reason: inside
          ? `Refusing to ${key === 'bot doc undo' ? 'undo' : 'write'} protected or sensitive file "${path}" via "${key}".`
          : formatAllowedFoldersRefusal({
              rawPath: path,
              access: 'write',
              launchDirectory: home,
              writableAllowedDirs: scope.writableAllowedDirs
            })
      }
    }
  }
  const readEntries: { path: string; allowReadOnly: boolean }[] = [
    ...readPaths.map((path) => ({ path, allowReadOnly: key === 'bot doc read' })),
    ...readOnlySourcePaths.map((path) => ({ path, allowReadOnly: true }))
  ]
  for (const { path, allowReadOnly } of readEntries) {
    const ok =
      path.length > 0 &&
      !/^[-~]/.test(path) &&
      (allowReadOnly ? isPlainReadOnlyCommandPath(path, scope) : isPlainCommandFilePath(path, scope, 'read'))
    if (!ok) {
      const readDirs = allowReadOnly
        ? [
            ...(scope.writableAllowedDirs ?? []),
            ...(scope.readonlyAllowedDirs ?? []),
            ...(scope.subordinateHomes ?? []),
            ...(scope.sessionTempDirs ?? [])
          ]
        : [...(scope.writableAllowedDirs ?? []), ...(scope.sessionTempDirs ?? [])]
      const inside = isInsideFoldersByPath(path, home, readDirs)
      if (allowReadOnly && inside && isProtectedDirectRead(path, scope)) {
        return null
      }
      return {
        ok: false,
        key,
        access: 'read',
        badPath: path,
        reason: inside
          ? `Refusing to read protected or sensitive file "${path}" via "${key}".`
          : formatAllowedFoldersRefusal({
              rawPath: path,
              access: 'read',
              launchDirectory: home,
              writableAllowedDirs: scope.writableAllowedDirs,
              ...(allowReadOnly
                ? {
                    readonlyAllowedDirs: scope.readonlyAllowedDirs,
                    subordinateHomes: scope.subordinateHomes
                  }
                : {}),
              sessionTempDirs: scope.sessionTempDirs
            })
      }
    }
  }
  const allRead = [...readPaths, ...readOnlySourcePaths]
  return { ok: true, key, opens: [...allRead, ...writePaths], readPaths: allRead, writePaths }
}
