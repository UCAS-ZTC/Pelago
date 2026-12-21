// Confined read-only Office preview RPC method (`pelago.artifacts.previewOffice`) for DOCX/XLSX/PPTX files.
import { PelagoArtifactPreviewOfficeParams } from '../../../../shared/ztc-bots/pelago-verified-artifact-rpc-params'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { resolveArtifactSourceInput } from '../../../bots/pelago-artifacts/pelago-artifact-source-reader'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import { scrubSourcePreservingLineNumbers } from '../../../pelago-grounding/pelago-grounding-scrub'
import { isOoxmlFilePath } from '../../../pelago-grounding/pelago-ooxml-source-parser'
import { defineMethod, InvalidArgumentError } from '../core'

export const PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD = defineMethod({
  name: 'pelago.artifacts.previewOffice',
  permission: 'workspace',
  params: PelagoArtifactPreviewOfficeParams,
  handler: async (params, context) => {
    if (!context.caller || context.plugin) {
      throw new InvalidArgumentError(
        'pelago.artifacts.previewOffice requires an authenticated desktop, CLI, or verified bot caller.'
      )
    }
    const resolved = resolveCallerBotFromRpc(context, params)
    const isHumanCli = isLocalHumanCliCaller(context, params, resolved)
    const isAgentCaller = resolved.isAgent && !isHumanCli
    if (isAgentCaller && !resolved.callerBot) {
      throw new InvalidArgumentError(
        'pelago.artifacts.previewOffice requires the owner desktop/CLI or a verified local bot session.'
      )
    }
    if (!isOoxmlFilePath(params.filePath)) {
      throw new InvalidArgumentError(
        'Office preview supports only .docx, .xlsx, and .pptx documents.'
      )
    }
    const isPairedRemote = context.pairedDeviceId !== undefined
    if (isPairedRemote && !params.worktreeId) {
      throw new InvalidArgumentError(
        'Paired remote Office previews require an explicit worktreeId.'
      )
    }
    const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
    try {
      const actsForOwner =
        !isAgentCaller && !isPairedRemote
          ? true
          : isAgentCaller && resolved.callerBot && resolved.verifiedSessionId
            ? (await botTurnFor(context.runtime, resolved.verifiedSessionId, {
                verifiedSessionId: resolved.verifiedSessionId
              }).catch(() => 'none')) === 'owner'
            : false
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
