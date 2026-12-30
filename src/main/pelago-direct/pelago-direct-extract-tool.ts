// Sandboxed `extract_grounded` built-in tool for Pelago Direct (file, inline text, or saved web snapshot artifact).
import { basename, resolve } from 'node:path'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  type PelagoArtifactSourceKind,
  type PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { resolveActivePelagoGroupContext } from '../bots/pelago-org/pelago-group-context-registry'
import { findRegisteredWorkspaceForPath } from '../bots/pelago-registered-workspaces'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import {
  PELAGO_ARTIFACT_MAX_PDF_BYTES,
  readGroundedDocumentFile
} from '../pelago-grounding/pelago-document-source-parser'
import { maxRemoteOfficeOrPdfBytes } from '../pelago-grounding/pelago-ooxml-zip-limits'
import {
  extractGroundedWithModelFabric,
  verifyClaimsDeterministically
} from '../pelago-grounding/pelago-grounded-extractor'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  formatDirectExtractResult,
  parseExtractClaimsArg,
  parseExtractClassesArg,
  parseMetadataPageLineRanges
} from './pelago-direct-extract-args'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import { buildDirectVisionOcrContext } from './pelago-direct-read-doc'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import { getSessionWorkspaceBridge, withTempRemoteDocumentFile } from './workspace-bridge/direct-workspace-bridge'

/**
 * Executes `extract_grounded` against a sandboxed file, inline text, or an authorized saved
 * artifact (such as a `web_fetch` snapshot), persisting a claim-verified `PelagoVerifiedArtifact`.
 */
export async function execDirectExtractGrounded(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  // Pass untrimmed `file_path` into `resolveSandboxedReadPath` so leading/trailing whitespace rejection stays intact.
  const rawFilePath = typeof args.file_path === 'string' ? args.file_path : ''
  const rawText = typeof args.text === 'string' ? args.text : ''
  const rawArtifactId = typeof args.artifact_id === 'string' ? args.artifact_id.trim() : ''
  const providedCount =
    (rawFilePath.trim() ? 1 : 0) + (rawText ? 1 : 0) + (rawArtifactId ? 1 : 0)
  if (providedCount === 0) {
    return {
      text: 'extract_grounded requires exactly one of "file_path", "text", or "artifact_id".',
      isError: true
    }
  }
  if (providedCount > 1) {
    return {
      text: 'extract_grounded accepts only one source input: "file_path", "text", or "artifact_id".',
      isError: true
    }
  }

  let sourceKind: PelagoArtifactSourceKind = 'inline_text'
  let sourceText = rawText
  let sourceLabel =
    typeof args.source_label === 'string' && args.source_label.trim()
      ? args.source_label.trim()
      : 'inline-text'
  let sourceUrl: string | undefined
  let sourceFetchedAt: number | undefined
  let workspacePath: string | undefined
  let absolutePath: string | undefined
  let mediaType: string | undefined
  let pageCount: number | undefined
  let rawFileSha256: string | undefined
  let extractionMethod: Awaited<ReturnType<typeof readGroundedDocumentFile>>['extractionMethod']
  let ocrModel: string | undefined
  let ocrPages: number[] | undefined
  let pageLineRanges: Awaited<ReturnType<typeof readGroundedDocumentFile>>['pageLineRanges']
  let docTruncated = false
  let docTruncationWarning: string | undefined
  let effectiveWorktreeId: string | null = ctx.worktreeId ?? null
  let effectiveContextId: string | null = null
  let extraMetadata: Record<string, unknown> | undefined

  if (rawArtifactId) {
    if (!ctx.loadVerifiedArtifact) {
      return {
        text: 'extract_grounded cannot resolve "artifact_id" because artifact loading is not wired in this session.',
        isError: true
      }
    }
    const loaded = await ctx.loadVerifiedArtifact(rawArtifactId, {
      botId: ctx.botId ?? null,
      sessionId: ctx.sessionId,
      actsForOwner: ctx.actsForOwner === true,
      isStructuredWorkerSession: ctx.isStructuredWorkerSession === true
    })
    if (!loaded) {
      return {
        text: `extract_grounded: artifact "${rawArtifactId}" was not found or is not accessible in this session.`,
        isError: true
      }
    }
    const primarySource = loaded.sources[0]
    if (!primarySource?.snapshotText) {
      return {
        text: `extract_grounded: artifact "${rawArtifactId}" has no stored source text snapshot to verify against.`,
        isError: true
      }
    }
    const isSameProducer =
      Boolean(ctx.botId && loaded.producerBotId === ctx.botId) ||
      (!ctx.botId && !loaded.producerBotId)
    const snapshotWasTruncated = primarySource.charLength > primarySource.snapshotText.length
    sourceKind = primarySource.kind
    sourceText = primarySource.snapshotText
    sourceLabel =
      typeof args.source_label === 'string' && args.source_label.trim()
        ? args.source_label.trim()
        : primarySource.label || loaded.title
    sourceUrl = primarySource.url
    sourceFetchedAt = primarySource.fetchedAt
    // Never carry raw host absolutePath or file hashes across derived/cross-bot artifacts (prevents disk-freshness oracle).
    workspacePath = isSameProducer ? primarySource.workspacePath : undefined
    absolutePath = undefined
    mediaType = primarySource.mediaType
    pageCount = primarySource.pageCount
    extractionMethod = primarySource.extractionMethod
    ocrModel = primarySource.ocrModel
    ocrPages = primarySource.ocrPages
    rawFileSha256 =
      primarySource.kind === 'web_page' && !snapshotWasTruncated
        ? primarySource.rawFileSha256
        : undefined
    pageLineRanges = parseMetadataPageLineRanges(loaded.metadata)
    // Keep caller's own worktree/context scope so cross-bot derivation cannot stamp foreign War Room/pipeline scopes.
    effectiveWorktreeId = ctx.worktreeId ?? null
    effectiveContextId = null
    extraMetadata = {
      derivedFromArtifactId: loaded.artifactId,
      ...(sourceUrl ? { url: sourceUrl } : {}),
      ...(typeof loaded.metadata?.domain === 'string' ? { domain: loaded.metadata.domain } : {}),
      ...(sourceFetchedAt !== undefined ? { fetchedAt: sourceFetchedAt } : {}),
      ...(typeof loaded.metadata?.fetchChannel === 'string'
        ? { fetchChannel: loaded.metadata.fetchChannel }
        : {}),
      ...(pageCount !== undefined ? { pageCount } : {}),
      ...(pageLineRanges?.length ? { pageLineRanges: pageLineRanges.slice(0, 200) } : {}),
      provider: primarySource.kind === 'web_page' ? 'pelago_web_verified' : 'pelago_artifact_verified'
    }
  } else if (rawFilePath) {
    const optPage = (v: unknown): number | undefined =>
      typeof v === 'number' && Number.isFinite(v) && Math.floor(v) >= 1 ? Math.floor(v) : undefined
    const startPage = optPage(args.start_page)
    const endPage = optPage(args.end_page)
    if (startPage !== undefined && endPage !== undefined && endPage < startPage) {
      return { text: `extract_grounded failed: end_page (${endPage}) cannot be less than start_page (${startPage}).`, isError: true }
    }
    const sheetName = typeof args.sheet_name === 'string' && args.sheet_name.trim() ? args.sheet_name.trim() : undefined
    const parseOpts = { startPage, endPage, sheetName, visionOcr: buildDirectVisionOcrContext(ctx) }
    const bridge = getSessionWorkspaceBridge(ctx.sessionId)
    let parsedDoc: Awaited<ReturnType<typeof readGroundedDocumentFile>>
    let resolvedDisplayPath: string
    let resolvedTargetPath: string
    if (bridge && bridge.kind !== 'local') {
      const remoteRes = await withTempRemoteDocumentFile(
        bridge,
        rawFilePath,
        maxRemoteOfficeOrPdfBytes(rawFilePath, PELAGO_ARTIFACT_MAX_PDF_BYTES, PELAGO_ARTIFACT_MAX_SOURCE_BYTES),
        ctx.signal,
        async (tempPath, remoteDisplay) => ({
          doc: await readGroundedDocumentFile(tempPath, remoteDisplay, PELAGO_ARTIFACT_MAX_SOURCE_BYTES, undefined, parseOpts),
          displayPath: remoteDisplay
        })
      ).catch(async (err) => {
        if (!ctx.readonlyAllowedDirs?.length && !ctx.readonlyAllowedFiles?.length) { throw err }
        const allowed = await resolveSandboxedReadPath(ctx.launchDirectory, rawFilePath, { readonlyAllowedDirs: ctx.readonlyAllowedDirs, readonlyAllowedFiles: ctx.readonlyAllowedFiles, actsForOwner: ctx.actsForOwner })
        return { doc: await readGroundedDocumentFile(allowed.targetPath, allowed.displayPath, PELAGO_ARTIFACT_MAX_SOURCE_BYTES, undefined, parseOpts), displayPath: allowed.displayPath, targetPath: allowed.targetPath }
      })
      parsedDoc = remoteRes.doc
      resolvedDisplayPath = remoteRes.displayPath
      resolvedTargetPath = 'targetPath' in remoteRes ? remoteRes.targetPath : remoteRes.displayPath
    } else {
      const resolved = await resolveSandboxedReadPath(ctx.launchDirectory, rawFilePath, { readonlyAllowedDirs: ctx.readonlyAllowedDirs, subordinateHomes: ctx.subordinateHomes, readonlyAllowedFiles: ctx.readonlyAllowedFiles, writableAllowedDirs: ctx.writableAllowedDirs, externalWriteScope: ctx.externalWriteScope, actsForOwner: ctx.actsForOwner })
      parsedDoc = await readGroundedDocumentFile(resolved.targetPath, resolved.displayPath, PELAGO_ARTIFACT_MAX_SOURCE_BYTES, undefined, parseOpts)
      resolvedDisplayPath = resolved.displayPath
      resolvedTargetPath = resolved.targetPath
      const matchedWorkspace = findRegisteredWorkspaceForPath(ctx.readonlyAllowedWorkspaces, resolved.realRoot)
      if (matchedWorkspace) { effectiveWorktreeId = matchedWorkspace.worktreeId }
      else if (ctx.sessionId) {
        const groupCtx = await resolveActivePelagoGroupContext(ctx.sessionId).catch(() => null)
        if (groupCtx?.folderPath && groupCtx.folderWorkspaceId) {
          const realGroupRoot = await realpathAcrossWslDriveMount(windowsFsPath(resolve(groupCtx.folderPath))).then(resolve).catch(() => null)
          if (realGroupRoot && isDescendantOrEqual(resolved.targetPath, realGroupRoot)) { effectiveWorktreeId = folderWorkspaceKey(groupCtx.folderWorkspaceId) }
        }
      }
    }
    docTruncated = parsedDoc.truncated === true
    docTruncationWarning = parsedDoc.truncationWarning
    sourceText = parsedDoc.text; mediaType = parsedDoc.mediaType; pageCount = parsedDoc.pageCount; rawFileSha256 = parsedDoc.rawFileSha256
    extractionMethod = parsedDoc.extractionMethod; ocrModel = parsedDoc.ocrModel; ocrPages = parsedDoc.ocrPages; pageLineRanges = parsedDoc.pageLineRanges
    sourceKind = 'file'; workspacePath = resolvedDisplayPath; absolutePath = resolvedTargetPath
    sourceLabel = typeof args.source_label === 'string' && args.source_label.trim() ? args.source_label.trim() : resolvedDisplayPath || basename(resolvedTargetPath)
  }

  if (!effectiveContextId && ctx.sessionId) {
    const groupCtx = await resolveActivePelagoGroupContext(ctx.sessionId).catch(() => null)
    if (groupCtx) {
      effectiveContextId = `group:${groupCtx.groupId}`
    }
  }

  const byteLen = Buffer.byteLength(sourceText, 'utf8')
  if (byteLen > PELAGO_ARTIFACT_MAX_SOURCE_BYTES) {
    return {
      text: `extract_grounded source exceeds ${PELAGO_ARTIFACT_MAX_SOURCE_BYTES} bytes (${byteLen} bytes).`,
      isError: true
    }
  }

  const title =
    typeof args.title === 'string' && args.title.trim() ? args.title.trim() : sourceLabel
  const groundingPolicy = args.strict_grounding === true ? 'strict' : 'annotate'
  const claims = parseExtractClaimsArg(args.claims)
  const instructions =
    typeof args.instructions === 'string' ? args.instructions.trim().slice(0, 4_000) : ''

  const sourceSpec = {
    kind: sourceKind,
    label: sourceLabel,
    text: sourceText,
    ...(sourceUrl ? { url: sourceUrl } : {}),
    ...(sourceFetchedAt !== undefined ? { fetchedAt: sourceFetchedAt } : {}),
    ...(mediaType ? { mediaType } : {}),
    ...(pageCount !== undefined ? { pageCount } : {}),
    ...(rawFileSha256 ? { rawFileSha256 } : {}),
    ...(extractionMethod ? { extractionMethod } : {}),
    ...(ocrModel ? { ocrModel } : {}),
    ...(ocrPages?.length ? { ocrPages } : {}),
    ...(pageLineRanges ? { pageLineRanges } : {}),
    ...(workspacePath ? { workspacePath } : {}),
    ...(absolutePath ? { absolutePath } : {}),
    ...(effectiveWorktreeId ? { worktreeId: effectiveWorktreeId } : {})
  }
  let artifact: PelagoVerifiedArtifact
  if (claims) {
    artifact = verifyClaimsDeterministically({
      title,
      producerKind: 'pelago_direct',
      producerBotId: ctx.botId ?? null,
      sessionId: ctx.sessionId,
      contextId: effectiveContextId,
      worktreeId: effectiveWorktreeId,
      groundingPolicy,
      vaultSecrets: ctx.vaultSecrets,
      ...(extraMetadata ? { metadata: extraMetadata } : {}),
      source: sourceSpec,
      claims
    })
  } else {
    if (!instructions) {
      return {
        text: 'extract_grounded requires "instructions" (or a "claims" array for 0-token verification).',
        isError: true
      }
    }
    const svc = ctx.modelFabricService
    if (!svc) {
      return {
        text: 'extract_grounded requires Model Routing Center service for LLM extraction (or pass "claims" for 0-token verification).',
        isError: true
      }
    }
    artifact = await extractGroundedWithModelFabric({
      title,
      producerKind: 'pelago_direct',
      producerBotId: ctx.botId ?? null,
      sessionId: ctx.sessionId,
      contextId: effectiveContextId,
      worktreeId: effectiveWorktreeId,
      groundingPolicy,
      vaultSecrets: ctx.vaultSecrets,
      ...(extraMetadata ? { metadata: extraMetadata } : {}),
      source: sourceSpec,
      instructions,
      classes: parseExtractClassesArg(args.classes),
      passes: args.passes === 2 ? 2 : 1,
      modelSpec: typeof args.model_spec === 'string' ? args.model_spec.trim() : undefined,
      ...(ctx.allowedTiers ? { allowedTiers: ctx.allowedTiers } : {}),
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: DirectToolRunContext supplies the live ModelFabricRuntimeService subset (`completeIrText` + `store`) required by extractGroundedWithModelFabric.
      modelFabricService: svc as ModelFabricRuntimeService,
      checkBudgetHardLocked: ctx.checkBudgetHardLocked,
      signal: ctx.signal
    })
  }

  let persisted = artifact
  if (ctx.saveVerifiedArtifact) {
    try {
      persisted = await ctx.saveVerifiedArtifact(artifact)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      return {
        text: `extract_grounded failed to persist VerifiedArtifact: ${msg}`,
        isError: true
      }
    }
  }

  return {
    text: formatDirectExtractResult(persisted, {
      truncated: docTruncated,
      truncationWarning: docTruncationWarning
    }),
    isError: false,
    untrustedSourceLabel: `Extracted document content (${sourceLabel})`
  }
}
