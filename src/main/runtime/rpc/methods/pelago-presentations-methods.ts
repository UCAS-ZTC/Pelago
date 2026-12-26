// Confined read-only RPC methods for Pelago Presentations preview metadata & renderer readiness.
import {
  PelagoPresentationInspectParams,
  PelagoPresentationRendererStatusParams
} from '../../../../shared/pelago-presentations/pelago-presentation-rpc-params'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { resolveArtifactSourceInput } from '../../../bots/pelago-artifacts/pelago-artifact-source-reader'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import { isPptxFilePath } from '../../../pelago-grounding/pelago-ooxml-source-parser'
import { inspectPptxBufferMetadata } from '../../../pelago-presentations/pelago-presentation-pipeline'
import { detectLibreOfficeRenderer } from '../../../pelago-presentations/pelago-presentation-renderer-manager'
import { readSandboxedBinaryFile } from '../../../pelago-presentations/pelago-presentation-sandbox-io'
import { dirname } from 'node:path'
import { defineMethod, InvalidArgumentError } from '../core'
import { isPairedBrowserCaller } from './bots-caller-gates'
import { requireArtifactCaller } from './pelago-artifacts-caller-auth'

export const PELAGO_PRESENTATIONS_METHODS = [
  defineMethod({
    name: 'pelago.presentations.inspect',
    permission: 'workspace',
    params: PelagoPresentationInspectParams,
    handler: async (params, context) => {
      const resolved = requireArtifactCaller(context, params, 'pelago.presentations.inspect')
      if (!isPptxFilePath(params.filePath)) {
        throw new InvalidArgumentError('Presentation inspection supports only .pptx files.')
      }
      if (isPairedBrowserCaller(context)) {
        throw new InvalidArgumentError('Browser-paired clients cannot inspect local presentation files.')
      }
      const isPairedRemote =
        context.pairedDeviceId !== undefined || context.caller?.kind === 'paired-device'
      if (isPairedRemote && !params.worktreeId) {
        throw new InvalidArgumentError('Paired remote presentation inspection requires an explicit worktreeId.')
      }
      const actsForOwner =
        !resolved.isAgentCaller && !isPairedRemote
          ? true
          : resolved.isAgentCaller &&
              resolved.callerBot &&
              !resolved.callerBot.paused &&
              resolved.verifiedSessionId
            ? (await botTurnFor(context.runtime, resolved.verifiedSessionId, {
                verifiedSessionId: resolved.verifiedSessionId
              }).catch(() => 'none')) === 'owner'
            : false
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      try {
        const source = await resolveArtifactSourceInput({
          runtime: context.runtime,
          filePath: params.filePath,
          worktreeId: params.worktreeId,
          isAgentCaller: resolved.isAgentCaller || isPairedRemote,
          actsForOwner,
          callerBotId: resolved.callerBot?.id ?? null,
          callerSessionId: resolved.verifiedSessionId ?? null,
          callerBotFolder: resolved.callerBot?.folder ?? null,
          includeSharedBrain: !isPairedRemote
        })
        if (!source.absolutePath) {
          throw new InvalidArgumentError('Presentation file could not be resolved on local filesystem.')
        }
        const raw = await readSandboxedBinaryFile(dirname(source.absolutePath), source.absolutePath, {
          actsForOwner
        })
        const metadata = inspectPptxBufferMetadata({
          buffer: raw.bytes,
          filePath: source.absolutePath,
          displayPath: scrubDirectToolText(source.label, vaultSecrets)
        })
        return { metadata }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        throw new InvalidArgumentError(scrubDirectToolText(msg, vaultSecrets))
      }
    }
  }),

  defineMethod({
    name: 'pelago.presentations.rendererStatus',
    permission: 'workspace',
    params: PelagoPresentationRendererStatusParams,
    handler: async (params, context) => {
      requireArtifactCaller(context, params, 'pelago.presentations.rendererStatus')
      const detection = await detectLibreOfficeRenderer()
      return {
        available: detection.available,
        source: detection.source
      }
    }
  })
] as const
