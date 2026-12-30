// Sandboxed tool executor for the 6 Controlled Built-in Browser tools in Pelago Direct (R2-2).
import {
  normalizeControlledBrowserProfileId,
  type PelagoControlledBrowserToolName
} from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { webAccessDisabledReason } from './pelago-cli-browser-web-gate'
import type { PelagoBrowserAuditMeta } from './pelago-direct-browser-governance'
import {
  assertControlledBrowserUrlSyntactic,
  normalizeBrowserElementRef
} from './pelago-direct-browser-guard'
import { withSavedPicture } from './pelago-direct-browser-picture'
import {
  executeControlledBrowserAction,
  type ControlledBrowserActionRequest,
  type ControlledBrowserActionResponse
} from './pelago-direct-browser-port'
import type { DirectToolExecutionOutput, DirectToolRunContext } from './pelago-direct-tool-runner'
import {
  formatDowngradedImagePlaceholder,
  gateToolResultImagesForVision,
  resolveDirectModelSupportsVision
} from './pelago-direct-vision-gate'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

const readStr = (args: Record<string, unknown>, key: string): string =>
  typeof args[key] === 'string' ? args[key].trim() : ''
const readOptionalInt = (args: Record<string, unknown>, key: string): number | undefined =>
  typeof args[key] === 'number' && Number.isFinite(args[key]) ? Math.floor(args[key]) : undefined
const safeHostLabel = (rawUrl: string): string => {
  try { return new URL(rawUrl).host.toLowerCase() } catch { return 'webpage' }
}
const normalizeScrollDirection = (raw: string): 'down' | 'up' | 'top' | 'bottom' => {
  const lower = raw.toLowerCase()
  return lower === 'up' || lower === 'top' || lower === 'bottom' ? lower : 'down'
}

const BROWSER_BODY_MARKERS = ['\nInteractive Elements (', '\nVisible Content:'] as const

function findBrowserBodyStart(text: string): number {
  if (text.startsWith('Interactive Elements (') || text.startsWith('Visible Content:')) {
    return 0
  }
  let insertAt = -1
  for (const marker of BROWSER_BODY_MARKERS) {
    const idx = text.indexOf(marker)
    if (idx !== -1 && (insertAt === -1 || idx < insertAt)) {
      insertAt = idx
    }
  }
  return insertAt
}

export function injectBrowserProfileHeader(text: string, profileId?: string): string {
  const normalized = normalizeControlledBrowserProfileId(profileId)
  if (!normalized) {
    return text
  }
  const insertAt = findBrowserBodyStart(text)
  const hostHeader = insertAt !== -1 ? text.slice(0, insertAt) : text
  const line = `Browser Profile: ${normalized}`
  if (hostHeader.split('\n').some((entry) => entry.trim() === line)) {
    return text
  }
  const cleanHeader = hostHeader
    .split('\n')
    .filter((entry) => !/^Browser Profile:/i.test(entry))
    .join('\n')
  if (insertAt === 0) {
    return `${line}\n${text}`
  }
  if (insertAt !== -1) {
    return cleanHeader.length > 0
      ? `${cleanHeader}\n${line}${text.slice(insertAt)}`
      : `${line}${text.slice(insertAt)}`
  }
  return cleanHeader.length > 0 ? `${cleanHeader}\n${line}` : line
}

function formatOutcome(
  toolName: PelagoControlledBrowserToolName,
  res: ControlledBrowserActionResponse,
  supportsVision: boolean,
  ref?: string,
  profileId?: string
): DirectToolExecutionOutput {
  if (!res.ok) {
    const auditMeta: PelagoBrowserAuditMeta | undefined = res.currentUrl
      ? { toolName, currentUrl: res.currentUrl, domain: safeHostLabel(res.currentUrl), ref }
      : { toolName, ref }
    let errorText = `Controlled browser error (${toolName}): ${res.error}`
    if (res.currentUrl && !/^URL:/m.test(errorText)) {
      errorText += `\nURL: ${res.currentUrl}`
    }
    return {
      text: injectBrowserProfileHeader(errorText, profileId),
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
  const baseOut: DirectToolExecutionOutput = {
    text: injectBrowserProfileHeader(res.text, profileId),
    isError: false,
    untrustedSourceLabel: `Controlled browser page (${host})`,
    browserAuditMeta: auditMeta,
    ...(res.image ? { images: [{ kind: 'image' as const, mediaType: res.image.mediaType, data: res.image.data }] } : {})
  }
  return gateToolResultImagesForVision(baseOut, supportsVision, toolName)
}

async function resolveBrowserProfileId(ctx: DirectToolRunContext): Promise<string | undefined> {
  if (ctx.resolveCallerVaultScope) {
    const scope = await ctx.resolveCallerVaultScope().catch(() => null)
    const primaryDept = scope?.departmentIds?.find((id) => typeof id === 'string' && id.trim().length > 0)
    if (primaryDept) {
      return normalizeControlledBrowserProfileId(`dept-${primaryDept.trim()}`) ?? undefined
    }
    if (scope?.botId?.trim()) {
      return normalizeControlledBrowserProfileId(`bot-${scope.botId.trim()}`) ?? undefined
    }
  }
  if (ctx.botId?.trim()) {
    return normalizeControlledBrowserProfileId(`bot-${ctx.botId.trim()}`) ?? undefined
  }
  return undefined
}

/** Dispatches one of the 6 Controlled Built-in Browser tools against the Electron host bridge. */
export async function execDirectControlledBrowserTool(
  name: PelagoControlledBrowserToolName,
  args: Record<string, unknown>,
  ctx: DirectToolRunContext,
  secrets: readonly string[]
): Promise<DirectToolExecutionOutput> {
  if (
    ctx.webAccessPolicy &&
    !ctx.webAccessPolicy.enabled &&
    !hasMatterOutsideToolGrant({
      actorBotId: ctx.botId,
      sessionId: ctx.sessionId,
      targetKind: 'tool_browser',
      governancePolicy: ctx.governancePolicy
    })
  ) {
    return {
      text: webAccessDisabledReason({ subject: 'browser' }),
      isError: true
    }
  }
  const profileId = await resolveBrowserProfileId(ctx)
  const domainPolicy = ctx.webAccessPolicy
    ? {
        allowedDomains: ctx.webAccessPolicy.allowedDomains,
        blockedDomains: ctx.webAccessPolicy.blockedDomains
      }
    : undefined

  const sharedReq = {
    sessionId: ctx.sessionId,
    ...(profileId ? { profileId } : {}),
    domainPolicy,
    vaultSecrets: secrets,
    signal: ctx.signal
  }
  let request: ControlledBrowserActionRequest
  let refUsed: string | undefined

  switch (name) {
    case 'browser_open': {
      const url = readStr(args, 'url')
      if (!url) {
        return { text: 'browser_open requires a non-empty string argument "url".', isError: true }
      }
      assertControlledBrowserUrlSyntactic(url, { domainPolicy, enforceDomainPolicy: true, vaultSecrets: secrets })
      request = { kind: 'open', ...sharedReq, url, waitMs: readOptionalInt(args, 'wait_ms') }
      break
    }
    case 'browser_snapshot': {
      request = { kind: 'snapshot', ...sharedReq, maxChars: readOptionalInt(args, 'max_chars') }
      break
    }
    case 'browser_click': {
      const ref = normalizeBrowserElementRef(args.ref)
      if (!ref) {
        return { text: 'browser_click requires a valid semantic element ref (e.g. "e3") from browser_snapshot.', isError: true }
      }
      refUsed = ref
      request = {
        kind: 'click',
        ...sharedReq,
        ref,
        waitMs: readOptionalInt(args, 'wait_ms'),
        ...(ctx.pinnedBrowserTarget ? { pinnedTarget: ctx.pinnedBrowserTarget } : {})
      }
      break
    }
    case 'browser_type': {
      const ref = normalizeBrowserElementRef(args.ref)
      if (!ref) {
        return { text: 'browser_type requires a valid semantic element ref (e.g. "e2") from browser_snapshot.', isError: true }
      }
      if (typeof args.value !== 'string') {
        return { text: 'browser_type requires a string argument "value".', isError: true }
      }
      if (args.value.length > 8_000) {
        return { text: 'browser_type "value" exceeds maximum 8000 characters.', isError: true }
      }
      if (containsOutboundSecret(args.value, secrets)) {
        return { text: 'Refusing browser_type because the input value appears to contain secret material.', isError: true }
      }
      refUsed = ref
      request = {
        kind: 'type',
        ...sharedReq,
        ref,
        value: args.value,
        submit: args.submit === true,
        clearFirst: args.clear_first !== false,
        waitMs: readOptionalInt(args, 'wait_ms'),
        ...(ctx.pinnedBrowserTarget ? { pinnedTarget: ctx.pinnedBrowserTarget } : {})
      }
      break
    }
    case 'browser_scroll': {
      const rawRef = readStr(args, 'ref')
      const ref = rawRef ? (normalizeBrowserElementRef(rawRef) ?? undefined) : undefined
      if (rawRef && !ref) {
        return { text: `Invalid element ref "${rawRef}". Pass a valid ref like "e10" from browser_snapshot.`, isError: true }
      }
      refUsed = ref
      request = {
        kind: 'scroll',
        ...sharedReq,
        direction: normalizeScrollDirection(readStr(args, 'direction')),
        pixels: readOptionalInt(args, 'pixels'),
        ref,
        waitMs: readOptionalInt(args, 'wait_ms')
      }
      break
    }
    case 'browser_screenshot': {
      const supportsVision = await resolveDirectModelSupportsVision(
        ctx.activeSelection,
        ctx.modelFabricService?.store,
        ctx.supportsVision
      )
      // A model without eyes can still save the picture for the owner.
      if (!supportsVision && !readStr(args, 'save_as')) {
        return {
          text: injectBrowserProfileHeader(
            formatDowngradedImagePlaceholder('image/png', ctx.supportsVision, 'browser_screenshot'),
            profileId
          ),
          isError: false,
          browserAuditMeta: { toolName: name }
        }
      }
      request = { kind: 'screenshot', ...sharedReq, label: readStr(args, 'label') || undefined }
      break
    }
  }

  const supportsVision = await resolveDirectModelSupportsVision(
    ctx.activeSelection,
    ctx.modelFabricService?.store,
    ctx.supportsVision
  )
  const response = await executeControlledBrowserAction(request)
  const outcome = formatOutcome(name, response, supportsVision, refUsed, profileId)
  const saveAs = name === 'browser_screenshot' ? readStr(args, 'save_as') : ''
  return saveAs
    ? withSavedPicture(outcome, saveAs, response.ok ? response.image : undefined, ctx)
    : outcome
}
