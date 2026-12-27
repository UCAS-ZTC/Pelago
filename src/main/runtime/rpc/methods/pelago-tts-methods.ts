// RPC methods for Pelago's lightweight multi-provider Cloud TTS (`pelago.tts.*`).
import { redactSecretLike } from '../../../../shared/crash-reporting/crash-report-redaction'
import {
  PelagoTtsStatusParams,
  PelagoTtsSynthesizeParams,
  PelagoTtsUpdateConfigParams
} from '../../../../shared/speech/tts-types'
import { getHostCloudTtsService } from '../../../speech/tts/cloud-tts-service'
import { assertHostDesktopOwner, assertHumanOwner } from './bots-caller-gates'
import { defineMethod, InvalidArgumentError } from '../core'

const OWNER_REFUSAL = 'Only the desktop owner can configure Cloud TTS providers and credentials.'
// Synthesis spends the owner's provider quota, and status carries the key tail and custom endpoint.
const HUMAN_REFUSAL = 'Only the human owner can use Cloud TTS read-aloud.'

function mapTtsError(error: unknown): never {
  if (error instanceof InvalidArgumentError) {
    throw error
  }
  const raw = error instanceof Error ? error.message : 'Cloud TTS operation failed.'
  throw new InvalidArgumentError(redactSecretLike(raw).slice(0, 300))
}

export const PELAGO_TTS_METHODS = [
  defineMethod({
    name: 'pelago.tts.status',
    permission: 'workspace',
    params: PelagoTtsStatusParams,
    handler: async (_params, context) => {
      assertHumanOwner(context, HUMAN_REFUSAL)
      return getHostCloudTtsService().getStatus().catch(mapTtsError)
    }
  }),

  defineMethod({
    name: 'pelago.tts.updateConfig',
    permission: 'accounts-admin',
    params: PelagoTtsUpdateConfigParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, OWNER_REFUSAL)
      return getHostCloudTtsService().updateConfig(params).catch(mapTtsError)
    }
  }),

  defineMethod({
    name: 'pelago.tts.synthesize',
    permission: 'workspace',
    params: PelagoTtsSynthesizeParams,
    handler: async (params, context) => {
      assertHumanOwner(context, HUMAN_REFUSAL)
      return getHostCloudTtsService().synthesize(params).catch(mapTtsError)
    }
  })
] as const
