// Authoritative server-side artifact & deliverable path enrichment/validation for delegation reports.
import type { Bot } from '../../../shared/bot-types'
import { PELAGO_ARTIFACT_ID_PATTERN } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { resolveSandboxedReadPath } from '../../pelago-direct/pelago-direct-path-sandbox'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botHomeFolder } from '../bot-home'
import { botTurnFor } from '../bot-turn-for'
import { canBotReadArtifact } from '../pelago-artifacts/pelago-artifact-access'
import {
  resolveSharedDeliverableZonesForBot,
  splitSharedDeliverableDirs
} from '../pelago-shared-deliverables'
import { stripReservedDelegationResultFields } from './pelago-delegation-deliverables'
import { normalizeReportChecks } from './pelago-deliverable-checks-ledger'
import { inspectDeliverableFiles } from './pelago-deliverable-file-facts'
import { findReportableDelegationBySession } from './pelago-handoff-delegation'

export async function enrichDelegationReportResult(input: {
  runtime: OrcaRuntimeService
  callerBot: Bot | null
  verifiedSessionId?: string
  delegationId?: string
  result?: Record<string, unknown>
  artifactIds?: readonly string[]
  deliverablePaths?: readonly string[]
  checks?: readonly string[]
}): Promise<Record<string, unknown> | undefined> {
  const { runtime, callerBot, verifiedSessionId } = input
  // Strip server-owned keys from untrusted `result` so callers cannot forge badges,
  // bypass artifact ownership checks, or spoof `fullReportPath` / `codeDelivery`.
  const rawResultArtifactIds = Array.isArray(input.result?.artifactIds)
    ? input.result.artifactIds
    : []
  const rawResultDeliverables = [
    ...(Array.isArray(input.result?.deliverablePaths) ? input.result.deliverablePaths : []),
    ...(Array.isArray(input.result?.files) ? input.result.files : [])
  ]
  let enrichedResult = stripReservedDelegationResultFields(input.result)
  const actsForOwner =
    Boolean(callerBot) &&
    Boolean(verifiedSessionId) &&
    (await botTurnFor(runtime, verifiedSessionId!, {
      verifiedSessionId: verifiedSessionId!
    }).catch(() => 'none')) === 'owner'

  const candidateArtifactIds = [...(input.artifactIds ?? []), ...rawResultArtifactIds]
  if (candidateArtifactIds.length > 0) {
    if (callerBot) {
      const targetDelegation = input.delegationId
        ? await runtime.pelagoOrg.store().getDelegation(input.delegationId)
        : verifiedSessionId
          ? await findReportableDelegationBySession(
              runtime.pelagoOrg.store(),
              verifiedSessionId,
              callerBot.id
            )
          : null
      if (!targetDelegation) {
        throw new Error('No active delegation found for this report.')
      }
      if (targetDelegation.assigneeBotId !== callerBot.id) {
        throw new Error('Only the assigned bot can report on this delegation.')
      }
    }
    const uniqueIds: string[] = []
    const seenArtifact = new Set<string>()
    for (const rawId of candidateArtifactIds) {
      if (typeof rawId !== 'string' || !PELAGO_ARTIFACT_ID_PATTERN.test(rawId.trim())) {
        throw new Error(`Invalid verified artifact ID: ${String(rawId)}`)
      }
      const trimmed = rawId.trim()
      if (!seenArtifact.has(trimmed)) {
        seenArtifact.add(trimmed)
        uniqueIds.push(trimmed)
      }
    }
    if (uniqueIds.length > 20) {
      throw new Error('At most 20 verified artifacts can be attached per report.')
    }
    const summaries = await runtime.pelagoArtifacts.getManySummaries(uniqueIds)
    const foundIds = new Set(summaries.map((s) => s.artifactId))
    const missing = uniqueIds.filter((id) => !foundIds.has(id))
    let unauthorized = missing.length > 0
    if (!unauthorized && callerBot) {
      const foreign = summaries.filter((s) => s.producerBotId !== callerBot.id)
      if (foreign.length > 0) {
        const checks = await Promise.all(
          foreign.map((s) =>
            canBotReadArtifact({
              runtime,
              callerBot,
              verifiedSessionId,
              actsForOwner,
              artifact: s,
              allowWarRoom: false
            })
          )
        )
        unauthorized = checks.some((allowed) => !allowed)
      }
    }
    if (unauthorized) {
      throw new Error(
        'One or more verified artifacts are unavailable or not authorized for this delegation report.'
      )
    }
    const totalClaims = summaries.reduce((acc, a) => acc + a.verification.totalClaims, 0)
    const groundedCount = summaries.reduce((acc, a) => acc + a.verification.groundedCount, 0)
    const ungroundedCount = summaries.reduce((acc, a) => acc + a.verification.ungroundedCount, 0)
    const allSchemaValid = summaries.every((a) => a.verification.schemaValid)
    const groundingRate = totalClaims > 0 ? Number((groundedCount / totalClaims).toFixed(4)) : 0
    const verdict =
      totalClaims === 0
        ? 'unverified'
        : ungroundedCount === 0 && allSchemaValid
          ? 'verified'
          : groundedCount > 0
            ? 'partial'
            : 'ungrounded'
    enrichedResult = {
      ...enrichedResult,
      artifactIds: uniqueIds,
      verification: {
        artifactCount: summaries.length,
        totalClaims,
        groundedCount,
        ungroundedCount,
        groundingRate,
        schemaValid: allSchemaValid,
        verdict
      }
    }
  }

  const candidateDeliverables = [...(input.deliverablePaths ?? []), ...rawResultDeliverables]
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map((entry) => entry.trim())
  if (candidateDeliverables.length > 0) {
    const uniqueRaw = [...new Set(candidateDeliverables)].slice(0, 20)
    const verifiedPaths: string[] = []
    if (callerBot) {
      const departments = runtime.pelagoOrg.listDepartments
        ? await runtime.pelagoOrg.listDepartments().catch(() => [])
        : []
      const sharedZones = await resolveSharedDeliverableZonesForBot({
        bot: callerBot,
        actsForOwner,
        sessionId: verifiedSessionId ?? undefined,
        departments,
        ensureDirs: false
      }).catch(() => [])
      const { writableDirs, readonlyDirs } = splitSharedDeliverableDirs(sharedZones)
      const botRoot = botHomeFolder(callerBot)
      for (const rawPath of uniqueRaw) {
        const resolvedPath = await resolveSandboxedReadPath(botRoot, rawPath, {
          writableAllowedDirs: writableDirs,
          readonlyAllowedDirs: readonlyDirs,
          actsForOwner
        })
        verifiedPaths.push(resolvedPath.targetPath)
      }
    } else {
      for (const rawPath of uniqueRaw) {
        if (/^[\\/]{2}/.test(rawPath) || /[\0\r\n]/.test(rawPath)) {
          throw new Error(`Invalid deliverable path: ${rawPath}`)
        }
        verifiedPaths.push(rawPath)
      }
    }
    if (verifiedPaths.length > 0) {
      const uniqueVerified = [...new Set(verifiedPaths)].slice(0, 20)
      const fileFacts = await inspectDeliverableFiles(uniqueVerified)
      enrichedResult = {
        ...enrichedResult,
        deliverablePaths: uniqueVerified,
        fileFacts
      }
    }
  }
  const normalizedChecks = normalizeReportChecks(input.checks)
  if (normalizedChecks.length > 0) {
    enrichedResult = {
      ...enrichedResult,
      reportChecks: normalizedChecks
    }
  }
  return enrichedResult
}
