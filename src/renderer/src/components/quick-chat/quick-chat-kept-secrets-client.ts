// Kept-secrets client for the least-privilege Quick Chat floating window (uses only window.api.quickChat.*).
import { keepSecretsBatched, type KeptSecretsClient } from '@/lib/kept-secrets/keep-secrets-client'

const PER_CALL = 12

function dropViaQuickChat(refs: readonly string[]): void {
  const drop = window.api?.quickChat?.dropKeptSecrets
  if (!drop) {
    return
  }
  for (let at = 0; at < refs.length; at += PER_CALL) {
    void drop({ refs: refs.slice(at, at + PER_CALL) }).catch(() => undefined)
  }
}

export const quickChatKeptSecretsClient: KeptSecretsClient = {
  keep: async (secrets, hosts) => {
    const keep = window.api?.quickChat?.keepSecrets
    if (!keep) {
      return null
    }
    return keepSecretsBatched(
      secrets,
      hosts,
      async (batch, boundedHosts) => {
        const result = await keep({
          secrets: batch.map(({ kind, value }) => ({ kind, value })),
          hosts: [...boundedHosts]
        })
        return result.available ? result.refs : null
      },
      dropViaQuickChat
    )
  },
  drop: dropViaQuickChat
}
