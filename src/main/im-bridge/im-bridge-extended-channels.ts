// Coordinator for extended IM channels (BlockedRingBuffer, DingTalk Stream, Email Draft-Only, Opt-In WeChat iLink).
import { join } from 'node:path'
import {
  DingTalkChannelStoredConfigSchema,
  EmailDraftChannelStoredConfigSchema,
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
import {
  dispatchDingTalkInboundMessage,
  sendDingTalkAttachmentWithDlp,
  type ExtendedImPipelineDeps
} from './im-bridge-extended-dispatch'
import { applyWeixinConfigUpdate, createWiredWeixinClient } from './im-bridge-extended-weixin'
import type { ImBridgePairingStore } from './im-bridge-pairing-store'
import type { WeixinIlinkClient } from './weixin-ilink-client'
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
  private pipeline: ExtendedImPipelineDeps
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
      pipeline?: ExtendedImPipelineDeps
      pairing?: Pick<ImBridgePairingStore, 'verifyPairingCode'>
      onApprovedDmChat?: (channel: ImBridgeChannelId, dmChatId: string, senderUserId: string) => void
      createDingTalkClient?: (opts: ConstructorParameters<typeof DingTalkStreamClient>[0]) => DingTalkStreamClient
      createWeixinClient?: (opts: ConstructorParameters<typeof WeixinIlinkClient>[0]) => WeixinIlinkClient
    }
  ) {
    const dir = deps.dataDir ?? defaultModelFabricDataDir()
    this.cfgPath = join(dir, EXT_CFG_FILE)
    this.vault = createModelFabricKeyVault(join(dir, EXT_VAULT_FILE))
    this.pipeline = deps.pipeline ?? {}
    this.emailService = new EmailDraftBridgeService({ dataDir: dir, collectSecrets: () => this.allSecrets() })
  }

  setPipeline(pipeline: ExtendedImPipelineDeps): void { this.pipeline = pipeline }

  async allSecrets(): Promise<string[]> {
    const [base, ext] = await Promise.all([
      this.deps.collectSecrets().catch(() => []),
      this.vault.listAllSecrets ? this.vault.listAllSecrets().catch(() => []) : Promise.resolve([])
    ])
    return [...new Set([...base, ...ext])]
  }

  readConfig = (): Promise<ExtendedConfigFile> => readExtendedConfigFile(this.cfgPath)
  private saveConfig = (next: ExtendedConfigFile): Promise<void> => writeExtendedConfigFile(this.cfgPath, next)

  async reconcileAll(): Promise<void> {
    const cfg = await this.readConfig()
    await Promise.all([
      this.reconcileDingTalk(cfg.dingtalk),
      this.reconcileEmailDraft(cfg.emailDraft),
      this.reconcileWeixin(cfg.weixinIlink)
    ])
    this.deps.notifyChanged()
  }

  notifyHostWake(): void {
    this.dingtalkClient?.notifyHostWake()
    void this.readConfig()
      .then((cfg) => (cfg.weixinIlink.enabled && cfg.weixinIlink.experimentalWeixinConsentAccepted && !this.weixinClient ? this.reconcileWeixin(cfg.weixinIlink) : undefined))
      .catch(() => undefined)
  }

  async approveBlockedSender(
    configStore: ImBridgeConfigStore,
    input: { channel: ImBridgeChannelId; kind: 'user' | 'group'; id: string }
  ): Promise<void> {
    const blocked = this.blockedSenders.list(input.channel).find((e) => e.kind === input.kind && e.id === input.id)
    this.blockedSenders.remove(input.channel, input.kind, input.id)
    if (input.channel === 'feishu' || input.channel === 'telegram') {
      const { config } = await configStore.readConfig()
      const field = input.kind === 'group' ? 'allowedChatIds' : 'allowedUserIds'
      const cur = config[input.channel][field] ?? []
      if (!cur.includes(input.id)) { await configStore.updateChannel(input.channel, { [field]: [...cur, input.id] }) }
      if (input.kind === 'user' && blocked?.chatId) {
        this.deps.onApprovedDmChat?.(input.channel, blocked.chatId, input.id)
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

  async reconcileDingTalk(cfgOverride?: DingTalkChannelStoredConfig): Promise<void> {
    const cfg = cfgOverride ?? (await this.readConfig()).dingtalk
    this.dingtalkClient?.stop(); this.dingtalkClient = null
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
    const factory = this.deps.createDingTalkClient ?? ((o) => new DingTalkStreamClient(o))
    const client = factory({
      clientId: cfg.clientId, clientSecret: secret, allowPrivateNetwork: cfg.allowPrivateNetwork,
      collectSecrets: () => this.allSecrets(),
      callbacks: {
        onStatus: (state, err) => {
          this.states.dingtalk = { ...this.states.dingtalk, enabled: true, configured: true, state, ...(state === 'connected' ? { connectedAt: Date.now(), lastError: undefined } : {}), ...(err ? { lastError: err } : {}) }
          this.deps.notifyChanged()
        },
        onMessage: async (msg) => {
          this.states.dingtalk.lastInboundAt = Date.now(); this.deps.notifyChanged()
          const latest = (await this.readConfig()).dingtalk
          await dispatchDingTalkInboundMessage({
            msg, cfg: latest, client, blockedSenders: this.blockedSenders,
            collectSecrets: () => this.allSecrets(), notifyChanged: this.deps.notifyChanged, pipeline: this.pipeline
          })
        }
      }
    })
    this.dingtalkClient = client
    client.start()
  }

  assertDingTalkAttachmentAllowed(bytes: Uint8Array, fileName: string, secrets?: readonly string[]): Promise<{ allowed: true }> {
    if (!this.dingtalkClient) { throw new Error('DingTalk Stream client is not connected.') }
    return sendDingTalkAttachmentWithDlp({ client: this.dingtalkClient, bytes, fileName, secrets })
  }

  private async reconcileEmailDraft(cfg: EmailDraftChannelStoredConfig): Promise<void> {
    const secret = await this.vault.getKey('email-draft', 'imap-password').catch(() => null)
    const configured = Boolean(cfg.imapHost && cfg.username && secret)
    this.states.emailDraft = {
      channel: 'emailDraft', enabled: cfg.enabled, configured,
      state: !cfg.enabled ? 'disabled' : configured ? 'ready' : 'error',
      ...(cfg.enabled && !configured ? { lastError: 'IMAP host, username, and password are required.' } : {})
    }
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
    if (patch.password === null) { await this.vault.deleteKey('email-draft', 'imap-password') }
    else if (typeof patch.password === 'string' && patch.password.trim()) {
      await this.vault.setKey('email-draft', 'imap-password', patch.password.trim())
    }
    await this.saveConfig({ ...cfg, emailDraft: next })
    await this.reconcileEmailDraft(next)
    this.deps.notifyChanged()
  }

  private buildWeixinClient(cfg: WeixinIlinkChannelStoredConfig, token: string | null): WeixinIlinkClient {
    return createWiredWeixinClient({
      cfg, token, vault: this.vault, blockedSenders: this.blockedSenders,
      stateRef: () => this.states.weixinIlink,
      setState: (s) => { this.states.weixinIlink = s },
      readConfig: this.readConfig, saveConfig: this.saveConfig,
      allSecrets: () => this.allSecrets(), notifyChanged: this.deps.notifyChanged,
      getPipeline: () => this.pipeline, pairing: this.deps.pairing, factory: this.deps.createWeixinClient
    })
  }

  async reconcileWeixin(cfgOverride?: WeixinIlinkChannelStoredConfig): Promise<void> {
    const cfg = cfgOverride ?? (await this.readConfig()).weixinIlink
    this.weixinClient?.stop(); this.weixinClient = null
    const token = await this.vault.getKey('weixin-ilink', 'bot-token').catch(() => null)
    const configured = Boolean(token && cfg.experimentalWeixinConsentAccepted)
    if (!cfg.enabled || !cfg.experimentalWeixinConsentAccepted) {
      this.states.weixinIlink = { channel: 'weixinIlink', enabled: false, configured, state: 'disabled' }
      return
    }
    if (!token) {
      this.states.weixinIlink = { channel: 'weixinIlink', enabled: true, configured: false, state: 'disconnected', lastError: 'Scan WeChat iLink QR code to connect.' }
      return
    }
    const client = this.buildWeixinClient(cfg, token)
    this.weixinClient = client
    this.states.weixinIlink = { channel: 'weixinIlink', enabled: true, configured: true, state: 'connecting' }
    client.start()
  }

  async updateWeixin(patch: Record<string, unknown>): Promise<void> {
    const cfg = await this.readConfig()
    const next = await applyWeixinConfigUpdate({ cfg, patch, vault: this.vault })
    await this.saveConfig({ ...cfg, weixinIlink: next })
    await this.reconcileWeixin(next)
    this.deps.notifyChanged()
  }

  async handleWeixinQrAction(action: 'start' | 'poll' | 'logout'): Promise<WeixinQrLoginState> {
    const cfg = await this.readConfig()
    if (action === 'logout') {
      this.weixinClient?.stop(); this.weixinClient = null
      await this.vault.deleteKey('weixin-ilink', 'bot-token')
      await this.saveConfig({ ...cfg, weixinIlink: { ...cfg.weixinIlink, enabled: false, pairedOwner: null } })
      this.states.weixinIlink = { channel: 'weixinIlink', enabled: false, configured: false, state: 'disabled' }
      this.deps.notifyChanged()
      return { status: 'idle' }
    }
    assertWeixinExperimentalConsent(cfg.weixinIlink.experimentalWeixinConsentAccepted)
    if (!this.weixinClient) {
      const token = await this.vault.getKey('weixin-ilink', 'bot-token').catch(() => null)
      this.weixinClient = this.buildWeixinClient(cfg.weixinIlink, token)
    }
    const res = action === 'start' ? await this.weixinClient.startQrLogin() : await this.weixinClient.pollQrLoginStatus()
    if (action === 'poll' && res.status === 'confirmed') {
      const refreshed = await this.readConfig()
      if (refreshed.weixinIlink.enabled) { this.weixinClient.start() }
    }
    return res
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
