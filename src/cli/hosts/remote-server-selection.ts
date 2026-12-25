import { quoteCliCommandArgument } from '../arguments/shell-command-quote'
import {
  readPelagoEnvironmentEnvWithSource,
  readPelagoPairingCodeEnvWithSource
} from '../runtime/pelago-cli-env'
import { isLocalEnvironmentSelector } from './local-environment-selector'

/** How this invocation chose a paired server: `label` names it, `flag` repeats it (absent when inherited from the environment). */
export type RemoteServerSelection = { label: string; flag?: string }

export function describeRemoteServerSelection(
  flags: ReadonlyMap<string, string | boolean>,
  env: NodeJS.ProcessEnv = process.env
): RemoteServerSelection | undefined {
  const environment = flags.get('environment')
  if (typeof environment === 'string') {
    const selector: unknown = environment
    // An explicit local route suppresses ambient ORCA_ENVIRONMENT and pairing codes.
    return isLocalEnvironmentSelector(selector)
      ? undefined
      : {
          label: `--environment ${environment}`,
          flag: `--environment ${quoteCliCommandArgument(environment)}`
        }
  }
  if (flags.has('pairing-code')) {
    // Never echo a pairing code into output an agent may log.
    return { label: '--pairing-code', flag: '--pairing-code <same code>' }
  }
  // Checked before --host: the CLI rewrites an ambient environment selection into --host runtime:<id>.
  const ambientEnvironment = readPelagoEnvironmentEnvWithSource(env)
  if (ambientEnvironment) {
    return { label: `${ambientEnvironment.name}=${ambientEnvironment.value}` }
  }
  // An explicit runtime host suppresses ambient pairing codes; its id is also an --environment selector.
  const host = flags.get('host')
  if (typeof host === 'string' && host.startsWith('runtime:')) {
    const environmentId = host.slice('runtime:'.length)
    return {
      label: `--host ${host}`,
      flag: `--environment ${quoteCliCommandArgument(environmentId)}`
    }
  }
  const ambientPairing = readPelagoPairingCodeEnvWithSource(env)
  return ambientPairing ? { label: ambientPairing.name } : undefined
}
