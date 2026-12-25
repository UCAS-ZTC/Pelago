// Shared Electron-free SSRF precheck for proxied HTTP(S) transports (Model Fabric, STT, Web, A2A, IM).
import { isIP } from 'node:net'
import {
  isExplicitLoopbackHost,
  isForbiddenHostLabel
} from '../../shared/model-fabric/model-fabric-url-normalization'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import {
  assertUpstreamUrlAllowed,
  assertUpstreamUrlSyntacticallyAllowed,
  ModelFabricAddressBlockedError
} from '../model-fabric/model-fabric-address-guard'
import { stripBracketsAndZone } from '../model-fabric/model-fabric-ip-parsing'
import { isInternalLoopbackControlPort } from '../pelago-direct/internal-loopback-ports'
import { isLoopbackIp } from '../pelago-direct/pelago-direct-web-url-guard'

const PRIVATE_DNS_SUFFIXES = [
  '.local',
  '.internal',
  '.localhost',
  '.home.arpa',
  '.localdomain',
  '.lan',
  '.intranet'
] as const

export type ProxiedUrlSsrfPrecheckOptions = {
  allowPrivateNetwork?: boolean
  allowA2aLoopbackPeers?: boolean
  resolveDns?: AddressLookup
  signal?: AbortSignal
}

export function effectiveUrlPort(url: URL): number {
  if (url.port) {
    const parsed = Number.parseInt(url.port, 10)
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
      return parsed
    }
  }
  return url.protocol === 'https:' ? 443 : 80
}

/** Rejects access to registered internal Pelago loopback control-plane ports, regardless of `allowPrivateNetwork`. */
export function assertNotInternalLoopbackControlTarget(
  url: URL,
  resolvedAddresses?: readonly string[],
  options?: { allowA2aLoopbackPeers?: boolean }
): void {
  const port = effectiveUrlPort(url)
  if (
    !isInternalLoopbackControlPort(port, {
      allowA2aPeers: options?.allowA2aLoopbackPeers === true
    })
  ) {
    return
  }
  const bare = stripBracketsAndZone(url.hostname).toLowerCase()
  const targetsLoopback =
    isExplicitLoopbackHost(bare) ||
    isLoopbackIp(bare) ||
    Boolean(resolvedAddresses?.some((addr) => isExplicitLoopbackHost(addr) || isLoopbackIp(addr)))
  if (targetsLoopback) {
    throw new ModelFabricAddressBlockedError(
      `Blocked request to internal Pelago loopback control-plane port ${port}.`
    )
  }
}

function isSingleLabelOrPrivateDnsName(bareHostname: string): boolean {
  let clean = bareHostname.toLowerCase()
  while (clean.endsWith('.')) {
    clean = clean.slice(0, -1)
  }
  if (!clean) {
    return true
  }
  if (!clean.includes('.')) {
    return true
  }
  return PRIVATE_DNS_SUFFIXES.some((suffix) => clean.endsWith(suffix))
}

function racePrecheckWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise
  }
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error('Request aborted.')
    )
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () =>
      reject(signal.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      }
    )
  })
}

/**
 * Enforces SSRF defenses before forwarding a URL through an HTTP(S) or Electron system proxy:
 * - Rejects non-http(s) schemes, embedded credentials, forbidden host labels, and internal loopback control ports.
 * - Rejects single-label hostnames (e.g. `http://metadata/`) and `.local`/`.internal`/`.localhost`/`.home.arpa` when `!allowPrivateNetwork`.
 * - Performs local DNS precheck to catch loopback/IMDS/private-LAN rebinding (e.g. `127.0.0.1.nip.io`), while allowing
 *   valid public domains behind split-DNS proxies (`ENOTFOUND`) or synthetic FakeIP (`198.18.0.0/15`).
 */
export async function assertProxiedUrlSsrfPrecheck(
  rawUrl: string,
  options: ProxiedUrlSsrfPrecheckOptions = {}
): Promise<{ url: URL; isLoopback: boolean }> {
  const allowPrivateNetwork = options.allowPrivateNetwork === true
  const allowA2aLoopbackPeers = allowPrivateNetwork && options.allowA2aLoopbackPeers === true
  const precheck = assertUpstreamUrlSyntacticallyAllowed(rawUrl, { allowPrivateNetwork })
  const { url } = precheck
  const bare = stripBracketsAndZone(url.hostname).toLowerCase()

  // Always block internal Pelago loopback control-plane ports (even when `allowPrivateNetwork: true`).
  assertNotInternalLoopbackControlTarget(url, undefined, { allowA2aLoopbackPeers })

  if (precheck.isLoopback) {
    if (!allowPrivateNetwork) {
      throw new ModelFabricAddressBlockedError(
        `Upstream host ${url.hostname} resolves to loopback (blocked in proxy mode).`
      )
    }
    return precheck
  }

  if (isForbiddenHostLabel(url.hostname)) {
    throw new ModelFabricAddressBlockedError(`Blocked upstream hostname: ${url.hostname}`)
  }

  if (isIP(bare) !== 0) {
    // Literal IPs already validated by assertUpstreamUrlSyntacticallyAllowed (blocks IMDS, loopback, private LAN unless allowed).
    return precheck
  }

  // Non-IP hostname: reject single-label intranet names and reserved private suffixes when private network is disallowed.
  if (!allowPrivateNetwork && isSingleLabelOrPrivateDnsName(bare)) {
    throw new ModelFabricAddressBlockedError(
      `Blocked single-label or private DNS hostname "${url.hostname}" in proxy mode.`
    )
  }

  // Local DNS precheck: catches DNS rebinding to IMDS/loopback/private LAN while allowing FakeIP (198.18/15) & non-SSRF proxy split-DNS failures.
  try {
    const checked = await racePrecheckWithAbort(
      assertUpstreamUrlAllowed(url.toString(), {
        allowPrivateNetwork,
        resolve: options.resolveDns
      }),
      options.signal
    )
    assertNotInternalLoopbackControlTarget(url, checked.resolvedAddresses, {
      allowA2aLoopbackPeers
    })
    if (
      !allowPrivateNetwork &&
      checked.resolvedAddresses.some((addr) => isLoopbackIp(addr))
    ) {
      throw new ModelFabricAddressBlockedError(
        `Upstream host ${url.hostname} resolved to loopback (blocked DNS rebinding).`
      )
    }
  } catch (err) {
    if (options.signal?.aborted || err instanceof ModelFabricAddressBlockedError) {
      throw err
    }
    // Non-SSRF local DNS failures (e.g. ENOTFOUND/EAI_AGAIN/poisoned ISP DNS for a valid public-TLD hostname
    // behind an active proxy) proceed to the proxy after passing syntactic, forbidden-host, suffix, single-label,
    // and internal control-port guards above.
  }

  return precheck
}
