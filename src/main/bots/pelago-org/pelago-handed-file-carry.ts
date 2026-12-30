// Auto-carry planner for files named in handed-over work (dispatches, rework, peer handoffs).
import { constants as fsConstants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { basename, isAbsolute, resolve } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_DELEGATION_MAX_SHARED_FILES,
  PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES,
  type PelagoDelegationSharedFile,
  type PelagoDelegationSkippedSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { canonicalAcrossWsl, PathSandboxError } from '../../pelago-direct/pelago-direct-path-primitives'
import { resolveSandboxedReadPath } from '../../pelago-direct/pelago-direct-path-sandbox'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import type { IssuerSharedFileReadScope, ValidatedSharedFileSource } from './pelago-delegation-shared-files'
import { resolveOptionalBotsRoot } from './pelago-delegation-shared-files-cleanup'
import {
  canAssigneeReadPath,
  dedupePathKeyForCarry,
  formatSkippedSharedFilesNote,
  isBotIdentityOrMemoryPath,
  isInsideAssigneeKnownFolders,
  isOwnerNamedForIssuer,
  isSensitiveCarryTargetPath,
  normalizeForPlatformFs,
  createPathKindProbe,
  resolveFallbackBotReadScope,
  resolveOwnerAbsoluteSource
} from './pelago-handed-file-carry-checks'
import {
  extractFileRefSpansFromText,
  type HandedFileRefSpan,
  rewriteTextFileRefs
} from './pelago-handed-file-refs'

export { formatSkippedSharedFilesNote, isBotIdentityOrMemoryPath }

const NOFOLLOW_FLAG = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0

export type HandedAutoCarryPlan<K extends string> = {
  /** Combined explicit + newly auto-discovered sources ready for `stageDelegationSharedFiles`. */
  sourcesToStage: ValidatedSharedFileSource[]
  /** Referenced paths that could not be attached (never aborts dispatch/handoff). */
  skipped: PelagoDelegationSkippedSharedFile[]
  /** Rewrites each field using staged file paths (including already-staged rework files). */
  applyRewrites: (newlyStaged: readonly PelagoDelegationSharedFile[]) => Record<K, string | undefined>
}

async function listHomeFileNames(issuerHome: string | null): Promise<string[]> {
  if (!issuerHome) { return [] }
  const entries = await readdir(windowsFsPath(issuerHome), { withFileTypes: true }).catch(() => [])
  const out: string[] = []
  for (const ent of entries.slice(0, 500)) {
    if (ent.isFile()) { out.push(ent.name) }
  }
  return out
}

async function indexExistingStagedFiles(
  existingStaged: readonly PelagoDelegationSharedFile[] | undefined
): Promise<{ byCanonical: Map<string, string>; activeCount: number }> {
  const byCanonical = new Map<string, string>()
  let activeCount = 0
  for (const staged of existingStaged ?? []) {
    const st = await lstat(windowsFsPath(staged.path)).catch(() => null)
    if (!st || !st.isFile()) { continue }
    activeCount += 1
    if (staged.sourcePath) {
      const srcPath = staged.sourcePath
      const can = await canonicalAcrossWsl(resolve(windowsFsPath(srcPath))).catch(() =>
        resolve(windowsFsPath(srcPath))
      )
      byCanonical.set(dedupePathKeyForCarry(can), staged.path)
    }
    const stagedCan = await canonicalAcrossWsl(resolve(windowsFsPath(staged.path))).catch(() =>
      resolve(windowsFsPath(staged.path))
    )
    byCanonical.set(dedupePathKeyForCarry(stagedCan), staged.path)
  }
  return { byCanonical, activeCount }
}

/** Scans handed-over text fields, filters to issuer-readable files the assignee cannot read, and plans staging + rewrites. */
export async function prepareHandedWorkAutoCarry<K extends string>(args: {
  fields: Record<K, string | null | undefined>
  issuerBot: Bot | null
  issuerSessionId?: string | null
  assigneeBot: Bot
  botsRoot?: string | null
  bots?: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  resolveReadScope?: (
    bot: Bot,
    sessionId?: string | null,
    readonlyAllowedFiles?: readonly string[]
  ) => Promise<IssuerSharedFileReadScope | null>
  explicitValidated?: readonly ValidatedSharedFileSource[]
  existingStaged?: readonly PelagoDelegationSharedFile[]
  readonlyAllowedFiles?: readonly string[]
  /** A task passes on what the owner named; a message between colleagues does not. */
  passesOnOwnerNamed?: boolean
}): Promise<HandedAutoCarryPlan<K>> {
  const resolvedRoot = resolveOptionalBotsRoot(args.botsRoot)
  const bots = args.bots ?? []
  const issuerScope = args.issuerBot
    ? ((await args.resolveReadScope?.(args.issuerBot, args.issuerSessionId, args.readonlyAllowedFiles).catch(() => null)) ??
        (await resolveFallbackBotReadScope({ bot: args.issuerBot, bots, departments: args.departments, botsRoot: resolvedRoot })))
    : null
  const assigneeScope =
    (await args.resolveReadScope?.(args.assigneeBot, null).catch(() => null)) ??
    (await resolveFallbackBotReadScope({ bot: args.assigneeBot, bots, departments: args.departments, botsRoot: resolvedRoot }))

  const issuerHome = issuerScope?.launchDirectory ?? null
  const [issuerHomeFileNames, existingIndex] = await Promise.all([
    listHomeFileNames(issuerHome),
    indexExistingStagedFiles(args.existingStaged)
  ])
  const sourcesToStage: ValidatedSharedFileSource[] = [...(args.explicitValidated ?? [])]
  const queuedCanonical = new Set<string>(sourcesToStage.map((s) => s.canonicalKey))
  const skipped: PelagoDelegationSkippedSharedFile[] = []
  const skippedKeys = new Set<string>()
  const noteSkip = (rawPath: string, reason: string): void => {
    const k = rawPath.trim().toLowerCase()
    if (!skippedKeys.has(k)) { skippedKeys.add(k); skipped.push({ path: rawPath, reason }) }
  }

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Object.keys of Record<K, ...> yields keys of K.
  const keys = Object.keys(args.fields) as K[]
  const spansByField = new Map<K, HandedFileRefSpan[]>()
  const spanCanonical = new Map<HandedFileRefSpan, string>()

  const queueSource = (span: HandedFileRefSpan, src: ValidatedSharedFileSource): void => {
    if (existingIndex.activeCount + sourcesToStage.length >= PELAGO_DELEGATION_MAX_SHARED_FILES) {
      noteSkip(span.raw, `reached the ${PELAGO_DELEGATION_MAX_SHARED_FILES}-file limit`)
      return
    }
    queuedCanonical.add(src.canonicalKey)
    sourcesToStage.push(src)
    spanCanonical.set(span, src.canonicalKey)
  }

  const evaluateSpan = async (span: HandedFileRefSpan): Promise<void> => {
    const normRaw = normalizeForPlatformFs(span.raw)
    if (!args.issuerBot) {
      if (span.kind !== 'absolute') { return }
      const ownerRes = await resolveOwnerAbsoluteSource(span.raw, resolvedRoot)
      if (!ownerRes.ok) {
        if (ownerRes.isDir) { return }
        if (ownerRes.reason === 'file does not exist' && (span.isOutputHint || isInsideAssigneeKnownFolders(assigneeScope, span.raw))) {
          return
        }
        noteSkip(span.raw, ownerRes.reason)
        return
      }
      if (existingIndex.byCanonical.has(ownerRes.canonicalKey) || queuedCanonical.has(ownerRes.canonicalKey)) {
        spanCanonical.set(span, ownerRes.canonicalKey)
        return
      }
      if (await canAssigneeReadPath(assigneeScope, ownerRes.targetPath)) { return }
      queueSource(span, {
        targetPath: ownerRes.targetPath,
        canonicalKey: ownerRes.canonicalKey,
        sourceName: basename(ownerRes.targetPath),
        sizeBytes: ownerRes.sizeBytes
      })
      return
    }
    if (!issuerScope) { return }
    const resolvedCandidate =
      isAbsolute(normRaw) ? resolve(windowsFsPath(normRaw)) : resolve(windowsFsPath(issuerScope.launchDirectory), normRaw)
    if (isSensitiveCarryTargetPath(resolvedCandidate, resolvedRoot, issuerHome)) {
      noteSkip(span.raw, 'sensitive or secret file cannot be copied')
      return
    }
    if (isBotIdentityOrMemoryPath(resolvedCandidate, resolvedRoot, issuerHome)) {
      noteSkip(span.raw, 'employee identity or memory file cannot be copied')
      return
    }
    let targetPath: string
    try {
      const mergedReadonlyFiles = [
        ...(issuerScope.readonlyAllowedFiles ?? []),
        ...(args.readonlyAllowedFiles ?? [])
      ]
      const res = await resolveSandboxedReadPath(issuerScope.launchDirectory, normRaw, {
        readonlyAllowedDirs: issuerScope.readonlyAllowedDirs,
        subordinateHomes: issuerScope.subordinateHomes,
        writableAllowedDirs: issuerScope.writableAllowedDirs,
        readonlyAllowedFiles: mergedReadonlyFiles.length > 0 ? mergedReadonlyFiles : undefined,
        actsForOwner: true
      })
      targetPath = res.targetPath
    } catch (err) {
      if (isENOENT(err)) {
        if (span.isOutputHint || isInsideAssigneeKnownFolders(assigneeScope, resolvedCandidate)) { return }
        noteSkip(span.raw, 'file does not exist')
        return
      }
      if (err instanceof PathSandboxError && /(?:not a regular file|workspace root directory)/i.test(err.message)) {
        const st = await lstat(windowsFsPath(resolvedCandidate)).catch(() => null)
        if (!st || st.isDirectory()) { return }
        noteSkip(span.raw, 'not a regular file')
        return
      }
      if (err instanceof PathSandboxError && /symbolic link|junction/i.test(err.message)) {
        noteSkip(span.raw, 'symbolic links cannot be copied')
        return
      }
      if (err instanceof PathSandboxError && /sensitive|credential|secret/i.test(err.message)) {
        noteSkip(span.raw, 'sensitive or secret file cannot be copied')
        return
      }
      if (isInsideAssigneeKnownFolders(assigneeScope, resolvedCandidate)) { return }
      noteSkip(span.raw, 'sender does not have permission to read this file')
      return
    }
    const targetStat = await lstat(windowsFsPath(targetPath)).catch(() => null)
    if (targetStat?.isDirectory()) { return }
    if (targetStat?.isSymbolicLink()) {
      noteSkip(span.raw, 'symbolic links cannot be copied')
      return
    }
    const canonical = await canonicalAcrossWsl(resolve(targetPath))
    const canKey = dedupePathKeyForCarry(canonical)
    if (isBotIdentityOrMemoryPath(canonical, resolvedRoot, issuerHome)) {
      noteSkip(span.raw, 'employee identity or memory file cannot be copied')
      return
    }
    if (existingIndex.byCanonical.has(canKey) || queuedCanonical.has(canKey)) {
      spanCanonical.set(span, canKey)
      return
    }
    if (args.passesOnOwnerNamed && isOwnerNamedForIssuer(issuerScope, canonical)) { return }
    if (await canAssigneeReadPath(assigneeScope, targetPath)) { return }
    let sizeBytes: number
    try {
      const fh = await open(windowsFsPath(targetPath), fsConstants.O_RDONLY | NOFOLLOW_FLAG)
      try {
        const st = await fh.stat()
        if (st.isDirectory()) { return }
        if (!st.isFile()) { noteSkip(span.raw, 'not a regular file'); return }
        sizeBytes = st.size
      } finally {
        await fh.close().catch(() => undefined)
      }
    } catch (err) {
      if (isENOENT(err) && span.isOutputHint) { return }
      noteSkip(span.raw, isENOENT(err) ? 'file does not exist' : 'symbolic links or unreadable files cannot be copied')
      return
    }
    if (sizeBytes > PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES) {
      noteSkip(span.raw, 'file exceeds the 20 MB limit')
      return
    }
    queueSource(span, {
      targetPath: windowsFsPath(targetPath),
      canonicalKey: canKey,
      sourceName: basename(targetPath),
      sizeBytes
    })
  }

  const pathKind = createPathKindProbe()
  for (const key of keys) {
    const text = args.fields[key]
    if (!text) { spansByField.set(key, []); continue }
    const spans = await extractFileRefSpansFromText(text, {
      issuerHome,
      pathKind,
      issuerHomeFileNames
    })
    spansByField.set(key, spans)
    for (const span of spans) {
      await evaluateSpan(span)
    }
  }

  return {
    sourcesToStage,
    skipped,
    applyRewrites: (newlyStaged) => {
      const stagedMap = new Map<string, string>(existingIndex.byCanonical)
      for (let i = 0; i < newlyStaged.length && i < sourcesToStage.length; i += 1) {
        stagedMap.set(sourcesToStage[i]!.canonicalKey, newlyStaged[i]!.path)
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: populated for every key of K below.
      const out = {} as Record<K, string | undefined>
      for (const key of keys) {
        const orig = args.fields[key]
        if (typeof orig !== 'string') { out[key] = undefined; continue }
        const spans = spansByField.get(key) ?? []
        out[key] = rewriteTextFileRefs(orig, spans, (sp) => {
          const ck = spanCanonical.get(sp)
          return ck ? (stagedMap.get(ck) ?? null) : null
        })
      }
      return out
    }
  }
}
