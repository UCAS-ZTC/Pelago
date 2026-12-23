// Sandboxed tool executor for the 6 Controlled Built-in Browser tools in Pelago Direct (R2-2).
import type { PelagoControlledBrowserToolName } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import type { PelagoBrowserAuditMeta } from './pelago-direct-browser-governance'
import {
  assertControlledBrowserUrlSyntactic,
  normalizeBrowserElementRef
} from './pelago-direct-browser-guard'
import {
  executeControlledBrowserAction,
  type ControlledBrowserActionRequest,
  type ControlledBrowserActionResponse
} from './pelago-direct-browser-port'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

function readStr(args: Record<string, unknown>, key: string): string {
  const val = args[key]
  return typeof val === 'string' ? val.trim() : ''
}

function readOptionalInt(args: Record<string, unknown>, key: string): number | undefined {
  const val = args[key]
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    return undefined
  }
  return Math.floor(val)
}

function safeHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).host.toLowerCase()
  } catch {
    return 'webpage'
  }
}

function normalizeScrollDirection(raw: string): 'down' | 'up' | 'top' | 'bottom' {
  const lower = raw.toLowerCase()
  if (lower === 'up' || lower === 'top' || lower === 'bottom') {
    return lower
  }
  return 'down'
}

function formatOutcome(
  toolName: PelagoControlledBrowserToolName,
  res: ControlledBrowserActionResponse,
  ref?: string
): DirectToolExecutionOutput {
  if (!res.ok) {
    const auditMeta: PelagoBrowserAuditMeta | undefined = res.currentUrl
      ? { toolName, currentUrl: res.currentUrl, domain: safeHostLabel(res.currentUrl), ref }
      : { toolName, ref }
    return {
      text: `Controlled browser error (${toolName}): ${res.error}`,
      isError: true,
      browserAuditMeta: auditMeta
    }
  }
  const host = safeHostLabel(res.currentUrl)
  const auditMeta: PelagoBrowserAuditMeta = {
    toolName,
    currentUrl: res.currentUrl,
    domain: host,
    ...(ref ? { ref } : {}),
    ...(res.elementLabel ? { elementLabel: res.elementLabel } : {})
  }
  return {
    text: res.text,
    isError: false,
    untrustedSourceLabel: `Controlled browser page (${host})`,
    browserAuditMeta: auditMeta,
    ...(res.image
      ? {
          images: [
            {
              kind: 'image' as const,
              mediaType: res.image.mediaType,
              data: res.image.data
            }
          ]
        }
      : {})
  }
}

/** Dispatches one of the 6 Controlled Built-in Browser tools against the Electron host bridge. */
export async function execDirectControlledBrowserTool(
  name: PelagoControlledBrowserToolName,
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[]
): Promise<DirectToolExecutionOutput> {
  if (ctx.webAccessPolicy && !ctx.webAccessPolicy.enabled) {
    return {
      text: 'Controlled built-in browser is disabled for this employee by company/employee policy.',
      isError: true
    }
  }
  const domainPolicy = ctx.webAccessPolicy
    ? {
        allowedDomains: ctx.webAccessPolicy.allowedDomains,
        blockedDomains: ctx.webAccessPolicy.blockedDomains
      }
    : undefined

  let request: ControlledBrowserActionRequest
  let refUsed: string | undefined

  switch (name) {
    case 'browser_open': {
      const url = readStr(args, 'url')
      if (!url) {
        return { text: 'browser_open requires a non-empty string argument "url".', isError: true }
      }
      assertControlledBrowserUrlSyntactic(url, {
        domainPolicy,
        enforceDomainPolicy: true,
        vaultSecrets: secrets
      })
      request = {
        kind: 'open',
        sessionId: ctx.sessionId,
        url,
        waitMs: readOptionalInt(args, 'wait_ms'),
        domainPolicy,
        vaultSecrets: secrets,
        signal: ctx.signal
      }
      break
    }
    case 'browser_snapshot': {
      request = {
        kind: 'snapshot',
        sessionId: ctx.sessionId,
        maxChars: readOptionalInt(args, 'max_chars'),
        domainPolicy,
        vaultSecrets: secrets,
        signal: ctx.signal
      }
      break
    }
    case 'browser_click': {
      const ref = normalizeBrowserElementRef(args.ref)
      if (!ref) {
        return {
          text: 'browser_click requires a valid semantic element ref (e.g. "e3") from browser_snapshot.',
          isError: true
        }
      }
      refUsed = ref
      request = {
        kind: 'click',
        sessionId: ctx.sessionId,
        ref,
        waitMs: readOptionalInt(args, 'wait_ms'),
        ...(ctx.pinnedBrowserTarget ? { pinnedTarget: ctx.pinnedBrowserTarget } : {}),
        domainPolicy,
        vaultSecrets: secrets,
        signal: ctx.signal
      }
      break
    }
    case 'browser_type': {
      const ref = normalizeBrowserElementRef(args.ref)
      if (!ref) {
        return {
          text: 'browser_type requires a valid semantic element ref (e.g. "e2") from browser_snapshot.',
          isError: true
        }
      }
      if (typeof args.value !== 'string') {
        return { text: 'browser_type requires a string argument "value".', isError: true }
      }
      if (args.value.length > 8_000) {
        return { text: 'browser_type "value" exceeds maximum 8000 characters.', isError: true }
      }
      if (containsOutboundSecret(args.value, secrets)) {
        return {
          text: 'Refusing browser_type because the input value appears to contain secret material.',
          isError: true
        }
      }
      refUsed = ref
      request = {
        kind: 'type',
        sessionId: ctx.sessionId,
        ref,
        value: args.value,
        submit: args.submit === true,
        clearFirst: args.clear_first !== false,
        waitMs: readOptionalInt(args, 'wait_ms'),
        ...(ctx.pinnedBrowserTarget ? { pinnedTarget: ctx.pinnedBrowserTarget } : {}),
        domainPolicy,
        vaultSecrets: secrets,
        signal: ctx.signal
      }
      break
    }
    case 'browser_scroll': {
      const rawRef = readStr(args, 'ref')
      const ref = rawRef ? (normalizeBrowserElementRef(rawRef) ?? undefined) : undefined
      if (rawRef && !ref) {
        return {
          text: `Invalid element ref "${rawRef}". Pass a valid ref like "e10" from browser_snapshot.`,
          isError: true
        }
      }
      refUsed = ref
      request = {
        kind: 'scroll',
        sessionId: ctx.sessionId,
        direction: normalizeScrollDirection(readStr(args, 'direction')),
        pixels: readOptionalInt(args, 'pixels'),
        ref,
        waitMs: readOptionalInt(args, 'wait_ms'),
        domainPolicy,
        vaultSecrets: secrets,
        signal: ctx.signal
      }
      break
    }
    case 'browser_screenshot': {
      request = {
        kind: 'screenshot',
        sessionId: ctx.sessionId,
        label: readStr(args, 'label') || undefined,
        domainPolicy,
        vaultSecrets: secrets,
        signal: ctx.signal
      }
      break
    }
  }

  const response = await executeControlledBrowserAction(request)
  return formatOutcome(name, response, refUsed)
}
