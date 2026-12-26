// Config persistence & snapshot builder helpers for extended IM channels (DingTalk, Email Draft-Only, WeChat iLink).
import {
  defaultDingTalkConfig,
  defaultEmailDraftConfig,
  defaultWeixinIlinkConfig,
  DingTalkChannelStoredConfigSchema,
  EmailDraftChannelStoredConfigSchema,
  WeixinIlinkChannelStoredConfigSchema,
  type DingTalkChannelStoredConfig,
  type EmailDraftChannelStoredConfig,
  type ExtendedChannelRuntimeStatus,
  type ImBridgeExtendedSnapshotSection,
  type WeixinIlinkChannelStoredConfig
} from '../../shared/im-bridge/im-bridge-extended-schemas'
import { maskImSecretTail } from '../../shared/im-bridge/im-bridge-schemas'
import { readLastGoodJson, writeLastGoodJson } from '../model-fabric/lastgood-json-file'
import type { ModelFabricKeyVault } from '../model-fabric/model-fabric-key-vault'

export type ExtendedConfigFile = {
  version: 1
  dingtalk: DingTalkChannelStoredConfig
  emailDraft: EmailDraftChannelStoredConfig
  weixinIlink: WeixinIlinkChannelStoredConfig
}

export function defaultExtendedConfig(): ExtendedConfigFile {
  return {
    version: 1,
    dingtalk: defaultDingTalkConfig(),
    emailDraft: defaultEmailDraftConfig(),
    weixinIlink: defaultWeixinIlinkConfig()
  }
}

export function validateExtendedConfig(parsed: unknown): ExtendedConfigFile | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { return null }
  const r = parsed as Record<string, unknown>
  if (r.version !== 1) { return null }
  const dt = DingTalkChannelStoredConfigSchema.safeParse(r.dingtalk ?? defaultDingTalkConfig())
  const em = EmailDraftChannelStoredConfigSchema.safeParse(r.emailDraft ?? defaultEmailDraftConfig())
  const wx = WeixinIlinkChannelStoredConfigSchema.safeParse(r.weixinIlink ?? defaultWeixinIlinkConfig())
  if (!dt.success || !em.success || !wx.success) { return null }
  return { version: 1, dingtalk: dt.data, emailDraft: em.data, weixinIlink: wx.data }
}

export async function readExtendedConfigFile(cfgPath: string): Promise<ExtendedConfigFile> {
  const read = await readLastGoodJson(cfgPath, validateExtendedConfig)
  return read.status === 'missing' ? defaultExtendedConfig() : read.value
}

export async function writeExtendedConfigFile(cfgPath: string, next: ExtendedConfigFile): Promise<void> {
  await writeLastGoodJson(cfgPath, next, validateExtendedConfig)
}

export async function buildExtendedChannelsSnapshot(args: {
  cfg: ExtendedConfigFile
  vault: ModelFabricKeyVault
  states: Record<'dingtalk' | 'emailDraft' | 'weixinIlink', ExtendedChannelRuntimeStatus>
  pendingDraftCount: number
  inboxCount: number
  weixinCooldownUntil?: number
}): Promise<ImBridgeExtendedSnapshotSection> {
  const [dtSec, emSec, wxSec] = await Promise.all([
    args.vault.getKey('dingtalk', 'client-secret').catch(() => null),
    args.vault.getKey('email-draft', 'imap-password').catch(() => null),
    args.vault.getKey('weixin-ilink', 'bot-token').catch(() => null)
  ])
  const { cfg, states } = args
  const dtConfigured = Boolean(cfg.dingtalk.clientId && dtSec)
  const emConfigured = Boolean(cfg.emailDraft.imapHost && cfg.emailDraft.username && emSec)
  const wxConfigured = Boolean(wxSec && cfg.weixinIlink.experimentalWeixinConsentAccepted)
  return {
    dingtalk: {
      ...cfg.dingtalk,
      hasSecret: Boolean(dtSec),
      ...(dtSec ? { secretTail: maskImSecretTail(dtSec) } : {})
    },
    emailDraft: {
      ...cfg.emailDraft,
      hasSecret: Boolean(emSec),
      ...(emSec ? { secretTail: maskImSecretTail(emSec) } : {})
    },
    weixinIlink: {
      ...cfg.weixinIlink,
      hasSecret: Boolean(wxSec),
      ...(wxSec ? { secretTail: maskImSecretTail(wxSec) } : {})
    },
    extendedStatuses: {
      dingtalk: {
        ...states.dingtalk,
        enabled: cfg.dingtalk.enabled,
        configured: dtConfigured,
        state: cfg.dingtalk.enabled ? states.dingtalk.state : 'disabled'
      },
      emailDraft: {
        ...states.emailDraft,
        enabled: cfg.emailDraft.enabled,
        configured: emConfigured,
        state: !cfg.emailDraft.enabled
          ? 'disabled'
          : !emConfigured
            ? 'error'
            : states.emailDraft.state === 'error'
              ? 'error'
              : 'ready',
        pendingDraftCount: args.pendingDraftCount,
        inboxCount: args.inboxCount
      },
      weixinIlink: {
        ...states.weixinIlink,
        enabled: cfg.weixinIlink.enabled,
        configured: wxConfigured,
        state: cfg.weixinIlink.enabled ? states.weixinIlink.state : 'disabled',
        ...(args.weixinCooldownUntil ? { cooldownUntil: args.weixinCooldownUntil } : {})
      }
    }
  }
}
