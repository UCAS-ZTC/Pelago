import {
  sanitizeErrorDataNextSteps,
  sanitizePelagoUserText
} from '../../shared/i18n/pelago-brand-copy'
import type { RuntimeRpcFailure } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { resolveInvokedCliCommand } from '../orchestration/recovery/runtime-compatibility'
import { COMMAND_SPECS } from '../specs'
import { specPaths } from './command-spec'

export const KNOWN_CLI_ROOTS: ReadonlySet<string> = new Set(
  COMMAND_SPECS.flatMap((spec) =>
    specPaths(spec)
      .map((path) => path[0])
      .filter((root): root is string => Boolean(root))
  )
)

/** Sanitizes CLI user-visible text across brand, model-routing terminology, and `orca <subcommand>` invocations. */
export function sanitizePelagoCliText(text: string): string {
  return sanitizePelagoUserText(text, {
    cliCommand: resolveInvokedCliCommand(),
    knownCliRoots: KNOWN_CLI_ROOTS
  })
}

/** Sanitizes outbound CLI JSON error `message` and `data.nextSteps` without mutating error codes or other keys. */
export function sanitizeCliRpcFailure(response: RuntimeRpcFailure): RuntimeRpcFailure {
  const message = sanitizePelagoCliText(response.error.message)
  const data = sanitizeErrorDataNextSteps(response.error.data, sanitizePelagoCliText)
  if (message === response.error.message && data === response.error.data) {
    return response
  }
  return {
    ...response,
    error:
      data === undefined ? { ...response.error, message } : { ...response.error, message, data }
  }
}
