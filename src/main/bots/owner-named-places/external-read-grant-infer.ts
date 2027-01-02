// Counterfactual purity verifier that infers `externalReadGrant` for pure-read approval proposals.
import { isAbsolute, resolve } from 'node:path'
import type { PelagoExternalReadGrant } from '../../../shared/ztc-bots/pelago-governance-contract'
import { extractPelagoCommandFilePaths } from '../../pelago-direct/pelago-cli-command-check'
import { withReadableDrivePaths } from '../../pelago-direct/pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from '../../pelago-direct/pelago-direct-command-tokenizer'
import { asFileHashLook } from '../../pelago-direct/pelago-direct-file-hash-command'
import { isOwnCliRead } from '../../pelago-direct/pelago-direct-own-cli-read'
import type { DirectReadScope } from '../../pelago-direct/pelago-direct-plain-read'
import { splitReadOnlyChain, splitTrailingPlainFilters } from '../../pelago-direct/pelago-direct-readonly-chain'
import { parseStrictExistenceCommand } from '../../pelago-direct/pelago-direct-readonly-existence'
import { isStrictReadOnlyShellCommand } from '../../pelago-direct/pelago-direct-readonly-shell'
import { extractLookPathWords } from '../../employee-actions/employee-shell-look-switches'
import { pathInFolders, shellLook } from '../../employee-actions/employee-shell-looks'
import { searchedPlaces } from '../../employee-actions/employee-shell-searches'
import { grantTargetForResolvedExternalPath } from './approved-external-read-places'
import { resolveOwnerNamedPlace } from './owner-named-path-extract'
import {
  normalizeComparablePath,
  type OwnerNamedPathPolicyOptions
} from './owner-named-path-policy'
import type { PelagoWebAccessPolicy } from '../../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bot-look-around-policy'

type ExternalReadInferScope = DirectReadScope & {
  platform?: NodeJS.Platform
  readOnlyMode?: ReadOnlySessionMode | null
  webAccessPolicy?: PelagoWebAccessPolicy
  secrets?: readonly string[]
  onOtherEngine?: boolean
}

const LOOK_PATH_PROGRAMS = new Set([
  'ls', 'dir', 'gci', 'get-childitem', 'tree', 'gi', 'get-item', 'test-path', 'resolve-path', 'stat',
  'cat', 'type', 'gc', 'get-content', 'head', 'tail', 'get-filehash', 'format-hex', 'wc',
  'cd', 'set-location'
])

function looksAbsolutePath(raw: string): boolean {
  return raw.startsWith('/') || /^[a-z]:[\\/]/i.test(raw)
}

function existingReadableRoots(scope: DirectReadScope): string[] {
  return [
    scope.launchDirectory ?? '',
    ...(scope.writableAllowedDirs ?? []),
    ...(scope.readonlyAllowedDirs ?? []),
    ...(scope.subordinateHomes ?? []),
    ...(scope.sessionTempDirs ?? [])
  ].filter(Boolean)
}

function extractCandidatePathsFromView(view: string): string[] {
  const exist = parseStrictExistenceCommand(view)
  if (exist) {
    return [exist.targetPath]
  }
  const tokens = tokenizeStrictSingleCommand(withReadableDrivePaths(view), {
    allowGitFormatQuotes: /^git(?:\.exe)?\s/i.test(view.trim())
  })
  if (!tokens || tokens.length < 2 || tokens[0]!.wasQuoted) {
    return []
  }
  const prog = tokens[0]!.text.toLowerCase().replace(/\.exe$/, '')
  if (prog === 'git' && !tokens[1]!.wasQuoted && tokens[1]!.text === '-C' && tokens[2]) {
    return [tokens[2]!.text]
  }
  if (
    (prog === 'pelago' || prog === 'orca' || prog === 'orca-dev') &&
    tokens[1]?.text === 'bot' &&
    tokens[2]?.text === 'doc' &&
    tokens[3]?.text === 'read'
  ) {
    const argWords = tokens.slice(4).map((t) => t.text)
    const extracted = extractPelagoCommandFilePaths('bot doc read', argWords, tokens, 4)
    return extracted.hasDisallowedFileFlag ? [] : [...extracted.readPaths]
  }
  const searched = searchedPlaces(tokens)
  if (searched) {
    return searched
  }
  const look = asFileHashLook(prog, tokens.slice(1))
  if (LOOK_PATH_PROGRAMS.has(look.program)) {
    return extractLookPathWords(look.program, look.rest) ?? []
  }
  return []
}

async function singleGrantFromExternalPaths(
  rawPaths: readonly string[],
  scope: ExternalReadInferScope,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<PelagoExternalReadGrant | null> {
  const platform = policyOptions?.platform ?? scope.platform ?? process.platform
  const existingRoots = existingReadableRoots(scope)
  const existingFiles = new Set(
    (scope.readonlyAllowedFiles ?? []).map((f) => normalizeComparablePath(f, platform))
  )
  const externalRaw = rawPaths.filter((p) => {
    const trimmed = p.trim()
    if (!looksAbsolutePath(trimmed)) {
      return false
    }
    if (existingFiles.has(normalizeComparablePath(trimmed, platform))) {
      return false
    }
    return pathInFolders(trimmed, scope.launchDirectory ?? '', existingRoots) === null
  })
  if (externalRaw.length === 0) {
    return null
  }
  let chosen: PelagoExternalReadGrant | null = null
  let chosenKey = ''
  for (const raw of externalRaw) {
    const resolved = await resolveOwnerNamedPlace({ raw: raw.trim(), quoted: true }, policyOptions)
    if (!resolved) {
      return null
    }
    const grant = await grantTargetForResolvedExternalPath(resolved, policyOptions)
    if (!grant) {
      return null
    }
    const key = `${grant.kind}:${normalizeComparablePath(grant.path, platform)}`
    if (!chosen) {
      chosen = grant
      chosenKey = key
    } else if (chosenKey !== key) {
      // Never bundle two distinct external roots into one approval grant.
      return null
    }
  }
  return chosen
}

function withHypotheticalGrant(
  scope: ExternalReadInferScope,
  grant: PelagoExternalReadGrant
): ExternalReadInferScope {
  if (grant.kind === 'dir') {
    return {
      ...scope,
      actsForOwner: true,
      readonlyAllowedDirs: [...(scope.readonlyAllowedDirs ?? []), grant.path]
    }
  }
  return {
    ...scope,
    actsForOwner: true,
    readonlyAllowedFiles: [...(scope.readonlyAllowedFiles ?? []), grant.path]
  }
}

/**
 * Infers a chat-scoped `externalReadGrant` for a shell command ONLY when:
 * 1) the session acts for the owner (not read-only mode),
 * 2) all external targets map to ONE safe non-forbidden folder (or single file), and
 * 3) adding ONLY that grant makes the ENTIRE original command a verified pure read.
 */
export async function inferExternalReadGrantForShellCommand(
  command: string,
  cwd: string | undefined,
  scope: ExternalReadInferScope,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<PelagoExternalReadGrant | null> {
  if (scope.actsForOwner !== true || (scope.readOnlyMode !== null && scope.readOnlyMode !== undefined)) {
    return null
  }
  const chain = splitReadOnlyChain(command)
  if (!chain || chain.length === 0) {
    return null
  }
  const rawPaths: string[] = []
  for (const part of chain) {
    const split = splitTrailingPlainFilters(part, { allowWindowsNul: true })
    if (!split) {
      return null
    }
    rawPaths.push(...extractCandidatePathsFromView(split.view))
  }
  if (cwd && looksAbsolutePath(cwd)) {
    rawPaths.push(cwd)
  }
  const candidateGrant = await singleGrantFromExternalPaths(rawPaths, scope, policyOptions)
  if (!candidateGrant) {
    return null
  }
  const augmented = withHypotheticalGrant(scope, candidateGrant)
  // Counterfactual purity gate: the exact original command MUST be a pure read once this single place is readable.
  const pureWithGrant = scope.onOtherEngine
    ? isOwnCliRead(command, augmented) || shellLook(command, cwd, augmented) !== null
    : isStrictReadOnlyShellCommand(command, { ...augmented, cwd }) ||
      isOwnCliRead(command, augmented) ||
      shellLook(command, cwd, augmented) !== null
  return pureWithGrant ? candidateGrant : null
}

/** Infers a chat-scoped `externalReadGrant` for a direct `read` action outside allowed folders. */
export async function inferExternalReadGrantForReadPaths(
  paths: readonly string[],
  scope: ExternalReadInferScope,
  policyOptions?: OwnerNamedPathPolicyOptions
): Promise<PelagoExternalReadGrant | null> {
  if (
    scope.actsForOwner !== true ||
    paths.length === 0 ||
    (scope.readOnlyMode !== null && scope.readOnlyMode !== undefined)
  ) {
    return null
  }
  const resolvedInputs = paths.map((p) =>
    isAbsolute(p) || /^[a-z]:[\\/]/i.test(p)
      ? p
      : scope.launchDirectory
        ? resolve(scope.launchDirectory, p)
        : p
  )
  return singleGrantFromExternalPaths(resolvedInputs, scope, policyOptions)
}
