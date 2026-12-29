// Saves a company tool: the one way for the owner's dialog and for a draft of an employee the owner said yes to. A
// saved password never moves to another host: a new address needs a new code.
import {
  PELAGO_KEPT_SECRET_REFS_IN_TEXT,
  type PelagoCompanyToolDraft,
  type PelagoCompanyToolSaved
} from '../../../shared/ztc-bots/pelago-company-tool'
import {
  isPrivateOrLoopbackHostname,
  isSameVaultCall,
  matchesVaultAllowedHost,
  normalizeVaultAllowedHostRule,
  PELAGO_VAULT_STANDING_METHODS,
  vaultCallAddress
} from '../../../shared/ztc-bots/pelago-credential-vault-proxy'
import {
  PelagoVaultUpsertParams,
  type PelagoCredentialVaultSummary,
  type PelagoVaultUpsertInput
} from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { KeptSecretsForEntry } from '../pelago-vault/pelago-credential-vault-upsert'
import { isSameServer } from '../pelago-vault/pelago-credential-vault-computer'
import { findSameTool } from './pelago-company-tool-same'
import type { CompanyToolContext } from './pelago-company-tool-context'
import { PelagoCompanyToolError } from './pelago-company-tool-error'
import { assertNoSecretInDraft, checkCodes } from './pelago-company-tool-secrets'
import { checkToolServer, saveToolServer } from './pelago-company-tool-server'
import { companyToolStates } from './pelago-company-tool-state'
import { tryCompanyTool } from './pelago-company-tool-try'
import { vaultVisibility } from './pelago-company-tool-visibility'

type Draft<K extends PelagoCompanyToolDraft['kind']> = Extract<PelagoCompanyToolDraft, { kind: K }>
type SavedTool = Omit<PelagoCompanyToolSaved, 'tried'>

const NEW_KEY =
  'is missing: the saved password or key belongs to another address and never moves. Give the code of the one for this address.'

async function existingEntry(
  draft: Draft<'computer'> | Draft<'web_service'>,
  { store }: CompanyToolContext
): Promise<PelagoCredentialVaultSummary | null> {
  if (!draft.id) {
    return null
  }
  const entry = (await store.listEntries()).entries.find(({ id, alias }) => id === draft.id || alias === draft.id)
  const isKind = draft.kind === 'computer' ? Boolean(entry?.computer) : Boolean(entry && !entry.computer && !entry.toolServer)
  if (!entry || !isKind) {
    throw new PelagoCompanyToolError('id', `there is no saved ${draft.kind} "${draft.id}". Leave it out for a new one.`)
  }
  return entry
}

const common = (draft: PelagoCompanyToolDraft, before: PelagoCredentialVaultSummary | null) => ({
  ...(before ? { id: before.id } : {}),
  label: draft.name,
  category: before?.category ?? ('dev_service' as const),
  serviceName: before?.serviceName ?? draft.name,
  ...(draft.howToUse === undefined ? {} : { howToUse: draft.howToUse }),
  ...vaultVisibility(draft.forWhom)
})

type Entry = { input: PelagoVaultUpsertInput; kept: KeptSecretsForEntry }

function computerEntry(draft: Draft<'computer'>, before: PelagoCredentialVaultSummary | null): Entry {
  const { host, port, user, signIn, use, secretRef, passphraseRef } = draft
  const known = before?.computer ?? null
  if (!secretRef && !(known && before?.hasSecret && isSameServer(known, draft) && known.signIn === signIn)) {
    throw new PelagoCompanyToolError(
      'secretRef',
      before ? NEW_KEY : 'is missing: the code that stands for the password or private key, such as k3f9a2b7.'
    )
  }
  return {
    input: PelagoVaultUpsertParams.parse({
      ...common(draft, before),
      computer: { host, port, user, signIn, use, hostKey: known?.hostKey ?? null }
    }),
    kept: {
      ...(secretRef ? { secretRef } : {}),
      ...(passphraseRef ? { secondarySecretRef: passphraseRef } : {})
    }
  }
}

function webServiceEntry(draft: Draft<'web_service'>, before: PelagoCredentialVaultSummary | null): Entry {
  const { method, keyGoes, secretRef } = draft
  if (draft.address.search(PELAGO_KEPT_SECRET_REFS_IN_TEXT) !== -1) {
    throw new PelagoCompanyToolError(
      'address',
      'must not hold the code. Put it into "secretRef" and say in "keyGoes" how it travels, such as {"as":"query","name":"api_key"}.'
    )
  }
  const address = vaultCallAddress(draft.address)
  const url = address ? new URL(address) : null
  if (!address || !url) {
    throw new PelagoCompanyToolError('address', 'must be a full address starting with https://, without account or password in it.')
  }
  const allowPrivateNetwork = isPrivateOrLoopbackHostname(url.hostname)
  const rule = normalizeVaultAllowedHostRule(url.host, { allowPrivateNetwork })
  if (!rule) {
    throw new PelagoCompanyToolError('address', `a saved key cannot be sent to "${url.host}".`)
  }
  if (url.protocol === 'http:' && !allowPrivateNetwork) {
    throw new PelagoCompanyToolError('address', 'must start with https://: a key is not sent over an open connection.')
  }
  const proxy = before?.proxy ?? null
  const isSameHost = proxy !== null && matchesVaultAllowedHost(url, proxy.allowedHosts, proxy.allowPrivateNetwork)
  if (!secretRef && !(before?.hasSecret && isSameHost)) {
    throw new PelagoCompanyToolError(
      'secretRef',
      before ? NEW_KEY : 'is missing: the code that stands for the key, such as k3f9a2b7.'
    )
  }
  const main = { method, address }
  const standing = PELAGO_VAULT_STANDING_METHODS.find((known) => known === method)
  return {
    input: PelagoVaultUpsertParams.parse({
      ...common(draft, before),
      ...(keyGoes.as === 'basic' ? { loginIdentifier: keyGoes.account } : {}),
      url: url.origin,
      proxy: {
        enabled: true,
        allowedHosts: isSameHost ? proxy.allowedHosts : [rule],
        authScheme: keyGoes.as,
        headerName: keyGoes.as === 'header' || keyGoes.as === 'query' ? keyGoes.name : null,
        headerPrefix: keyGoes.as === 'header' ? (keyGoes.prefix ?? null) : null,
        secretSlot: 'secretValue',
        allowPrivateNetwork: isSameHost ? proxy.allowPrivateNetwork : allowPrivateNetwork,
        mainCall: main
      },
      standingCalls: [
        ...(draft.withoutAsking && standing ? [{ method: standing, address }] : []),
        ...(before?.standingCalls ?? []).filter((call) => !isSameVaultCall(call, main))
      ]
    }),
    kept: secretRef ? { secretRef } : {}
  }
}

async function entryOf(
  draft: Draft<'computer'> | Draft<'web_service'>,
  context: CompanyToolContext
): Promise<Entry> {
  const before = await existingEntry(draft, context)
  return draft.kind === 'computer' ? computerEntry(draft, before) : webServiceEntry(draft, before)
}

/** Everything that would keep the draft from being saved, found before anybody is asked. */
export async function checkCompanyTool(
  draft: PelagoCompanyToolDraft,
  context: CompanyToolContext
): Promise<{ isHostKnown: boolean }> {
  assertNoSecretInDraft(draft, await context.store.listAllSecretValues())
  const { isHostKnown } = await checkCodes(draft, context.store)
  await (draft.kind === 'tool_server' ? checkToolServer(draft, context) : entryOf(draft, context))
  return { isHostKnown }
}

/** Saves without trying. */
export async function storeCompanyTool(
  draft: PelagoCompanyToolDraft,
  context: CompanyToolContext
): Promise<SavedTool> {
  await checkCompanyTool(draft, context)
  if (draft.kind === 'tool_server') {
    const saved = await saveToolServer(draft, context)
    context.changed('tool_servers')
    return { ...saved, kind: draft.kind }
  }
  const { input, kept } = await entryOf(draft, context)
  const saved = await context.store.upsertEntry(input, kept)
  context.changed('vault')
  return { id: saved.id, kind: draft.kind, name: saved.label }
}

/** Saves and tries. A failed try keeps the tool and says why. */
export async function saveCompanyTool(
  draft: PelagoCompanyToolDraft,
  context: CompanyToolContext
): Promise<PelagoCompanyToolSaved> {
  const saved = await storeCompanyTool(draft, context)
  if (!draft.id) {
    companyToolStates().added(saved, null)
  }
  return { ...saved, tried: await tryCompanyTool(saved, context) }
}

/** From the owner's dialog: a tool that is there already is saved a second time only when they insist. */
export async function saveCompanyToolOnce(
  draft: PelagoCompanyToolDraft,
  context: CompanyToolContext,
  again = false
): Promise<PelagoCompanyToolSaved> {
  const same = draft.id || again ? null : await findSameTool(draft, context)
  if (same) {
    throw new PelagoCompanyToolError('same', `this tool exists already: "${same.name}"`)
  }
  return saveCompanyTool(draft, context)
}
