import { googleSetupRuns } from '../google/google-setup-runs'
import { onModelFabricProvidersChanged } from '../model-fabric/model-fabric-change-events'
import { onBotToolSignInChanged } from './bot-tool-sign-in-changed'
import { onBotToolCredentialEnded } from './bot-tool-credential-ended'

/** What a bot's settings rows show that changes outside its settings: setup cards re-read the bot's
 *  Google setup run, tool rows re-read on a sign-in or ended credential, and Model Fabric pickers
 *  re-read when custom providers or route groups change. Returns the stops. */
export function watchBotSettingsChangeSources(changed: () => void): (() => void)[] {
  return [
    googleSetupRuns().onChange(changed),
    onBotToolSignInChanged(() => changed()),
    onBotToolCredentialEnded(changed),
    onModelFabricProvidersChanged(changed)
  ]
}
