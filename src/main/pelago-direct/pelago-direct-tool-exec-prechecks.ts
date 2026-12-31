// What is looked up before anybody is asked: a call that could not work is turned down at once.
import { isPelagoDirectVaultProxyToolName } from '../pelago-tools'
import { runA2aDelegatePrecheck } from './pelago-direct-a2a-governance'
import type { PelagoDirectA2aPrecheckSuccess } from './pelago-direct-collab-a2a-ops'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'
import {
  precheckAndAuditVaultProxy,
  type VaultProxyPrecheckSuccess
} from './pelago-direct-vault-precheck'

export async function precheckVaultAndPartner(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  ctx: DirectToolDispatchContext
): Promise<
  | { ok: false; reason: string }
  | {
      ok: true
      precheckedVault: VaultProxyPrecheckSuccess | null
      precheckedA2a: PelagoDirectA2aPrecheckSuccess | null
    }
> {
  if (isPelagoDirectVaultProxyToolName(toolName)) {
    const vault = await precheckAndAuditVaultProxy({
      args: parsedArgs,
      ctx: { ...ctx, vaultSecrets: ctx.secrets },
      baseSecrets: ctx.secrets,
      auditReason: 'precheck_denied',
      actorBotId: ctx.botId ?? ctx.initialBotId ?? undefined
    })
    return vault.ok
      ? { ok: true, precheckedVault: vault, precheckedA2a: null }
      : { ok: false, reason: vault.reason }
  }
  if (toolName === 'a2a_delegate' && ctx.pelagoDirectCollab) {
    const partner = await runA2aDelegatePrecheck({
      collab: ctx.pelagoDirectCollab,
      sessionId: ctx.sessionId,
      parsedArgs,
      secrets: ctx.secrets
    })
    return partner.ok
      ? { ok: true, precheckedVault: null, precheckedA2a: partner.pre }
      : { ok: false, reason: partner.reason }
  }
  return { ok: true, precheckedVault: null, precheckedA2a: null }
}
