// RPC method for removing a Pelago Verified Artifact (`pelago.artifacts.remove`).
import { PelagoArtifactRemoveParams } from '../../../../shared/ztc-bots/pelago-verified-artifact-rpc-params'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'
import {
  assertAgentCanMutateArtifact,
  requireArtifactCaller
} from './pelago-artifacts-caller-auth'

export const PELAGO_ARTIFACTS_REMOVE_METHOD = defineMethod({
  name: 'pelago.artifacts.remove',
  permission: 'workspace',
  params: PelagoArtifactRemoveParams,
  handler: async (params, context) => {
    const resolved = requireArtifactCaller(context, params, 'pelago.artifacts.remove')
    if (!resolved.isAgentCaller && !resolved.isHumanCli) {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner or producing bot can remove verified artifacts.'
      )
    }
    await assertAgentCanMutateArtifact(context, resolved, 'pelago.artifacts.remove')
    const existing = await context.runtime.pelagoArtifacts.get(params.artifactId, false)
    if (!existing) {
      return { removed: false }
    }
    if (resolved.isAgentCaller && existing.producerBotId !== resolved.callerBot?.id) {
      throw new InvalidArgumentError('Bots can only remove artifacts they produced.')
    }
    return { removed: await context.runtime.pelagoArtifacts.remove(params.artifactId) }
  }
})
