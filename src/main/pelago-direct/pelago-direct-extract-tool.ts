// Sandboxed `extract_grounded` built-in tool for Pelago Direct (LLM extraction + 0-Token verification).
import { basename, resolve } from 'node:path'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  type PelagoClaimInput,
  type PelagoSpanAttributeValue,
  type PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { resolveActivePelagoGroupContext } from '../bots/pelago-org/pelago-group-context-registry'
import { findRegisteredWorkspaceForPath } from '../bots/pelago-registered-workspaces'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import {
  extractGroundedWithModelFabric,
  verifyClaimsDeterministically
} from '../pelago-grounding/pelago-grounded-extractor'
import { readGroundedDocumentFile } from '../pelago-grounding/pelago-document-source-parser'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'

function parseClassesArg(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined
  }
  const items = raw
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim().slice(0, 64))
    .filter(Boolean)
    .slice(0, 24)
  return items.length > 0 ? items : undefined
}

function isPlainObj(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStringField(obj: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) {
      return val.trim()
    }
  }
  return ''
}

const FORBIDDEN_ATTR_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function parseAttributesArg(raw: unknown): Record<string, PelagoSpanAttributeValue> | undefined {
  if (!isPlainObj(raw)) {
    return undefined
  }
  const out: Record<string, PelagoSpanAttributeValue> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw)) {
    const key = k.trim().slice(0, 64)
    if (!key || FORBIDDEN_ATTR_KEYS.has(key)) {
      continue
    }
    let val: PelagoSpanAttributeValue | undefined
    if (typeof v === 'string') {
      val = v.slice(0, 1_000)
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      val = v
    } else if (typeof v === 'boolean' || v === null) {
      val = v
    }
    if (val !== undefined) {
      Object.defineProperty(out, key, {
        value: val,
        enumerable: true,
        writable: true,
        configurable: true
      })
      count += 1
    }
    if (count >= 20) {
      break
    }
  }
  return count > 0 ? out : undefined
}

function parseClaimsArg(raw: unknown): PelagoClaimInput[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined
  }
  const out: PelagoClaimInput[] = []
  for (const entry of raw) {
    if (!isPlainObj(entry)) {
      continue
    }
    const extractionClass =
      readStringField(entry, ['extractionClass', 'extraction_class', 'class', 'type']) || 'claim'
    const extractionText = readStringField(entry, [
      'extractionText',
      'extraction_text',
      'text',
      'quote'
    ])
    if (extractionClass && extractionText) {
      const attributes = parseAttributesArg(entry.attributes)
      out.push({
        extractionClass: extractionClass.slice(0, 64),
        extractionText: extractionText.slice(0, 4_000),
        ...(attributes ? { attributes } : {})
      })
    }
    if (out.length >= 200) {
      break
    }
  }
  return out.length > 0 ? out : undefined
}

function formatDirectExtractResult(artifact: PelagoVerifiedArtifact): string {
  const payload = {
    pelagoGroundedExtract: true,
    artifactId: artifact.artifactId,
    title: artifact.title,
    sourceLabel: artifact.sources[0]?.label ?? artifact.title,
    workspacePath: artifact.sources[0]?.workspacePath ?? null,
    verification: artifact.verification,
    spans: artifact.spans.slice(0, 80).map((span) => ({
      spanId: span.spanId,
      extractionClass: span.extractionClass,
      extractionText: span.extractionText,
      alignmentStatus: span.alignmentStatus,
      confidence: span.confidence,
      charStart: span.charStart,
      charEnd: span.charEnd,
      lineStart: span.lineStart,
      lineEnd: span.lineEnd,
      ...(span.pageNumber != null ? { pageNumber: span.pageNumber } : {}),
      ...(span.rowNumber != null ? { rowNumber: span.rowNumber } : {}),
      ...(span.columnName ? { columnName: span.columnName } : {}),
      ...(span.attributes ? { attributes: span.attributes } : {})
    }))
  }
  return JSON.stringify(payload, null, 2)
}

/**
 * Executes `extract_grounded` strictly within `ctx.launchDirectory`.
 * Persists a `PelagoVerifiedArtifact` when `ctx.saveVerifiedArtifact` is wired.
 */
export async function execDirectExtractGrounded(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  // Pass untrimmed `file_path` into `resolveSandboxedReadPath` so leading/trailing whitespace rejection stays intact.
  const rawFilePath = typeof args.file_path === 'string' ? args.file_path : ''
  const rawText = typeof args.text === 'string' ? args.text : ''
  if (!rawFilePath.trim() && !rawText) {
    return {
      text: 'extract_grounded requires either "file_path" (workspace-relative path) or "text".',
      isError: true
    }
  }
  if (rawFilePath && rawText) {
    return {
      text: 'extract_grounded accepts either "file_path" or "text", not both.',
      isError: true
    }
  }

  let sourceKind: 'file' | 'inline_text' = 'inline_text'
  let sourceText = rawText
  let sourceLabel =
    typeof args.source_label === 'string' && args.source_label.trim()
      ? args.source_label.trim()
      : 'inline-text'
  let workspacePath: string | undefined
  let absolutePath: string | undefined
  let mediaType: string | undefined
  let pageCount: number | undefined
  let rawFileSha256: string | undefined
  let pageLineRanges: Awaited<ReturnType<typeof readGroundedDocumentFile>>['pageLineRanges']
  let effectiveWorktreeId: string | null = ctx.worktreeId ?? null

  if (rawFilePath) {
    const resolved = await resolveSandboxedReadPath(ctx.launchDirectory, rawFilePath, {
      readonlyAllowedDirs: ctx.readonlyAllowedDirs,
      readonlyAllowedFiles: ctx.readonlyAllowedFiles,
      writableAllowedDirs: ctx.writableAllowedDirs
    })
    const parsedDoc = await readGroundedDocumentFile(
      resolved.targetPath,
      resolved.displayPath,
      PELAGO_ARTIFACT_MAX_SOURCE_BYTES
    )
    const matchedWorkspace = findRegisteredWorkspaceForPath(
      ctx.readonlyAllowedWorkspaces,
      resolved.realRoot
    )
    if (matchedWorkspace) {
      effectiveWorktreeId = matchedWorkspace.worktreeId
    } else if (ctx.sessionId) {
      const groupCtx = await resolveActivePelagoGroupContext(ctx.sessionId).catch(() => null)
      if (groupCtx?.folderPath && groupCtx.folderWorkspaceId) {
        const realGroupRoot = await realpathAcrossWslDriveMount(
          windowsFsPath(resolve(groupCtx.folderPath))
        )
          .then(resolve)
          .catch(() => null)
        if (realGroupRoot && isDescendantOrEqual(resolved.targetPath, realGroupRoot)) {
          effectiveWorktreeId = folderWorkspaceKey(groupCtx.folderWorkspaceId)
        }
      }
    }
    sourceText = parsedDoc.text
    mediaType = parsedDoc.mediaType
    pageCount = parsedDoc.pageCount
    rawFileSha256 = parsedDoc.rawFileSha256
    pageLineRanges = parsedDoc.pageLineRanges
    sourceKind = 'file'
    workspacePath = resolved.displayPath
    absolutePath = resolved.targetPath
    sourceLabel =
      typeof args.source_label === 'string' && args.source_label.trim()
        ? args.source_label.trim()
        : resolved.displayPath || basename(resolved.targetPath)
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
  const claims = parseClaimsArg(args.claims)
  const instructions =
    typeof args.instructions === 'string' ? args.instructions.trim().slice(0, 4_000) : ''

  const sourceSpec = {
    kind: sourceKind,
    label: sourceLabel,
    text: sourceText,
    ...(mediaType ? { mediaType } : {}),
    ...(pageCount !== undefined ? { pageCount } : {}),
    ...(rawFileSha256 ? { rawFileSha256 } : {}),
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
      worktreeId: effectiveWorktreeId,
      groundingPolicy,
      vaultSecrets: ctx.vaultSecrets,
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
      worktreeId: effectiveWorktreeId,
      groundingPolicy,
      vaultSecrets: ctx.vaultSecrets,
      source: sourceSpec,
      instructions,
      classes: parseClassesArg(args.classes),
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
    text: formatDirectExtractResult(persisted),
    isError: false
  }
}
