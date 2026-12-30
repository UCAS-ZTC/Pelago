// Confined read-only Office preview RPC method (`pelago.artifacts.previewOffice`) for local, runtime, and SSH DOCX/XLSX/PPTX files.
import {
  getRepoExecutionHostId,
  toSshExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { PELAGO_ARTIFACT_MAX_SOURCE_BYTES } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoArtifactPreviewOfficeParams } from '../../../../shared/ztc-bots/pelago-verified-artifact-rpc-params'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { resolveArtifactSourceInput } from '../../../bots/pelago-artifacts/pelago-artifact-source-reader'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import { SshFallbackWorkspaceBridge } from '../../../pelago-direct/workspace-bridge/ssh-workspace-bridge'
import { PELAGO_OOXML_MAX_COMPRESSED_BYTES } from '../../../pelago-grounding/pelago-ooxml-zip'
import { scrubSourcePreservingLineNumbers } from '../../../pelago-grounding/pelago-grounding-scrub'
import {
  extractDocxGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource,
  isDocxFilePath,
  isOoxmlFilePath,
  isPptxFilePath,
  isXlsxFilePath
} from '../../../pelago-grounding/pelago-ooxml-source-parser'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { readAgentSessionRecordStore } from '../../orchestration/addressing/session-lineage/structured-session-lineage'
import { defineMethod, InvalidArgumentError } from '../core'
import { isPairedBrowserCaller } from './bots-caller-gates'
import { requireArtifactCaller } from './pelago-artifacts-caller-auth'

function normalizeWorkspaceToken(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim()
  if (!trimmed) {
    return null
  }
  const strippedId = trimmed.replace(/^id:/i, '').trim()
  const parsed = parseWorkspaceKey(strippedId)
  if (parsed?.type === 'worktree') {
    return parsed.worktreeId
  }
  return strippedId
}

async function resolveSshOfficePreviewRoot(
  runtime: OrcaRuntimeService,
  worktreeId: string,
  connectionId: string,
  confinedCaller: boolean
): Promise<{ remoteRootPath: string; canonicalWorktreeId: string; repoId: string }> {
  const cleanId = normalizeWorkspaceToken(worktreeId) ?? worktreeId.trim()
  const managed = await runtime.listManagedWorktrees?.(undefined, 500).catch(() => ({ worktrees: [] }))
  const wt = managed?.worktrees?.find((entry) => entry.id === cleanId || entry.id === worktreeId)
  if (!wt?.path) {
    throw new InvalidArgumentError(`Registered SSH worktree not found: ${worktreeId}`)
  }
  if (confinedCaller && (wt as { isArchived?: boolean }).isArchived) {
    throw new InvalidArgumentError(`Worktree "${worktreeId}" is archived and cannot be previewed.`)
  }
  const expectedHostId = toSshExecutionHostId(connectionId)
  const repos = runtime.listRepos?.() ?? []
  const repo = repos.find((r) => r.id === wt.repoId)
  if (confinedCaller && (repo?.orcadRetained || typeof repo?.hiddenAt === 'number')) {
    throw new InvalidArgumentError(`Repository for worktree "${worktreeId}" is unavailable.`)
  }
  const matchesConnection =
    repo?.connectionId === connectionId ||
    (repo ? getRepoExecutionHostId(repo) === expectedHostId : false) ||
    wt.hostId === expectedHostId
  if (!matchesConnection) {
    throw new InvalidArgumentError(
      `Worktree "${worktreeId}" does not belong to SSH connection "${connectionId}".`
    )
  }
  return { remoteRootPath: wt.path, canonicalWorktreeId: wt.id, repoId: wt.repoId }
}

function isSshWorktreeAuthorizedForBot(args: {
  callerBot: NonNullable<ReturnType<typeof requireArtifactCaller>['callerBot']>
  verifiedSessionId: string | undefined
  canonicalWorktreeId: string
  rawWorktreeId: string
  repoId: string
}): boolean {
  const { callerBot, verifiedSessionId, canonicalWorktreeId, rawWorktreeId, repoId } = args
  if (callerBot.skillProjects?.includes(repoId)) {
    return true
  }
  const targets = new Set<string>(
    [canonicalWorktreeId, rawWorktreeId, normalizeWorkspaceToken(rawWorktreeId)]
      .filter((v): v is string => Boolean(v))
  )
  if (verifiedSessionId) {
    const hostWorkspace = normalizeWorkspaceToken(
      getStructuredAgentSessionHost()?.deps?.store?.getConversation(verifiedSessionId)?.location
        ?.workspaceId
    )
    if (hostWorkspace && targets.has(hostWorkspace)) {
      return true
    }
    const recordWorkspace = normalizeWorkspaceToken(
      readAgentSessionRecordStore()?.getRecord(verifiedSessionId)?.location?.workspaceId
    )
    if (recordWorkspace && targets.has(recordWorkspace)) {
      return true
    }
  }
  return false
}

function parseOoxmlBufferInMemory(
  buffer: Buffer,
  filePath: string,
  label: string
): { text: string; mediaType: string; pageCount: number | null } {
  if (isDocxFilePath(filePath)) {
    const parsed = extractDocxGroundingSource(buffer, label, PELAGO_ARTIFACT_MAX_SOURCE_BYTES)
    return { text: parsed.text, mediaType: parsed.mediaType, pageCount: null }
  }
  if (isXlsxFilePath(filePath)) {
    const parsed = extractXlsxGroundingSource(buffer, label, PELAGO_ARTIFACT_MAX_SOURCE_BYTES)
    return { text: parsed.text, mediaType: parsed.mediaType, pageCount: null }
  }
  if (isPptxFilePath(filePath)) {
    const parsed = extractPptxGroundingSource(buffer, label, PELAGO_ARTIFACT_MAX_SOURCE_BYTES)
    return { text: parsed.text, mediaType: parsed.mediaType, pageCount: parsed.pageCount }
  }
  throw new InvalidArgumentError('Office preview supports only .docx, .xlsx, and .pptx documents.')
}

export const PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD = defineMethod({
  name: 'pelago.artifacts.previewOffice',
  permission: 'workspace',
  params: PelagoArtifactPreviewOfficeParams,
  handler: async (params, context) => {
    const resolved = requireArtifactCaller(context, params, 'pelago.artifacts.previewOffice')
    const { isAgentCaller } = resolved
    if (!isOoxmlFilePath(params.filePath)) {
      throw new InvalidArgumentError(
        'Office preview supports only .docx, .xlsx, and .pptx documents.'
      )
    }
    const isPairedRemote =
      context.pairedDeviceId !== undefined || context.caller?.kind === 'paired-device'
    if (isPairedBrowserCaller(context)) {
      throw new InvalidArgumentError(
        'Browser-paired clients are not permitted to preview Office documents.'
      )
    }
    if (isPairedRemote && !params.worktreeId) {
      throw new InvalidArgumentError(
        'Paired remote Office previews require an explicit worktreeId.'
      )
    }
    // Enforce agent/bot provenance & confinement BEFORE branching on `params.connectionId`.
    const actsForOwner =
      !isAgentCaller && !isPairedRemote
        ? true
        : isAgentCaller &&
            resolved.callerBot &&
            !resolved.callerBot.paused &&
            resolved.verifiedSessionId
          ? (await botTurnFor(context.runtime, resolved.verifiedSessionId, {
              verifiedSessionId: resolved.verifiedSessionId
            }).catch(() => 'none')) === 'owner'
          : false
    const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
    try {
      if (params.connectionId) {
        if (!params.worktreeId) {
          throw new InvalidArgumentError(
            'SSH Office previews require an explicit worktreeId.'
          )
        }
        if (isAgentCaller && (!actsForOwner || !resolved.callerBot || resolved.callerBot.paused)) {
          throw new InvalidArgumentError(
            'ssh_office_preview_forbidden_for_sandboxed_agent: External or sandboxed agent turns cannot preview SSH Office documents.'
          )
        }
        const { remoteRootPath, canonicalWorktreeId, repoId } = await resolveSshOfficePreviewRoot(
          context.runtime,
          params.worktreeId,
          params.connectionId,
          isAgentCaller || isPairedRemote
        )
        if (
          isAgentCaller &&
          resolved.callerBot &&
          !isSshWorktreeAuthorizedForBot({
            callerBot: resolved.callerBot,
            verifiedSessionId: resolved.verifiedSessionId,
            canonicalWorktreeId,
            rawWorktreeId: params.worktreeId,
            repoId
          })
        ) {
          throw new InvalidArgumentError(
            'ssh_office_preview_forbidden_for_unassociated_worktree: Bots may only preview SSH Office documents in their active session workspace or authorized projects.'
          )
        }
        const bridge = new SshFallbackWorkspaceBridge({
          targetId: params.connectionId,
          remoteRootPath
        })
        const { buffer, displayPath } = await bridge.readBinaryFile(params.filePath, {
          maxBytes: PELAGO_OOXML_MAX_COMPRESSED_BYTES,
          signal: context.signal
        })
        const parsed = parseOoxmlBufferInMemory(buffer, params.filePath, displayPath)
        return {
          label: scrubDirectToolText(displayPath, vaultSecrets),
          mediaType: parsed.mediaType,
          text: scrubSourcePreservingLineNumbers(parsed.text, vaultSecrets),
          pageCount: parsed.pageCount
        }
      }

      const source = await resolveArtifactSourceInput({
        runtime: context.runtime,
        filePath: params.filePath,
        worktreeId: params.worktreeId,
        // Confine agent callers and paired remote devices; local desktop/CLI owners may preview external verified Office files.
        isAgentCaller: isAgentCaller || isPairedRemote,
        actsForOwner,
        callerBotId: resolved.callerBot?.id ?? null,
        callerSessionId: resolved.verifiedSessionId ?? null,
        callerBotFolder: resolved.callerBot?.folder ?? null,
        includeSharedBrain: !isPairedRemote
      })
      return {
        label: scrubDirectToolText(source.label, vaultSecrets),
        mediaType: source.mediaType ?? null,
        text: scrubSourcePreservingLineNumbers(source.text, vaultSecrets),
        pageCount: source.pageCount ?? null
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      throw new InvalidArgumentError(scrubDirectToolText(msg, vaultSecrets))
    }
  }
})
