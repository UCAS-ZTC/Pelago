// Saves a tool of the company and tries it once; both run on this computer, which holds the vault.
import { keepSecrets, dropKeptSecrets } from '@/lib/kept-secrets/keep-secrets-client'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  PELAGO_COMPANY_TOOL_SAVE_METHOD,
  PELAGO_COMPANY_TOOL_TRY_METHOD,
  type PelagoCompanyToolDraft,
  type PelagoCompanyToolKind,
  type PelagoCompanyToolSaved
} from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import { secretsInDraft, withKeptCodes, type LocalSecrets } from './pasted-tool'

// Starting a tool server or reaching a far machine for the first time can take a while.
const TRY_TIMEOUT_MS = 120_000

export async function tryCompanyTool({
  id,
  kind
}: {
  id: string
  kind: PelagoCompanyToolKind
}): Promise<PelagoCompanyToolSaved['tried']> {
  const { tried } = await callRuntimeRpc<Pick<PelagoCompanyToolSaved, 'tried'>>(
    ownBotHost().target,
    PELAGO_COMPANY_TOOL_TRY_METHOD,
    { id, kind },
    { timeoutMs: TRY_TIMEOUT_MS }
  )
  return tried
}

/** Hands the secrets of the draft to the vault, then saves it with their codes. */
export async function saveCompanyTool(
  draft: PelagoCompanyToolDraft,
  secrets: LocalSecrets,
  hosts: readonly string[],
  again = false
): Promise<PelagoCompanyToolSaved> {
  const used = secretsInDraft(draft, secrets)
  const refs = await keepSecrets([...used.values()], hosts)
  try {
    const kept: PelagoCompanyToolDraft = JSON.parse(withKeptCodes(JSON.stringify(draft), used, refs))
    const { tool } = await callRuntimeRpc<{ tool: PelagoCompanyToolSaved }>(
      ownBotHost().target,
      PELAGO_COMPANY_TOOL_SAVE_METHOD,
      { draft: kept, ...(again ? { again } : {}) },
      { timeoutMs: TRY_TIMEOUT_MS }
    )
    return tool
  } catch (error) {
    dropKeptSecrets([...refs.values()])
    throw error
  }
}
