import { ORCA_CLOUD_TEAM_POLICY_FLAGS } from '../../shared/orca-profiles/orca-cloud-team-policy'
import { getActiveTeamCapabilities } from '../orca-profiles/cloud-auth/active-team-capabilities'
import { getContextBotCliAuth } from '../runtime/rpc/server/bot-cli-auth-tokens'
import { RuntimeClientError } from './runtime-client-error'

let computerUseEnabledResolver: (() => boolean) | null = null

export function setComputerUseEnabledResolver(resolver: (() => boolean) | null): void {
  computerUseEnabledResolver = resolver
}

/**
 * Resolves whether local Computer Use is enabled for the current host.
 * - Explicit boolean `computerUseEnabled` always wins on every platform.
 * - When absent: macOS defaults to true (macOS TCC gates Accessibility & Screenshots),
 *   whereas Windows/Linux have no OS privacy prompt and require explicit local opt-in.
 */
export function readComputerUseEnabled(
  settings: unknown,
  platform: NodeJS.Platform = process.platform
): boolean {
  const raw =
    settings && typeof settings === 'object'
      ? (settings as { computerUseEnabled?: unknown }).computerUseEnabled
      : undefined
  if (typeof raw === 'boolean') {
    return raw
  }
  return platform === 'darwin'
}

export function assertTeamAllowsComputerUse(): void {
  if (getActiveTeamCapabilities()?.flags[ORCA_CLOUD_TEAM_POLICY_FLAGS.computerUse] === false) {
    throw new RuntimeClientError(
      'computer_use_disabled',
      'Computer Use is turned off by your team.'
    )
  }
}

export function assertLocalComputerUseEnabled(
  settings?: unknown,
  platform: NodeJS.Platform = process.platform
): void {
  assertTeamAllowsComputerUse()
  const enabled =
    settings !== undefined
      ? readComputerUseEnabled(settings, platform)
      : computerUseEnabledResolver !== null
        ? computerUseEnabledResolver()
        : readComputerUseEnabled(undefined, platform)
  if (!enabled) {
    throw new RuntimeClientError(
      'computer_use_disabled',
      'Computer Use is turned off. Enable it in Settings > Computer Use.'
    )
  }
}

/** Refuses unauthorized host desktop control calls originating from isolated employee/worker/shared-tool bot-cli sessions. */
export function assertComputerUseCallerAuthorized(
  context?: { callerScope?: { kind?: string; sessionKind?: string } } & object
): void {
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null) {
    if (botCliAuth.kind !== 'workspace') {
      throw new RuntimeClientError(
        'computer_use_forbidden',
        'Bot CLI sessions are not authorized to invoke host Computer Use desktop control.'
      )
    }
    return
  }
  if (
    context?.callerScope?.kind === 'bot-cli' &&
    context.callerScope.sessionKind !== 'workspace'
  ) {
    throw new RuntimeClientError(
      'computer_use_forbidden',
      'Bot CLI sessions are not authorized to invoke host Computer Use desktop control.'
    )
  }
}
