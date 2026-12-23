// Live multi-step Feishu/Lark IM Bridge diagnostic probe (trilingual, signal-safe, redacted).
import type {
  ImChannelDiagnosticReport,
  ImDiagnosticCheckItem
} from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import {
  resolveFeishuBaseUrl,
  type FeishuDomain,
  type ImBridgeOwnerBinding
} from '../../shared/im-bridge/im-bridge-schemas'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import {
  buildFeishuConsoleAuthUrl,
  FEISHU_REQUIRED_SCOPES,
  FeishuApiError
} from './feishu-api-diagnostics'
import type { FeishuRestClient } from './feishu-rest-client'
import { fetchFeishuWsEndpoint, redactFeishuText } from './feishu-ws-endpoint'
import { toJsonRecord } from './feishu-ws-frame-reassembler'
import { imDiagCopy } from './im-bridge-diagnostics-i18n'
import type { ImBridgeLocale } from './im-bridge-i18n'

export async function probeFeishuBridgeDiagnostics(args: {
  rest: FeishuRestClient
  appId: string
  appSecret: string
  domain: FeishuDomain
  customBaseUrl?: string
  allowPrivateNetwork: boolean
  useSystemProxy: boolean
  fetchUpstream: UpstreamFetchFn
  pairedOwner: ImBridgeOwnerBinding | null
  locale?: ImBridgeLocale
  signal?: AbortSignal
}): Promise<ImChannelDiagnosticReport> {
  const copy = imDiagCopy(args.locale)
  const checkedAt = Date.now()
  const checks: ImDiagnosticCheckItem[] = []
  const missingSet = new Set<string>()
  const consoleUrl = buildFeishuConsoleAuthUrl(args.domain, args.appId)
  const redact = (t: string) => redactFeishuText(t, args.appSecret)
  let botIdentity: string | undefined = args.appId || undefined

  let tokenOk = false
  try {
    await args.rest.getTenantAccessToken(args.signal)
    tokenOk = true
    checks.push({ id: 'credentials', status: 'pass', label: copy.checkCredentials })
  } catch (err) {
    if (err instanceof FeishuApiError) {
      for (const s of err.missingScopes) { missingSet.add(s) }
    }
    checks.push({
      id: 'credentials',
      status: 'fail',
      label: copy.checkCredentials,
      detail: redact(err instanceof Error ? err.message : String(err)),
      actionUrl: consoleUrl
    })
  }

  if (tokenOk) {
    try {
      const info = await args.rest.getBotInfo(args.signal)
      const botRec = toJsonRecord(info.bot) ?? info
      const appName = typeof botRec.app_name === 'string' ? botRec.app_name.trim() : ''
      const openId = typeof botRec.open_id === 'string' ? botRec.open_id.trim() : ''
      const activateStatus = typeof botRec.activate_status === 'number' ? botRec.activate_status : undefined
      if (appName) { botIdentity = openId ? `${appName} (${openId})` : appName }
      if (activateStatus !== undefined && activateStatus !== 2) {
        checks.push({
          id: 'bot_capability',
          status: 'fail',
          label: copy.checkBotCapability,
          detail: copy.feishuBotInactive(activateStatus),
          actionUrl: consoleUrl
        })
      } else {
        checks.push({
          id: 'bot_capability',
          status: 'pass',
          label: copy.checkBotCapability,
          detail: appName ? copy.feishuBotActive(appName) : copy.feishuBotReachable
        })
      }
    } catch (err) {
      const missing = err instanceof FeishuApiError ? [...err.missingScopes] : []
      for (const s of missing) { missingSet.add(s) }
      checks.push({
        id: 'bot_capability',
        status: 'fail',
        label: copy.checkBotCapability,
        detail: redact(err instanceof Error ? err.message : String(err)),
        ...(missing.length > 0 ? { missingScopes: missing } : {}),
        actionUrl: (err instanceof FeishuApiError && err.permissionUrl) || consoleUrl
      })
    }
  } else {
    checks.push({ id: 'bot_capability', status: 'skipped', label: copy.checkBotCapability })
  }

  const scopesList = FEISHU_REQUIRED_SCOPES.join(', ')
  if (tokenOk) {
    if (typeof args.rest.probeImChatList === 'function') {
      try {
        await args.rest.probeImChatList(args.signal)
        checks.push({
          id: 'im_scopes',
          status: args.pairedOwner ? 'pass' : 'warn',
          label: copy.checkImScopes,
          detail: args.pairedOwner
            ? copy.feishuImScopesPass(scopesList)
            : copy.feishuImScopesUnpairedWarn(scopesList),
          actionUrl: consoleUrl
        })
      } catch (err) {
        const missing = err instanceof FeishuApiError ? [...err.missingScopes] : []
        const requiredScopeSet = new Set<string>(FEISHU_REQUIRED_SCOPES)
        const missingRequired = missing.filter((s) => requiredScopeSet.has(s))
        const isScopeErr = err instanceof FeishuApiError && err.category === 'missing_scope'
        // Only treat missing scopes in FEISHU_REQUIRED_SCOPES (or unspecified missing_scope) as hard fail;
        // optional group-list scopes (`im:chat` / `im:chat:readonly`) downgrade to warn so 1:1 DM bots stay green.
        const isRequiredScopeFail =
          isScopeErr && (missing.length === 0 || missingRequired.length > 0)
        if (isRequiredScopeFail) {
          for (const s of missingRequired.length > 0 ? missingRequired : missing) {
            missingSet.add(s)
          }
        }
        checks.push({
          id: 'im_scopes',
          status: isRequiredScopeFail ? 'fail' : 'warn',
          label: copy.checkImScopes,
          detail: isRequiredScopeFail
            ? redact(err instanceof Error ? err.message : String(err))
            : args.pairedOwner
              ? copy.feishuImScopesPass(scopesList)
              : copy.feishuImScopesUnpairedWarn(scopesList),
          ...(isRequiredScopeFail && missing.length > 0 ? { missingScopes: missing } : {}),
          actionUrl: (err instanceof FeishuApiError && err.permissionUrl) || consoleUrl
        })
      }
    } else {
      checks.push({
        id: 'im_scopes',
        status: 'warn',
        label: copy.checkImScopes,
        detail: copy.feishuImScopesUnpairedWarn(scopesList),
        actionUrl: consoleUrl
      })
    }
  } else {
    checks.push({ id: 'im_scopes', status: 'skipped', label: copy.checkImScopes })
  }

  if (tokenOk) {
    const ctrl = new AbortController()
    const onAbort = () => ctrl.abort(args.signal?.reason)
    if (args.signal?.aborted) {
      ctrl.abort(args.signal.reason)
    } else {
      args.signal?.addEventListener('abort', onAbort, { once: true })
    }
    try {
      const ep = await fetchFeishuWsEndpoint({
        baseUrl: resolveFeishuBaseUrl(args.domain, args.customBaseUrl),
        customBaseUrl: args.customBaseUrl,
        appId: args.appId,
        appSecret: args.appSecret,
        allowPrivateNetwork: args.allowPrivateNetwork,
        useSystemProxy: args.useSystemProxy,
        fetchUpstream: args.fetchUpstream,
        signal: ctrl.signal,
        locale: args.locale === 'en' ? 'en' : 'zh',
        redactSecret: redact
      })
      checks.push({
        id: 'ws_long_connection',
        status: 'pass',
        label: copy.checkWsConnection,
        detail: copy.feishuWsReady(ep.serviceId)
      })
    } catch (err) {
      const missing = err instanceof FeishuApiError ? [...err.missingScopes] : []
      for (const s of missing) { missingSet.add(s) }
      checks.push({
        id: 'ws_long_connection',
        status: 'fail',
        label: copy.checkWsConnection,
        detail: redact(err instanceof Error ? err.message : String(err)),
        ...(missing.length > 0 ? { missingScopes: missing } : {}),
        actionUrl: consoleUrl
      })
    } finally {
      args.signal?.removeEventListener('abort', onAbort)
    }
  } else {
    checks.push({ id: 'ws_long_connection', status: 'skipped', label: copy.checkWsConnection })
  }

  checks.push({
    id: 'owner_pairing',
    status: args.pairedOwner ? 'pass' : 'warn',
    label: copy.checkOwnerPairing,
    detail: args.pairedOwner
      ? copy.feishuPairedDetail(args.pairedOwner.ownerDisplayName || args.pairedOwner.ownerUserId, scopesList)
      : copy.feishuUnpairedDetail(scopesList),
    actionUrl: consoleUrl
  })

  const hasFail = checks.some((c) => c.status === 'fail')
  const missingScopes = Array.from(missingSet)
  const summary = hasFail
    ? missingScopes.length > 0
      ? copy.feishuMissingScopesSummary(missingScopes.join(', '))
      : (checks.find((c) => c.status === 'fail')?.detail ?? copy.feishuFailedSummary)
    : args.pairedOwner
      ? copy.feishuHealthyPaired
      : copy.feishuHealthyUnpaired

  return {
    channel: 'feishu',
    checkedAt,
    ok: !hasFail,
    summary,
    ...(botIdentity ? { botIdentity } : {}),
    ...(missingScopes.length > 0 ? { missingScopes } : {}),
    consoleUrl,
    checks
  }
}
