// Coordinator for extended IM channels (BlockedRingBuffer, DingTalk Stream, Email Draft-Only, Opt-In WeChat iLink).
import { join } from 'node:path'
import {
  DingTalkChannelStoredConfigSchema,
  EmailDraftChannelStoredConfigSchema,
  WeixinIlinkChannelStoredConfigSchema,
  type DingTalkChannelStoredConfig,
  type EmailDraftChannelStoredConfig,
  type EmailDraftRecord,
  type ExtendedChannelRuntimeStatus,
  type ImBridgeExtendedSnapshotSection,
  type WeixinIlinkChannelStoredConfig,
  type WeixinQrLoginState
} from '../../shared/im-bridge/im-bridge-extended-schemas'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import {
  createModelFabricKeyVault,
  defaultModelFabricDataDir,
  type ModelFabricKeyVault
} from '../model-fabric/model-fabric-key-vault'
import { DingTalkStreamClient } from './dingtalk-stream-client'
import { EmailDraftBridgeService } from './email-draft-bridge-service'
import { BlockedRingBuffer } from './im-bridge-blocked-ring-buffer'
import type { ImBridgeConfigStore } from './im-bridge-config-store'
import {
  buildExtendedChannelsSnapshot,
  readExtendedConfigFile,
  writeExtendedConfigFile,
  type ExtendedConfigFile
} from './im-bridge-extended-config'
import { WeixinIlinkClient } from './weixin-ilink-client'
import { assertWeixinExperimentalConsent } from './weixin-ilink-crypto'

const EXT_CFG_FILE = 'pelago-im-bridge-extended.json'
const EXT_VAULT_FILE = 'pelago-im-bridge-ext-keys.enc'

export class ImBridgeExtendedChannels {
  readonly blockedSenders = new BlockedRingBuffer(10)
  readonly emailService: EmailDraftBridgeService
  private readonly cfgPath: string
  private readonly vault: ModelFabricKeyVault
  private dingtalkClient: DingTalkStreamClient | null = null
  private weixinClient: WeixinIlinkClient | null = null
  private readonly states: Record<'dingtalk' | 'emailDraft' | 'weixinIlink', ExtendedChannelRuntimeStatus> = {
    dingtalk: { channel: 'dingtalk', enabled: false, configured: false, state: 'disabled' },
    emailDraft: { channel: 'emailDraft', enabled: false, configured: false, state: 'disabled' },
    weixinIlink: { channel: 'weixinIlink', enabled: false, configured: false, state: 'disabled' }
  }

  constructor(
    private readonly deps: {
      dataDir?: string
      collectSecrets: () => Promise<string[]>
      notifyChanged: () => void
    }
  ) {
    const dir = deps.dataDir ?? defaultModelFabricDataDir()
    this.cfgPath = join(dir, EXT_CFG_FILE)
    this.vault = createModelFabricKeyVault(join(dir, EXT_VAULT_FILE))
    this.emailService = new EmailDraftBridgeService({
      dataDir: dir,
      collectSecrets: () => this.allSecrets()
    })
  }

  async allSecrets(): Promise<string[]> {
    const [base, ext] = await Promise.all([
      this.deps.collectSecrets().catch(() => []),
      this.vault.listAllSecrets ? this.vault.listAllSecrets().catch(() => []) : Promise.resolve([])
    ])
    return [...new Set([...base, ...ext])]
  }

  readConfig = (): Promise<ExtendedConfigFile> => readExtendedConfigFile(this.cfgPath)
  private saveConfig = (next: ExtendedConfigFile): Promise<void> => writeExtendedConfigFile(this.cfgPath, next)

  async approveBlockedSender(
    configStore: ImBridgeConfigStore,
    input: { channel: ImBridgeChannelId; kind: 'user' | 'group'; id: string }
  ): Promise<void> {
    this.blockedSenders.remove(input.channel, input.kind, input.id)
    if (input.channel === 'feishu') {
      const { config } = await configStore.readConfig()
      const field = input.kind === 'group' ? 'allowedChatIds' : 'allowedUserIds'
      const cur = config.feishu[field] ?? []
      if (!cur.includes(input.id)) {
        await configStore.updateChannel('feishu', { [field]: [...cur, input.id] })
      }
    }
    this.deps.notifyChanged()
  }

  dismissBlockedSender(input: { channel: ImBridgeChannelId; kind: 'user' | 'group'; id: string }): void {
    this.blockedSenders.remove(input.channel, input.kind, input.id)
    this.deps.notifyChanged()
  }

  async updateDingTalk(patch: Record<string, unknown>): Promise<void> {
    const cfg = await this.readConfig()
    const next: DingTalkChannelStoredConfig = DingTalkChannelStoredConfigSchema.parse({
      ...cfg.dingtalk,
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(typeof patch.clientId === 'string' ? { clientId: patch.clientId.trim() } : {}),
      ...(patch.allowPrivateNetwork !== undefined ? { allowPrivateNetwork: Boolean(patch.allowPrivateNetwork) } : {}),
      ...(patch.useSystemProxy !== undefined ? { useSystemProxy: Boolean(patch.useSystemProxy) } : {})
    })
    if (patch.clientSecret === null) { await this.vault.deleteKey('dingtalk', 'client-secret') }
    else if (typeof patch.clientSecret === 'string' && patch.clientSecret.trim()) {
      await this.vault.setKey('dingtalk', 'client-secret', patch.clientSecret.trim())
    }
    await this.saveConfig({ ...cfg, dingtalk: next })
    await this.reconcileDingTalk(next)
    this.deps.notifyChanged()
  }

  private async reconcileDingTalk(cfg: DingTalkChannelStoredConfig): Promise<void> {
    this.dingtalkClient?.stop()
    this.dingtalkClient = null
    const secret = await this.vault.getKey('dingtalk', 'client-secret').catch(() => null)
    const configured = Boolean(cfg.clientId && secret)
    if (!cfg.enabled) {
      this.states.dingtalk = { channel: 'dingtalk', enabled: false, configured, state: 'disabled' }
      return
    }
    if (!configured || !secret) {
      this.states.dingtalk = { channel: 'dingtalk', enabled: true, configured: false, state: 'error', lastError: 'DingTalk Client ID and Client Secret are required.' }
      return
    }
    const client = new DingTalkStreamClient({
      clientId: cfg.clientId, clientSecret: secret, allowPrivateNetwork: cfg.allowPrivateNetwork,
      collectSecrets: () => this.allSecrets(),
      callbacks: {
        onStatus: (state, err) => {
          this.states.dingtalk = {
            ...this.states.dingtalk, enabled: true, configured: true, state,
            ...(state === 'connected' ? { connectedAt: Date.now(), lastError: undefined } : {}),
            ...(err ? { lastError: err } : {})
          }
          this.deps.notifyChanged()
        },
        onMessage: async () => { this.states.dingtalk.lastInboundAt = Date.now(); this.deps.notifyChanged() }
      }
    })
    this.dingtalkClient = client
    client.start()
  }

  async updateEmailDraft(patch: Record<string, unknown>): Promise<void> {
    const cfg = await this.readConfig()
    const next: EmailDraftChannelStoredConfig = EmailDraftChannelStoredConfigSchema.parse({
      ...cfg.emailDraft,
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(typeof patch.imapHost === 'string' ? { imapHost: patch.imapHost.trim() } : {}),
      ...(typeof patch.imapPort === 'number' ? { imapPort: patch.imapPort } : {}),
      ...(patch.imapSecure !== undefined ? { imapSecure: Boolean(patch.imapSecure) } : {}),
      ...(typeof patch.username === 'string' ? { username: patch.username.trim() } : {}),
      ...(typeof patch.pollIntervalSec === 'number' ? { pollIntervalSec: patch.pollIntervalSec } : {}),
      draftOnly: true
    })
    if (patch.userAddress === null) { delete next.userAddress }
    else if (typeof patch.userAddress === 'string' && patch.userAddress.trim()) { next.userAddress = patch.userAddress.trim() }
    if (patch.password === null) { await this.vault.deleteKey('emailDraft', 'imap-password') }
    else if (typeof patch.password === 'string' && patch.password.trim()) {
      await this.vault.setKey('emailDraft', 'imap-password', patch.password.trim())
    }
    await this.saveConfig({ ...cfg, emailDraft: next })
    const secret = await this.vault.getKey('emailDraft', 'imap-password').catch(() => null)
    const configured = Boolean(next.imapHost && next.username && secret)
    this.states.emailDraft = {
      channel: 'emailDraft', enabled: next.enabled, configured,
      state: !next.enabled ? 'disabled' : configured ? 'connected' : 'error',
      ...(next.enabled && !configured ? { lastError: 'IMAP host, username, and password are required.' } : {})
    }
    this.deps.notifyChanged()
  }

  async updateWeixin(patch: Record<string, unknown>): Promise<void> {
    const cfg = await this.readConfig()
    const consent = patch.experimentalWeixinConsentAccepted !== undefined
      ? Boolean(patch.experimentalWeixinConsentAccepted) : cfg.weixinIlink.experimentalWeixinConsentAccepted
    const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : cfg.weixinIlink.enabled
    if (nextEnabled) { assertWeixinExperimentalConsent(consent) }
    const next: WeixinIlinkChannelStoredConfig = WeixinIlinkChannelStoredConfigSchema.parse({
      ...cfg.weixinIlink,
      enabled: consent ? nextEnabled : false,
      experimentalWeixinConsentAccepted: consent,
      ...(consent && !cfg.weixinIlink.experimentalWeixinConsentAcceptedAt ? { experimentalWeixinConsentAcceptedAt: Date.now() } : {})
    })
    if (patch.baseUrl === null) { delete next.baseUrl }
    else if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) { next.baseUrl = patch.baseUrl.trim() }
    await this.saveConfig({ ...cfg, weixinIlink: next })
    if (!next.enabled) {
      this.weixinClient?.stop(); this.weixinClient = null
      this.states.weixinIlink = {
        channel: 'weixinIlink', enabled: false,
        configured: Boolean(await this.vault.getKey('weixinIlink', 'bot-token').catch(() => null)),
        state: 'disabled'
      }
    }
    this.deps.notifyChanged()
  }

  async handleWeixinQrAction(action: 'start' | 'poll' | 'logout'): Promise<WeixinQrLoginState> {
    const cfg = await this.readConfig()
    if (action === 'logout') {
      this.weixinClient?.stop(); this.weixinClient = null
      await this.vault.deleteKey('weixinIlink', 'bot-token')
      await this.saveConfig({ ...cfg, weixinIlink: { ...cfg.weixinIlink, enabled: false, pairedOwner: null } })
      this.deps.notifyChanged()
      return { status: 'idle' }
    }
    assertWeixinExperimentalConsent(cfg.weixinIlink.experimentalWeixinConsentAccepted)
    if (!this.weixinClient) {
      const token = await this.vault.getKey('weixinIlink', 'bot-token').catch(() => null)
      this.weixinClient = new WeixinIlinkClient({
        experimentalWeixinConsentAccepted: true, baseUrl: cfg.weixinIlink.baseUrl,
        credentials: token ? { botToken: token, baseUrl: cfg.weixinIlink.baseUrl ?? 'https://ilinkai.weixin.qq.com', botId: cfg.weixinIlink.botId ?? '', userId: cfg.weixinIlink.userId ?? '' } : null,
        collectSecrets: () => this.allSecrets(),
        onCredentials: async (creds) => {
          await this.vault.setKey('weixinIlink', 'bot-token', creds.botToken)
          const cur = await this.readConfig()
          await this.saveConfig({ ...cur, weixinIlink: { ...cur.weixinIlink, botId: creds.botId, userId: creds.userId, baseUrl: creds.baseUrl } })
          this.deps.notifyChanged()
        },
        onStatus: (state, err) => {
          this.states.weixinIlink = { ...this.states.weixinIlink, state, ...(err ? { lastError: err } : {}) }
          this.deps.notifyChanged()
        }
      })
    }
    return action === 'start' ? this.weixinClient.startQrLogin() : this.weixinClient.pollQrLoginStatus()
  }

  listEmailDrafts = (): Promise<EmailDraftRecord[]> => this.emailService.listDrafts()

  async buildSnapshotSection(): Promise<ImBridgeExtendedSnapshotSection> {
    const [cfg, drafts, inbox] = await Promise.all([
      this.readConfig(), this.emailService.listDrafts().catch(() => []), this.emailService.listInbox(200).catch(() => [])
    ])
    return buildExtendedChannelsSnapshot({
      cfg, vault: this.vault, states: this.states, pendingDraftCount: drafts.length, inboxCount: inbox.length,
      weixinCooldownUntil: this.weixinClient?.isInStaleTokenCooldown() ? this.weixinClient.getCooldownUntil() : undefined
    })
  }

  dispose(): void {
    this.dingtalkClient?.stop(); this.dingtalkClient = null
    this.weixinClient?.stop(); this.weixinClient = null
  }
}
