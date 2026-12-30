// Which calls of a saved service may share an approval, and which the owner allowed for good. Whatever is not
// recognized here is asked about each time.
import { createHmac, randomBytes } from 'node:crypto'
import {
  isSameVaultCall,
  PELAGO_VAULT_STANDING_METHODS,
  vaultCallAddress,
  type PelagoVaultProxyConfig,
  type PelagoVaultStandingCall
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../shared/ztc-bots/pelago-credential-vault-schema'
import { isGraphqlEndpointPath } from './pelago-direct-vault-graphql'

export type VaultCallStanding = {
  call: PelagoVaultStandingCall
  /** Another credential, method, address, host list, way of sending the key, or key makes another matter. */
  matterKey: string
  /** The owner allowed this address for good. */
  isAllowedForGood: boolean
}

type VaultCall = {
  method: string
  rawUrl: string
  bodyText?: string
  /** Form fields or files. */
  hasMultipart: boolean
}

/** Approvals live only in memory, so the key that hides the secret in them does too. */
const MATTER_SALT = randomBytes(32)

/** Some frameworks take another method from the address or the body: a POST that deletes. */
const METHOD_OVERRIDE_RE =
  /(?:^|[?&"'\s{,])(?:_method|x-http-method(?:-override)?|x-method-override)["']?\s*[=:]/i

function namesAnotherMethod({ rawUrl, bodyText = '' }: VaultCall): boolean {
  let search = ''
  try {
    search = decodeURIComponent(new URL(rawUrl).search)
  } catch {
    return true
  }
  return METHOD_OVERRIDE_RE.test(search) || METHOD_OVERRIDE_RE.test(bodyText)
}

/** A call told apart by its method and address alone; in GraphQL the body decides, in a form its files do. */
function isPlainCall(call: VaultCall): boolean {
  return !call.hasMultipart && !isGraphqlEndpointPath(call.rawUrl) && !namesAnotherMethod(call)
}

/** The service's own address may be written to while other writes are off. */
export function isServiceMainCall(proxy: PelagoVaultProxyConfig, call: VaultCall): boolean {
  return (
    Boolean(proxy.mainCall) &&
    isSameVaultCall(proxy.mainCall!, { method: call.method, address: call.rawUrl }) &&
    isPlainCall(call)
  )
}

/** Null: the call always stands alone. */
export function vaultCallStanding(input: {
  entry: PelagoCredentialVaultSummary
  call: VaultCall
  savesFile: boolean
  configFingerprint: string
  secrets: { secretValue: string; secondarySecret: string | null; loginIdentifier: string }
}): VaultCallStanding | null {
  const { entry, call, secrets } = input
  const method = PELAGO_VAULT_STANDING_METHODS.find((name) => name === call.method)
  const address = vaultCallAddress(call.rawUrl)
  if (!method || !address?.startsWith('https://') || input.savesFile || !isPlainCall(call)) {
    return null
  }
  // A refresh token is renewed by the service itself; there the owner's last edit stands for the key.
  const key =
    entry.proxy?.authScheme === 'oauth2_refresh_token'
      ? [secrets.secretValue, entry.updatedAt]
      : [secrets.secretValue, secrets.secondarySecret, secrets.loginIdentifier]
  const standing = { method, address }
  return {
    call: standing,
    matterKey: `service:${createHmac('sha256', MATTER_SALT)
      .update(JSON.stringify([entry.id, method, address, input.configFingerprint, key]))
      .digest('hex')}`,
    isAllowedForGood: (entry.standingCalls ?? []).some((rule) => isSameVaultCall(rule, standing))
  }
}
