// Passwords and keys taken out of a text go to the vault of this computer; what comes back is one code for each.
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  PELAGO_DROP_KEPT_SECRETS_METHOD,
  PELAGO_KEEP_SECRETS_METHOD,
  type PelagoKeepSecretsResult
} from '../../../../shared/ztc-bots/pelago-company-tool'
import type { SecretSealing } from '../../../../shared/secure-storage/secret-store'
import type { FoundSecret } from './kept-secret-mark'

const PER_CALL = 12
const TIMEOUT_MS = 10_000

/** Whether this computer can keep a secret encrypted at all; throws when that cannot be told. */
export async function canKeepSecrets(): Promise<boolean> {
  const vault = await callRuntimeRpc<{ available: boolean; protection: SecretSealing | null }>(
    ownBotHost().target,
    'bots.vault.list',
    {},
    { timeoutMs: TIMEOUT_MS }
  )
  return vault.available && vault.protection?.kind === 'os-keychain'
}

/** The codes by value. All secrets are kept or none is. */
export async function keepSecrets(
  secrets: readonly FoundSecret[],
  hosts: readonly string[]
): Promise<Map<string, string>> {
  const refs = new Map<string, string>()
  try {
    for (let at = 0; at < secrets.length; at += PER_CALL) {
      const batch = secrets.slice(at, at + PER_CALL)
      const kept = await callRuntimeRpc<PelagoKeepSecretsResult>(
        ownBotHost().target,
        PELAGO_KEEP_SECRETS_METHOD,
        { secrets: batch, hosts: hosts.slice(0, 20) },
        { timeoutMs: TIMEOUT_MS }
      )
      batch.forEach((secret, index) => {
        const ref = kept.refs[index]
        if (!ref) {
          throw new Error('A secret came back without a code.')
        }
        refs.set(secret.value, ref)
      })
    }
    return refs
  } catch (error) {
    dropKeptSecrets([...refs.values()])
    throw error
  }
}

/** Forgets what is no longer needed. What stays behind on a failure is encrypted and named nowhere. */
export function dropKeptSecrets(refs: readonly string[]): void {
  for (let at = 0; at < refs.length; at += PER_CALL) {
    void callRuntimeRpc(ownBotHost().target, PELAGO_DROP_KEPT_SECRETS_METHOD, {
      refs: refs.slice(at, at + PER_CALL)
    }).catch(() => undefined)
  }
}
