// Electron-free host port for Channel 3 dynamic JS/SPA webpage rendering (implemented in src/main/host/).
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'

export type DynamicWebRenderInput = {
  url: string
  domainPolicy?: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
  allowedRedirectHost?: string
  vaultSecrets?: readonly string[]
  timeoutMs?: number
  hydrateWaitMs?: number
  signal?: AbortSignal
  resolveDns?: AddressLookup
}

export type DynamicWebRenderResult =
  | { ok: true; finalUrl: string; title: string; html: string }
  | { ok: false; unavailable?: boolean; error: string }

export type DynamicWebRendererFn = (
  input: DynamicWebRenderInput
) => Promise<DynamicWebRenderResult>

let hostRenderer: DynamicWebRendererFn | null = null

/** Registers the desktop Electron offscreen webpage renderer at startup. */
export function setHostDynamicWebRenderer(renderer: DynamicWebRendererFn | null): void {
  hostRenderer = renderer
}

/** Invokes the host dynamic JS/SPA renderer when available (returns unavailable in headless Node/CLI). */
export async function renderDynamicWebPage(
  input: DynamicWebRenderInput
): Promise<DynamicWebRenderResult> {
  if (!hostRenderer) {
    return {
      ok: false,
      unavailable: true,
      error: 'Offscreen Chromium renderer is unavailable in headless mode.'
    }
  }
  return hostRenderer(input)
}
