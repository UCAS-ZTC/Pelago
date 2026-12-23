// On-demand live diagnostics runner for Feishu & Telegram IM Bridge channels (trilingual).
import type { ImChannelDiagnosticReport } from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { buildFeishuConsoleAuthUrl, probeFeishuBridgeDiagnostics } from './feishu-api-diagnostics'
import { FeishuRestClient } from './feishu-rest-client'
import { TELEGRAM_IM_BOT_COMMANDS } from './im-bridge-channel-delivery'
import type { ImBridgeConfigStore } from './im-bridge-config-store'
import { imDiagCopy } from './im-bridge-diagnostics-i18n'
import type { ImBridgeLocale } from './im-bridge-i18n'
import { withTotalTimeoutSignal } from './im-bridge-multipart'
import { createImUpstreamFetch } from './im-bridge-proxy-fetch'
import { probeTelegramBridgeDiagnostics } from './telegram-bot-diagnostics'
import { TelegramBotRpcTransport } from './telegram-bot-rpc'

const DIAGNOSE_TIMEOUT_MS = 20_000

export async function runImBridgeChannelDiagnostic(
  deps: {
    configStore: ImBridgeConfigStore
    getLocale: () => ImBridgeLocale
    onTelegramCommandSync?: (sync: { ok: boolean; count: number; error?: string }) => void
  },
  channel: ImBridgeChannelId
): Promise<ImChannelDiagnosticReport> {
  const [{ config }, secret] = await Promise.all([
    deps.configStore.readConfig(),
    deps.configStore.vault.getSecret(channel).catch(() => null)
  ])
  const locale = deps.getLocale()
  const copy = imDiagCopy(locale)
  const checkedAt = Date.now()
  const bounded = withTotalTimeoutSignal(undefined, DIAGNOSE_TIMEOUT_MS)
  try {
    if (channel === 'feishu') {
      const cfg = config.feishu
      const consoleUrl = buildFeishuConsoleAuthUrl(cfg.domain, cfg.appId)
      if (!cfg.appId || !secret) {
        return {
          channel: 'feishu',
          checkedAt,
          ok: false,
          summary: copy.feishuMissingCredsSummary,
          consoleUrl,
          checks: [
            {
              id: 'credentials',
              status: 'fail',
              label: copy.checkCredentials,
              detail: copy.feishuMissingCredsDetail,
              actionUrl: consoleUrl
            }
          ]
        }
      }
      const useSystemProxy = cfg.useSystemProxy !== false
      const fetchUpstream = createImUpstreamFetch({ useSystemProxy })
      const rest = new FeishuRestClient({
        appId: cfg.appId,
        appSecret: secret,
        domain: cfg.domain,
        customBaseUrl: cfg.customBaseUrl,
        allowPrivateNetwork: cfg.allowPrivateNetwork,
        fetchUpstream
      })
      return await probeFeishuBridgeDiagnostics({
        rest,
        appId: cfg.appId,
        appSecret: secret,
        domain: cfg.domain,
        customBaseUrl: cfg.customBaseUrl,
        allowPrivateNetwork: cfg.allowPrivateNetwork,
        useSystemProxy,
        fetchUpstream,
        pairedOwner: cfg.pairedOwner,
        locale,
        signal: bounded.signal
      })
    }

    const cfg = config.telegram
    if (!secret) {
      return {
        channel: 'telegram',
        checkedAt,
        ok: false,
        summary: copy.telegramMissingTokenSummary,
        checks: [
          {
            id: 'bot_token',
            status: 'fail',
            label: copy.checkBotToken,
            detail: copy.telegramMissingTokenDetail
          }
        ]
      }
    }
    const fetchUpstream = createImUpstreamFetch({ useSystemProxy: cfg.useSystemProxy })
    const rpc = new TelegramBotRpcTransport({
      botToken: secret,
      customBaseUrl: cfg.customBaseUrl,
      allowPrivateNetwork: cfg.allowPrivateNetwork,
      fetchUpstream
    })
    return await probeTelegramBridgeDiagnostics({
      rpc,
      commands: TELEGRAM_IM_BOT_COMMANDS,
      pairedOwner: cfg.pairedOwner,
      locale,
      syncCommands: cfg.enabled,
      onCommandSyncResult: deps.onTelegramCommandSync,
      signal: bounded.signal
    })
  } finally {
    bounded.dispose()
  }
}
