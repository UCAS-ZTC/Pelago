// Release gate for in-chat agent switching. Enabled in Pelago v0.0.4 for lossless cross-provider switching.
const PROVIDER_SWITCH_RELEASED = true

export function isAgentSessionProviderSwitchReleased(): boolean {
  return PROVIDER_SWITCH_RELEASED
}
