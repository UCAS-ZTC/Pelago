// Electron-free host port for Controlled Built-in Browser automation & Owner Login controls (R2-2).
import type {
  PelagoControlledBrowserClearResult,
  PelagoControlledBrowserOpenLoginResult,
  PelagoControlledBrowserSessionStatus
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'

export type ControlledBrowserDomainPolicy = Pick<
  PelagoWebAccessPolicy,
  'allowedDomains' | 'blockedDomains'
>

export type ControlledBrowserElementPreview = {
  ref: string
  tag: string
  role: string
  label: string
  inputType?: string
  href?: string
  /** Belongs to a form: what is chosen leaves the page only when the form is sent. */
  isInForm?: boolean
  isCaptchaLike?: boolean
  isPassword?: boolean
  isPaymentField?: boolean
  isOtpField?: boolean
}

export type ControlledBrowserFilledField = { label: string; value: string }

export type ControlledBrowserTargetPeek = {
  hasOpenPage: boolean
  currentUrl: string
  pageTitle: string
  challengeDetected: boolean
  element: ControlledBrowserElementPreview | null
  /** The fields of the page that hold something, as they would be sent. */
  filledIn?: readonly ControlledBrowserFilledField[]
  /** The page speaks of an order or a payment, in its text, a button or a frame. */
  hasMoneyWords?: boolean
}

export type ControlledBrowserPinnedTargetExpectation = {
  expectedUrl?: string
  expectedTag?: string
  expectedLabel?: string
}

export type ControlledBrowserActionRequest =
  | {
      kind: 'open'
      sessionId: string
      profileId?: string
      url: string
      waitMs?: number
      domainPolicy?: ControlledBrowserDomainPolicy
      vaultSecrets?: readonly string[]
      signal?: AbortSignal
      resolveDns?: AddressLookup
    }
  | {
      kind: 'snapshot'
      sessionId: string
      profileId?: string
      maxChars?: number
      domainPolicy?: ControlledBrowserDomainPolicy
      vaultSecrets?: readonly string[]
      signal?: AbortSignal
      resolveDns?: AddressLookup
    }
  | {
      kind: 'click'
      sessionId: string
      profileId?: string
      ref: string
      waitMs?: number
      pinnedTarget?: ControlledBrowserPinnedTargetExpectation
      domainPolicy?: ControlledBrowserDomainPolicy
      vaultSecrets?: readonly string[]
      signal?: AbortSignal
      resolveDns?: AddressLookup
    }
  | {
      kind: 'type'
      sessionId: string
      profileId?: string
      ref: string
      value: string
      submit?: boolean
      clearFirst?: boolean
      waitMs?: number
      pinnedTarget?: ControlledBrowserPinnedTargetExpectation
      domainPolicy?: ControlledBrowserDomainPolicy
      vaultSecrets?: readonly string[]
      signal?: AbortSignal
      resolveDns?: AddressLookup
    }
  | {
      kind: 'scroll'
      sessionId: string
      profileId?: string
      direction?: 'down' | 'up' | 'top' | 'bottom'
      pixels?: number
      ref?: string
      waitMs?: number
      domainPolicy?: ControlledBrowserDomainPolicy
      vaultSecrets?: readonly string[]
      signal?: AbortSignal
      resolveDns?: AddressLookup
    }
  | {
      kind: 'screenshot'
      sessionId: string
      profileId?: string
      label?: string
      domainPolicy?: ControlledBrowserDomainPolicy
      vaultSecrets?: readonly string[]
      signal?: AbortSignal
      resolveDns?: AddressLookup
    }

export type ControlledBrowserActionResponse =
  | {
      ok: true
      currentUrl: string
      pageTitle: string
      text: string
      challengeDetected?: boolean
      loginWallDetected?: boolean
      image?: { mediaType: 'image/png' | 'image/jpeg'; data: string; width: number; height: number }
      elementLabel?: string
    }
  | {
      ok: false
      unavailable?: boolean
      error: string
      currentUrl?: string
    }

export type ControlledBrowserHostBridge = {
  executeAction: (
    request: ControlledBrowserActionRequest
  ) => Promise<ControlledBrowserActionResponse>
  peekTarget: (sessionId: string, ref?: string) => ControlledBrowserTargetPeek
  closeSession: (sessionId: string) => Promise<void>
  destroyAll: () => Promise<void>
  getStatus: (profileId?: string) => Promise<PelagoControlledBrowserSessionStatus>
  listDiscoveredProfileIds?: () => Promise<string[]>
  openOwnerLoginWindow: (options: {
    url?: string
    profileId?: string
    profileLabel?: string
    blockedDomains?: readonly string[]
    vaultSecrets?: readonly string[]
  }) => Promise<PelagoControlledBrowserOpenLoginResult>
  clearSession: (
    profileId?: string,
    knownProfileIds?: readonly string[]
  ) => Promise<PelagoControlledBrowserClearResult>
}

let hostControlledBrowserBridge: ControlledBrowserHostBridge | null = null

/** Registers the desktop Electron Controlled Browser bridge at startup (kept Electron-free here). */
export function setHostControlledBrowserBridge(bridge: ControlledBrowserHostBridge | null): void {
  hostControlledBrowserBridge = bridge
}

export function isHostControlledBrowserAvailable(): boolean {
  return hostControlledBrowserBridge !== null
}

export async function executeControlledBrowserAction(
  request: ControlledBrowserActionRequest
): Promise<ControlledBrowserActionResponse> {
  if (!hostControlledBrowserBridge) {
    return {
      ok: false,
      unavailable: true,
      error: 'Controlled built-in browser is unavailable in headless/CLI mode.'
    }
  }
  return hostControlledBrowserBridge.executeAction(request)
}

export function peekControlledBrowserTarget(
  sessionId: string,
  ref?: string
): ControlledBrowserTargetPeek {
  if (!hostControlledBrowserBridge) {
    return {
      hasOpenPage: false,
      currentUrl: '',
      pageTitle: '',
      challengeDetected: false,
      element: null
    }
  }
  return hostControlledBrowserBridge.peekTarget(sessionId, ref)
}

export async function closeControlledBrowserSession(sessionId: string): Promise<void> {
  await hostControlledBrowserBridge?.closeSession(sessionId).catch(() => undefined)
}

export async function destroyAllControlledBrowsers(): Promise<void> {
  await hostControlledBrowserBridge?.destroyAll().catch(() => undefined)
}

export async function getControlledBrowserSessionStatus(
  profileId?: string
): Promise<PelagoControlledBrowserSessionStatus> {
  if (!hostControlledBrowserBridge) {
    return {
      available: false,
      partitionName: 'pelago-bot-browser',
      ...(profileId ? { profileId } : {}),
      signedInDomainCount: 0,
      signedInDomains: [],
      activeBotPages: 0,
      loginWindowOpen: false
    }
  }
  return hostControlledBrowserBridge.getStatus(profileId)
}

export async function openControlledBrowserOwnerLogin(options: {
  url?: string
  profileId?: string
  profileLabel?: string
  blockedDomains?: readonly string[]
  vaultSecrets?: readonly string[]
}): Promise<PelagoControlledBrowserOpenLoginResult> {
  if (!hostControlledBrowserBridge) {
    return {
      ok: false,
      openedUrl: '',
      alreadyOpen: false,
      error: 'Controlled built-in browser window requires the Pelago desktop app.'
    }
  }
  return hostControlledBrowserBridge.openOwnerLoginWindow(options)
}

export async function listDiscoveredControlledBrowserProfileIds(): Promise<string[]> {
  if (!hostControlledBrowserBridge?.listDiscoveredProfileIds) {
    return []
  }
  return hostControlledBrowserBridge.listDiscoveredProfileIds().catch(() => [])
}

export async function clearControlledBrowserSession(
  profileId?: string,
  knownProfileIds?: readonly string[]
): Promise<PelagoControlledBrowserClearResult> {
  if (!hostControlledBrowserBridge) {
    return { ok: false, clearedDomains: 0, closedBotPages: 0 }
  }
  return hostControlledBrowserBridge.clearSession(profileId, knownProfileIds)
}
