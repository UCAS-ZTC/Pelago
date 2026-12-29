// Host-side implementation for native `artifact_inspect` tool (list, get, verify freshness & grounding).
import type { Bot } from '../../shared/bot-types'
import {
  PELAGO_ARTIFACT_ID_PATTERN,
  type PelagoVerificationVerdict,
  type PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  canBotReadArtifact,
  filterAuthorizedArtifactsForBot
} from '../bots/pelago-artifacts/pelago-artifact-access'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

function sanitizeArtifactForBot(
  artifact: PelagoVerifiedArtifact,
  callerBotId: string,
  includeClaims: boolean,
  vaultSecrets: readonly string[]
): Record<string, unknown> {
  const scrub = (raw: string) => scrubDirectToolText(raw, vaultSecrets)
  const isForeign = artifact.producerBotId !== callerBotId
  const sources = artifact.sources.map((src, idx) => ({
    sourceIndex: idx,
    kind: src.kind,
    label: scrub(src.label),
    ...(src.url ? { url: scrub(src.url) } : {}),
    ...(!isForeign && src.absolutePath ? { absolutePath: scrub(src.absolutePath) } : {}),
    ...(src.mediaType ? { mediaType: src.mediaType } : {})
  }))

  const { numberMismatches, ...verification } = artifact.verification
  const sanitizedVerification = {
    ...verification,
    ...(includeClaims && numberMismatches
      ? {
          numberMismatches: numberMismatches.map((entry) => ({
            ...entry,
            claimText: scrub(entry.claimText)
          }))
        }
      : {}),
    ungroundedTexts: includeClaims
      ? artifact.verification.ungroundedTexts.map((txt) => scrub(txt))
      : []
  }

  return {
    artifactId: artifact.artifactId,
    title: scrub(artifact.title),
    producerKind: artifact.producerKind,
    producerBotId: artifact.producerBotId,
    createdAt: artifact.createdAt,
    verification: sanitizedVerification,
    sources,
    ...(includeClaims
      ? {
          claims: artifact.spans.slice(0, 60).map((s) => ({
            spanId: s.spanId,
            extractionClass: scrub(s.extractionClass),
            extractionText: scrub(s.extractionText),
            alignmentStatus: s.alignmentStatus,
            confidence: s.confidence,
            ...(s.matchedText ? { matchedText: scrub(s.matchedText).slice(0, 400) } : {}),
            sourceIndex: s.sourceIndex,
            ...(typeof s.lineStart === 'number' ? { lineStart: s.lineStart } : {}),
            ...(typeof s.lineEnd === 'number' ? { lineEnd: s.lineEnd } : {}),
            ...(typeof s.pageNumber === 'number' ? { pageNumber: s.pageNumber } : {})
          })),
          claimsTruncated: artifact.spans.length > 60
        }
      : {})
  }
}

export async function inspectCollabArtifacts(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: {
    action: 'list' | 'get' | 'verify'
    artifactId?: string
    verdict?: PelagoVerificationVerdict
    limit?: number
    includeClaims?: boolean
  }
): Promise<Record<string, unknown>> {
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const scrub = (raw: string) => scrubDirectToolText(raw, vaultSecrets)

  if (input.action === 'list') {
    const limit = Math.max(1, Math.min(40, input.limit ?? 15))
    const rawList = await runtime.pelagoArtifacts.list({
      ...(input.verdict ? { verdict: input.verdict } : {}),
      limit: Math.max(limit * 3, 60)
    })
    const authorized = await filterAuthorizedArtifactsForBot({
      runtime,
      callerBot,
      verifiedSessionId: sessionId,
      actsForOwner: true,
      artifacts: rawList
    })
    const sliced = authorized.slice(0, limit)
    return {
      count: sliced.length,
      artifacts: sliced.map((item) => ({
        artifactId: item.artifactId,
        title: scrub(item.title),
        producerKind: item.producerKind,
        producerBotId: item.producerBotId,
        verdict: item.verification.verdict,
        groundingRate: item.verification.groundingRate,
        groundedCount: item.verification.groundedCount,
        totalClaims: item.verification.totalClaims,
        sourceCount: item.sourceLabels.length,
        sourceLabels: item.sourceLabels.slice(0, 6).map((label) => scrub(label)),
        createdAt: item.createdAt
      }))
    }
  }

  const artifactId = input.artifactId?.trim() ?? ''
  if (!artifactId || !PELAGO_ARTIFACT_ID_PATTERN.test(artifactId)) {
    throw new Error(`Invalid or missing artifact_id "${artifactId}". Expected format "art_...".`)
  }
  const artifact = await runtime.pelagoArtifacts.get(artifactId, false)
  if (!artifact) {
    throw new Error(`Verified artifact not found: ${artifactId}`)
  }
  const allowed = await canBotReadArtifact({
    runtime,
    callerBot,
    verifiedSessionId: sessionId,
    actsForOwner: true,
    artifact
  })
  if (!allowed) {
    throw new Error(`Verified artifact ${artifactId} is not authorized for this employee.`)
  }

  const includeClaims = input.includeClaims !== false
  const sanitized = sanitizeArtifactForBot(artifact, callerBot.id, includeClaims, vaultSecrets)
  if (input.action === 'verify') {
    const freshness = await runtime.pelagoArtifacts.checkSourceFreshness(artifact).catch(() => [])
    const allSourcesFresh = freshness.every(
      (entry) => (entry as { status?: string }).status !== 'stale' && (entry as { status?: string }).status !== 'missing'
    )
    return {
      ok: true,
      verified: artifact.verification.verdict === 'verified' && allSourcesFresh,
      allSourcesFresh,
      freshness,
      artifact: sanitized
    }
  }
  return {
    ok: true,
    artifact: sanitized
  }
}
