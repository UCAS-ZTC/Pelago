// End-to-end W2-07 wiring & security regression tests (DingTalk, WeChat iLink, Email Draft, Cloud TTS, Feishu/TG allowlist/topic/guard).
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type WebSocket from 'ws'
import { setSecretStore } from '../../shared/secure-storage/secret-store'
import { executeDirectCollabTool } from '../pelago-direct/pelago-direct-collab-executor'
import { PELAGO_IM_BRIDGE_METHODS } from '../runtime/rpc/methods/pelago-im-bridge-methods'
import { CloudTtsService } from '../speech/tts/cloud-tts-service'
import { createCloudTtsStore } from '../speech/tts/cloud-tts-store'
import { DingTalkStreamClient } from './dingtalk-stream-client'
import { EmailAutonomousSendBlockedError } from './email-draft-bridge-service'
import { FeishuTopicSessionRouter } from './feishu-topic-isolation'
import { deliverImTextOrMarkdown } from './im-bridge-channel-delivery'
import { createImBridgeConfigStore } from './im-bridge-config-store'
import { ImBridgeExtendedChannels } from './im-bridge-extended-channels'
import { OutboundDlpBlockedError } from './im-bridge-outbound-dlp'
import { dispatchInboundImMessage } from './im-bridge-owner-dispatch'
import { isVerifiedPairedOwnerMessage, ImBridgePairingStore } from './im-bridge-pairing-store'
import { ImBridgeChatRouter } from './im-bridge-chat-router'
import {
  ApprovedDmChatRegistry,
  createScopedBotChatEnsurer,
  verifyImOwnerTarget
} from './im-bridge-scoped-sessions'
import { createRuntimeImBridgeChatRouter } from './im-bridge-runtime-wiring'
import { deliverCompletedImReplies } from './im-bridge-turn-delivery'
import { deliverRuntimeImTurnReply } from './im-bridge-turn-reply-voice'
import { TelegramGroupContinueGuard } from './telegram-group-guard'
import { WeixinIlinkClient } from './weixin-ilink-client'
import { WeixinConsentRequiredError } from './weixin-ilink-crypto'

const tempDirs: string[] = []
beforeEach(() => {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
})
afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

const makeSecret = (tag: string) => ['pelago', tag, 'secret', '44556677'].join('_')

class FakeWs extends EventEmitter {
  readyState = 1
  sent: string[] = []
  send(data: string) { this.sent.push(String(data)) }
  ping() {}
  terminate() { this.readyState = 3 }
}

describe('W2-07 Live Wiring & Security Regressions', () => {
  it('P0-4: wires DingTalk Stream onMessage into command/approval/chat pipeline, ActionCard/Markdown DLP & wake reconcile', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-dt-live-'))
    tempDirs.push(dir)
    const fakeWs = new FakeWs()
    const webhooks: { msgtype?: string; markdown?: { text?: string }; actionCard?: { title?: string } }[] = []
    let wakeCalls = 0
    const vaultSecret = makeSecret('ding')

    const extended = new ImBridgeExtendedChannels({
      dataDir: dir,
      collectSecrets: async () => [vaultSecret],
      notifyChanged: () => undefined,
      pipeline: {
        getCommandRouter: () => ({
          tryHandleOwnerCommand: async (msg) => {
            if (msg.text === '/approvals') {
              return { handled: true as const, replyText: 'Pending: /approve p1', markdown: true }
            }
            if (msg.text === '/status') {
              return { handled: true as const, replyText: 'All employees online', markdown: true }
            }
            return null
          }
        }) as never,
        dispatchEmployeeChat: async ({ deliverReply, text }) => {
          await deliverReply({ title: 'Chief', text: `Echo: ${text}` })
          return { ok: true }
        }
      },
      createDingTalkClient: (opts) => {
        const c = new DingTalkStreamClient({
          ...opts,
          fetchUpstream: async ({ url, body }) => {
            if (url.includes('/v1.0/gateway/connections/open')) {
              return new Response(JSON.stringify({ endpoint: 'wss://dt.example/ws', ticket: 't1' }), { status: 200 })
            }
            webhooks.push(JSON.parse(new TextDecoder().decode(body as Uint8Array)))
            return new Response(JSON.stringify({ errcode: 0 }), { status: 200 })
          },
          createWebSocket: () => fakeWs as unknown as WebSocket
        })
        const origWake = c.notifyHostWake.bind(c)
        c.notifyHostWake = () => { wakeCalls += 1; origWake() }
        return c
      }
    })

    // Configure & persist a paired DingTalk owner, then boot via reconcileAll()
    await extended.updateDingTalk({
      enabled: true,
      clientId: 'ding_live',
      clientSecret: ['dt', 'sec', '999'].join('_'),
      allowPrivateNetwork: true
    })
    const cfg = await extended.readConfig()
    cfg.dingtalk.pairedOwner = { ownerUserId: 'staff_owner', dmChatId: 'cid_owner', pairedAt: 100 }
    // Save paired owner via disk file and re-reconcile
    const { writeExtendedConfigFile } = await import('./im-bridge-extended-config')
    await writeExtendedConfigFile(join(dir, 'pelago-im-bridge-extended.json'), cfg)
    await extended.reconcileAll()
    await expect.poll(() => fakeWs.listenerCount('message'), { timeout: 10_000 }).toBeGreaterThan(0)
    fakeWs.emit('open')

    // 1. /status -> Markdown reply
    fakeWs.emit('message', JSON.stringify({
      type: 'CALLBACK',
      headers: { topic: '/v1.0/im/bot/messages/get', messageId: 'm1' },
      data: JSON.stringify({
        msgId: 'd1', conversationId: 'cid_owner', conversationType: '1', senderStaffId: 'staff_owner',
        text: { content: '/status' }, sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=1'
      })
    }))
    // 2. /approvals -> ActionCard reply
    fakeWs.emit('message', JSON.stringify({
      type: 'CALLBACK',
      headers: { topic: '/v1.0/im/bot/messages/get', messageId: 'm2' },
      data: JSON.stringify({
        msgId: 'd2', conversationId: 'cid_owner', conversationType: '1', senderStaffId: 'staff_owner',
        text: { content: '/approvals' }, sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=1'
      })
    }))
    // 3. Employee chat -> Markdown reply
    fakeWs.emit('message', JSON.stringify({
      type: 'CALLBACK',
      headers: { topic: '/v1.0/im/bot/messages/get', messageId: 'm3' },
      data: JSON.stringify({
        msgId: 'd3', conversationId: 'cid_owner', conversationType: '1', senderStaffId: 'staff_owner',
        text: { content: 'Prepare Q4 summary' }, sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=1'
      })
    }))
    await expect.poll(() => webhooks.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(3)

    expect(webhooks.some((p) => p.msgtype === 'markdown' && p.markdown?.text?.includes('All employees online'))).toBe(true)
    expect(webhooks.some((p) => p.msgtype === 'actionCard' && p.actionCard?.title === 'Pelago Approvals')).toBe(true)
    expect(webhooks.some((p) => p.msgtype === 'markdown' && p.markdown?.text?.includes('Echo: Prepare Q4 summary'))).toBe(true)

    // 4. assertDingTalkAttachmentAllowed enforces fail-closed DLP
    await expect(
      extended.assertDingTalkAttachmentAllowed(Buffer.from(`leak=${vaultSecret}`), 'report.txt')
    ).rejects.toBeInstanceOf(OutboundDlpBlockedError)

    // 5. notifyHostWake invokes client wake
    extended.notifyHostWake()
    expect(wakeCalls).toBeGreaterThanOrEqual(1)
    extended.dispose()
  })

  it('P0-5: enforces WeChat iLink SSRF guard, Vault origin/private-net purge fence & live start on QR confirm/restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-wx-live-'))
    tempDirs.push(dir)

    // 1. SSRF protection via default createGuardedUpstreamFetch blocks localhost/private IP
    const ssrfClient = new WeixinIlinkClient({
      experimentalWeixinConsentAccepted: true,
      baseUrl: 'http://127.0.0.1:9',
      allowPrivateNetwork: false
    })
    await expect(ssrfClient.startQrLogin()).rejects.toThrow(/private|loopback|blocked|https/i)

    // 2. Live start on QR confirm & Vault origin-change / allowPrivateNetwork fence
    let startedCount = 0
    let wiredInboundCount = 0
    const sentReplies: string[] = []
    const capturedOptsList: ConstructorParameters<typeof WeixinIlinkClient>[0][] = []

    const extended = new ImBridgeExtendedChannels({
      dataDir: dir,
      collectSecrets: async () => [],
      notifyChanged: () => undefined,
      pipeline: {
        dispatchEmployeeChat: async ({ deliverReply, text }) => {
          wiredInboundCount += 1
          await deliverReply({ title: 'Chief', text: `WX:${text}` })
          return { ok: true }
        }
      },
      createWeixinClient: (opts) => {
        capturedOptsList.push(opts)
        const client = new WeixinIlinkClient({
          ...opts,
          fetchFn: (async (url: string | URL, init?: RequestInit) => {
            const u = String(url)
            if (u.includes('get_bot_qrcode')) {
              return new Response(JSON.stringify({ ret: 0, qrcode: 'qr_1', qrcode_img_content: 'https://qr.example/1' }), { status: 200 })
            }
            if (u.includes('get_qrcode_status')) {
              return new Response(
                JSON.stringify({ status: 'confirmed', bot_token: makeSecret('wx'), baseurl: 'https://ilinkai.weixin.qq.com', ilink_bot_id: 'b1', ilink_user_id: 'u_owner' }),
                { status: 200 }
              )
            }
            if (u.includes('sendmessage')) {
              sentReplies.push(String(init?.body ?? ''))
              return new Response(JSON.stringify({ ret: 0, errcode: 0 }), { status: 200 })
            }
            return new Response(JSON.stringify({ errcode: 0, msgs: [] }), { status: 200 })
          }) as unknown as typeof fetch
        })
        const origStart = client.start.bind(client)
        client.start = () => { startedCount += 1; origStart() }
        return client
      }
    })

    // Consent gate remains strict
    await expect(extended.updateWeixin({ enabled: true })).rejects.toBeInstanceOf(WeixinConsentRequiredError)
    await extended.updateWeixin({ experimentalWeixinConsentAccepted: true, enabled: true })
    await extended.handleWeixinQrAction('start')
    const polled = await extended.handleWeixinQrAction('poll')
    expect(polled.status).toBe('confirmed')
    expect(startedCount).toBe(1)
    const capturedOpts = capturedOptsList.at(-1)
    expect(capturedOpts?.onInboundMessage).toBeDefined()
    expect(capturedOpts?.onPairAttempt).toBeDefined()

    // Inbound message routes into live pipeline and sends reply via WeChat client
    await capturedOpts!.onInboundMessage!({
      messageId: 'wx1', fromUserId: 'u_owner', text: 'Ping WeChat', contextToken: 'ctx1', createTimeMs: Date.now()
    })
    expect(wiredInboundCount).toBe(1)
    expect(sentReplies.some((b) => b.includes('WX:Ping WeChat'))).toBe(true)

    // Origin change or allowPrivateNetwork change with saved Vault token MUST fail unless resetKeyOnOriginChange: true
    await expect(
      extended.updateWeixin({ baseUrl: 'https://evil-weixin.example.com' })
    ).rejects.toThrow(/resetKeyOnOriginChange/)
    await expect(
      extended.updateWeixin({ allowPrivateNetwork: true })
    ).rejects.toThrow(/resetKeyOnOriginChange/)

    // Passing resetKeyOnOriginChange: true purges Vault token cleanly
    await extended.updateWeixin({ baseUrl: 'https://custom-weixin.example.com', resetKeyOnOriginChange: true })
    const snapAfterReset = await extended.buildSnapshotSection()
    expect(snapAfterReset.weixinIlink?.hasSecret).toBe(false)
    extended.dispose()
  })

  it('P0-6: wires Email Draft-Only RPCs, honest ready status & Pelago Direct draft_email tool while preserving hard send gate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-email-live-'))
    tempDirs.push(dir)
    const extended = new ImBridgeExtendedChannels({
      dataDir: dir,
      collectSecrets: async () => [],
      notifyChanged: () => undefined
    })

    await extended.updateEmailDraft({
      enabled: true,
      imapHost: 'imap.example.com',
      username: 'founder@example.com',
      password: makeSecret('imap')
    })
    const snap = await extended.buildSnapshotSection()
    expect(snap.extendedStatuses?.emailDraft.state).toBe('ready')
    expect(snap.extendedStatuses?.emailDraft.state).not.toBe('connected')

    const desktopCtx = {
      caller: { kind: 'desktop' },
      callerScope: { kind: 'owner' },
      runtime: { imBridge: { extended } }
    }
    const ingestRpc = PELAGO_IM_BRIDGE_METHODS.find((m) => m.name === 'pelago.im.ingestEmail')!
    const exportRpc = PELAGO_IM_BRIDGE_METHODS.find((m) => m.name === 'pelago.im.exportEmailDraft')!
    const ingested = (await (ingestRpc.handler as (p: unknown, c: unknown) => Promise<{ id: string; freshText: string }>)(
      { from: 'ceo@partner.com', subject: 'Partnership', body: 'Let us meet Monday.\n\n-----Original Message-----\nOld quote' },
      desktopCtx
    ))
    expect(ingested.freshText).toBe('Let us meet Monday.')

    // Pelago Direct draft_email tool creates a reviewable AI draft (never sends!)
    const toolRes = await executeDirectCollabTool(
      'draft_email',
      { to: ['ceo@partner.com'], subject: 'Re: Partnership', body: 'Monday 10am works.', source_email_id: ingested.id },
      {
        sessionId: 'sess-1',
        initialBotId: 'bot-1',
        secrets: [],
        services: {
          readGovernancePolicy: async () => 'approval',
          dispatchDelegation: async () => ({}),
          reportDelegation: async () => ({}),
          escalateDelegation: async () => ({}),
          actOnDelegation: async () => ({}),
          listDelegations: async () => ({}),
          upsertDashboardCard: async () => ({}),
          listPipelines: async () => ({}),
          runPipeline: async () => ({}),
          getPipelineRunStatus: async () => ({}),
          readSharedMemory: async () => ({}),
          writeSharedMemory: async () => ({}),
          draftEmail: async (_caller, input) => {
            const draft = await extended.emailService.createDraft({ ...input, actor: 'ai' })
            return { draftId: draft.id, status: draft.status, canAutoSend: draft.canAutoSend }
          }
        }
      }
    )
    expect(toolRes.isError).toBe(false)
    const parsedTool = JSON.parse(toolRes.text) as { draftId: string; canAutoSend: boolean }
    expect(parsedTool.canAutoSend).toBe(false)
    expect(() => extended.emailService.sendDraft(parsedTool.draftId)).toThrow(EmailAutonomousSendBlockedError)

    // Export as .eml via RPC
    const exported = (await (exportRpc.handler as (p: unknown, c: unknown) => Promise<{ eml: string }>)(
      { draftId: parsedTool.draftId },
      desktopCtx
    ))
    expect(exported.eml).toContain('X-Unsent: 1')
    expect(exported.eml).toContain('Monday 10am works.')
  })

  it('P0-7 + P2-1: wires Cloud TTS IM voice reply delivery, enforces allowPrivateNetwork & provider-switch Vault fences, and removes redundant status reads', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-tts-wire-'))
    tempDirs.push(dir)
    const store = createCloudTtsStore({ dataDir: dir })

    // Save keys for BOTH openai-compatible and doubao
    await store.updateConfig({ enabled: true, provider: 'doubao', appId: 'app1', apiKey: makeSecret('doubao') })
    await store.updateConfig({ provider: 'openai-compatible', apiKey: makeSecret('openai'), imVoiceReplyEnabled: true })

    // P0-7(a): Changing allowPrivateNetwork with existing key MUST fail unless resetKeyOnOriginChange: true
    await expect(store.updateConfig({ allowPrivateNetwork: true })).rejects.toThrow(/resetKeyOnOriginChange/)

    // P0-7(b): Switching A -> B with a custom baseUrl when B already holds a Vault key MUST fail unless resetKeyOnOriginChange: true!
    await expect(
      store.updateConfig({ provider: 'doubao', baseUrl: 'https://attacker.example.com' })
    ).rejects.toThrow(/resetKeyOnOriginChange/)

    const purged = await store.updateConfig({
      provider: 'doubao',
      baseUrl: 'https://attacker.example.com',
      resetKeyOnOriginChange: true
    })
    expect(purged.hasApiKey).toBe(false)

    // P2-1: getPublicStatus calls vault.getKey only ONCE
    let getKeyCalls = 0
    const trackedStore = createCloudTtsStore({
      dataDir: dir,
      vault: {
        getKey: async () => { getKeyCalls += 1; return makeSecret('once') },
        setKey: async () => undefined,
        deleteKey: async () => undefined,
        protection: async () => 'dpapi',
        listAllSecrets: async () => []
      } as never
    })
    await trackedStore.getPublicStatus()
    expect(getKeyCalls).toBe(1)

    // Live IM voice reply wiring via deliverRuntimeImTurnReply + CloudTtsService
    await store.updateConfig({
      enabled: true,
      provider: 'openai-compatible',
      baseUrl: null,
      apiKey: makeSecret('tts_live'),
      imVoiceReplyEnabled: true,
      resetKeyOnOriginChange: true
    })
    const tts = new CloudTtsService({
      store,
      collectSecrets: async () => [],
      fetchUpstream: async () =>
        new Response(new Uint8Array([0x49, 0x44, 0x33, 0x03]), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' }
        })
    })
    const mediaSent: { fileName: string; mediaType: string }[] = []
    await deliverRuntimeImTurnReply(
      {
        transports: {
          sendTextOrMarkdown: async () => 'msg_1',
          sendMedia: async (input) => {
            mediaSent.push({ fileName: input.fileName, mediaType: input.mediaType })
            return 'voice_msg_1'
          }
        } as never,
        synthesizeVoiceReply: (input) => tts.synthesizeForImVoiceReply(input)
      },
      { channel: 'telegram', dmChatId: '100', botName: 'Chief', text: 'Quarterly update done.' }
    )
    expect(mediaSent).toEqual([{ fileName: 'pelago-voice-reply.mp3', mediaType: 'audio/mpeg' }])
  })

  it('P1-4: wires Feishu/Telegram allowlist approval, FeishuTopicSessionRouter + replyInThread, TelegramGroupContinueGuard & empty-stream suppression', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-p1-4-'))
    tempDirs.push(dir)
    const configStore = createImBridgeConfigStore({ dataDir: dir })
    const extended = new ImBridgeExtendedChannels({ dataDir: dir, collectSecrets: async () => [], notifyChanged: () => undefined })

    // 1. approveBlockedSender works for BOTH Feishu and Telegram
    await extended.approveBlockedSender(configStore, { channel: 'feishu', kind: 'group', id: 'oc_grp_1' })
    await extended.approveBlockedSender(configStore, { channel: 'telegram', kind: 'group', id: '-100999' })
    await extended.approveBlockedSender(configStore, { channel: 'telegram', kind: 'user', id: 'tg_u_55' })
    const { config } = await configStore.readConfig()
    expect(config.feishu.allowedChatIds).toContain('oc_grp_1')
    expect(config.telegram.allowedChatIds).toContain('-100999')
    expect(config.telegram.allowedUserIds).toContain('tg_u_55')

    // isVerifiedPairedOwnerMessage consults allowedUserIds / allowedChatIds
    expect(
      isVerifiedPairedOwnerMessage(
        null,
        { senderUserId: 'tg_u_55', chatId: 'tg_u_55', isPrivateChat: true },
        { allowedUserIds: config.telegram.allowedUserIds }
      )
    ).toBe(true)
    expect(
      isVerifiedPairedOwnerMessage(
        null,
        { senderUserId: 'tg_member', chatId: '-100999', isPrivateChat: false },
        { allowedChatIds: config.telegram.allowedChatIds }
      )
    ).toBe(true)
    expect(
      isVerifiedPairedOwnerMessage(
        null,
        { senderUserId: 'stranger', chatId: '-100888', isPrivateChat: false },
        { allowedChatIds: config.telegram.allowedChatIds }
      )
    ).toBe(false)

    // 2. TelegramGroupContinueGuard blocks unaddressed group chatter & opens on /continue
    const tgGuard = new TelegramGroupContinueGuard()
    const dispatchedTexts: string[] = []
    const sentTexts: string[] = []
    const mockTransports = {
      getMetrics: () => ({ botIdentity: '@pelago_bot' }),
      sendTextOrMarkdown: async (i: { text: string; onTelegramReplySent?: (cid: string) => void }) => {
        sentTexts.push(i.text)
        i.onTelegramReplySent?.('-100999')
        return 'm1'
      }
    } as never
    const mockCommandRouter = {
      tryHandlePairingCommand: async () => null,
      tryHandleOwnerCommand: async () => null
    } as never
    const mockChatRouter = {
      dispatchOwnerMessage: async (i: { msg: { text: string } }) => {
        dispatchedTexts.push(i.msg.text)
        return { ok: true as const, bot: { name: 'Chief' }, sessionId: 's1' }
      }
    } as never

    await dispatchInboundImMessage(
      { configStore, commandRouter: mockCommandRouter, chatRouter: mockChatRouter, transports: mockTransports, telegramGroupGuard: tgGuard, notifyChanged: () => undefined },
      { channel: 'telegram', senderUserId: 'tg_member', chatId: '-100999', isPrivateChat: false, messageId: '1', text: 'Random group chatter', timestampMs: Date.now() }
    )
    expect(dispatchedTexts).toEqual([])

    await dispatchInboundImMessage(
      { configStore, commandRouter: mockCommandRouter, chatRouter: mockChatRouter, transports: mockTransports, telegramGroupGuard: tgGuard, notifyChanged: () => undefined },
      { channel: 'telegram', senderUserId: 'tg_member', chatId: '-100999', isPrivateChat: false, messageId: '2', text: '/continue', timestampMs: Date.now() }
    )
    expect(sentTexts.some((t) => t.includes('120s'))).toBe(true)

    await dispatchInboundImMessage(
      { configStore, commandRouter: mockCommandRouter, chatRouter: mockChatRouter, transports: mockTransports, telegramGroupGuard: tgGuard, notifyChanged: () => undefined },
      { channel: 'telegram', senderUserId: 'tg_member', chatId: '-100999', isPrivateChat: false, messageId: '3', text: 'Follow up question', timestampMs: Date.now() }
    )
    expect(dispatchedTexts).toEqual(['Follow up question'])

    // 3. Feishu replyInThread passes replyInThread: true & rebinds FeishuTopicSessionRouter
    const topicRouter = new FeishuTopicSessionRouter()
    topicRouter.getOrCreateSessionKey('oc_grp_1', 'group:msg:om_root', () => 'sess_topic_1')
    const replyOptsSeen: unknown[] = []
    await deliverImTextOrMarkdown(
      {
        feishuRest: {
          replyMessage: async (_pid: string, _mt: string, _c: unknown, _sig: unknown, opts?: unknown) => {
            replyOptsSeen.push(opts)
            return { messageId: 'om_reply', threadId: 'omt_new_thread' }
          }
        } as never,
        telegram: null,
        markOutbound: () => undefined
      },
      {
        channel: 'feishu',
        dmChatId: 'oc_grp_1',
        replyToMessageId: 'om_root',
        replyInThread: true,
        onFeishuThreadCreated: (cid, pMsgId, tid) => { topicRouter.rebindMessageToTopic(cid, pMsgId, tid) },
        text: 'Threaded reply'
      }
    )
    expect(replyOptsSeen).toEqual([{ replyInThread: true }])
    expect(topicRouter.getSessionKey('oc_grp_1', 'group:topic:omt_new_thread')).toBe('sess_topic_1')

    // 4. Group empty-stream error is suppressed in deliverCompletedImReplies
    const deliverSpy = vi.fn(async () => undefined)
    const suppressed = await deliverCompletedImReplies({
      entries: [
        { id: 'e_grp', messageRef: 'telegram:9', channel: 'telegram', dmChatId: '-100999', isGroupChat: true, botId: 'b1', botName: 'Chief', createdAt: Date.now() }
      ],
      safeReply: 'LLM_EMPTY_STREAM: empty response',
      failed: true,
      secrets: [],
      deliverReply: deliverSpy
    })
    expect(deliverSpy).not.toHaveBeenCalled()
    expect(suppressed.deliveredIds).toEqual(['e_grp'])
  })

  it('P0-WeChat-Pair: blocks unauthenticated /pair <any-6-digits> owner hijacking on both paired and unpaired WeChat iLink', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-wx-hijack-'))
    tempDirs.push(dir)
    const configStore = createImBridgeConfigStore({ dataDir: dir })
    const pairing = new ImBridgePairingStore(configStore)
    const sentReplies: string[] = []
    const captured: {
      client?: WeixinIlinkClient
      opts?: ConstructorParameters<typeof WeixinIlinkClient>[0]
    } = {}
    let pollPhase = 0

    const extended = new ImBridgeExtendedChannels({
      dataDir: dir,
      collectSecrets: async () => [],
      notifyChanged: () => undefined,
      pairing,
      createWeixinClient: (opts) => {
        captured.opts = opts
        const client = new WeixinIlinkClient({
          ...opts,
          fetchFn: (async (url: string | URL, init?: RequestInit) => {
            const u = String(url)
            if (u.includes('get_bot_qrcode')) {
              return new Response(JSON.stringify({ ret: 0, qrcode: 'qr_h', qrcode_img_content: 'https://qr.example/h' }), { status: 200 })
            }
            if (u.includes('get_qrcode_status')) {
              return new Response(
                JSON.stringify({
                  status: 'confirmed',
                  bot_token: makeSecret('wx_hijack'),
                  baseurl: 'https://ilinkai.weixin.qq.com',
                  ilink_bot_id: 'b_h',
                  ilink_user_id: 'owner_A'
                }),
                { status: 200 }
              )
            }
            if (u.includes('sendmessage')) {
              sentReplies.push(String(init?.body ?? ''))
              return new Response(JSON.stringify({ ret: 0, errcode: 0 }), { status: 200 })
            }
            pollPhase += 1
            if (pollPhase === 1) {
              // Attacker sends /pair 000000 while owner_A is already paired!
              return new Response(
                JSON.stringify({
                  errcode: 0,
                  get_updates_buf: 'c1',
                  msgs: [
                    {
                      message_id: 'atk_1',
                      message_type: 1,
                      from_user_id: 'attacker_B',
                      context_token: 'ctx_atk',
                      item_list: [{ type: 1, text_item: { text: '/pair 000000' } }]
                    }
                  ]
                }),
                { status: 200 }
              )
            }
            return new Response(JSON.stringify({ errcode: 0, msgs: [] }), { status: 200 })
          }) as unknown as typeof fetch
        })
        client.start = () => undefined
        captured.client = client
        return client
      }
    })

    // 1. Unpaired WeChat iLink MUST reject /pair 000000 when no owner-initiated CSPRNG challenge exists
    await extended.updateWeixin({ experimentalWeixinConsentAccepted: true, enabled: true })
    await extended.handleWeixinQrAction('start')
    expect(captured.opts?.onPairAttempt).toBeDefined()
    const unpairedNoChallenge = await captured.opts!.onPairAttempt!({ userId: 'attacker_B', rawCode: '000000' })
    expect(unpairedNoChallenge.ok).toBe(false)
    expect((await extended.readConfig()).weixinIlink.pairedOwner).toBeNull()

    // 2. Even with an active CSPRNG challenge, a wrong 6-digit code fails, and the exact CSPRNG code succeeds once
    const activeChallenge = pairing.startPairing('weixinIlink')
    const wrongCode = activeChallenge.code === '000000' ? '999999' : '000000'
    const wrongRes = await captured.opts!.onPairAttempt!({ userId: 'owner_A', rawCode: wrongCode })
    expect(wrongRes.ok).toBe(false)
    const okRes = await captured.opts!.onPairAttempt!({ userId: 'owner_A', rawCode: activeChallenge.code })
    expect(okRes.ok).toBe(true)
    expect((await extended.readConfig()).weixinIlink.pairedOwner?.ownerUserId).toBe('owner_A')

    // 3. Complete QR confirm (owner_A) and verify attacker_B sending /pair 000000 via live pollOnce CANNOT hijack owner_A!
    await extended.handleWeixinQrAction('poll')
    const pollRes = await captured.client!.pollOnce()
    expect(pollRes.processed).toBe(0)
    expect(sentReplies).toHaveLength(0)
    expect((await extended.readConfig()).weixinIlink.pairedOwner?.ownerUserId).toBe('owner_A')

    // 4. Direct onPairAttempt from attacker_B is also rejected even if a fresh challenge were active
    const secondChallenge = pairing.startPairing('weixinIlink')
    const hijackAttempt = await captured.opts!.onPairAttempt!({ userId: 'attacker_B', rawCode: secondChallenge.code })
    expect(hijackAttempt.ok).toBe(false)
    expect((await extended.readConfig()).weixinIlink.pairedOwner?.ownerUserId).toBe('owner_A')
    extended.dispose()
  })

  it('P1-Feishu-Topic-And-VerifyTarget: isolates Feishu topics into distinct sessions via real ensureBotChatSession wiring & rejects arbitrary dmChatIds even when allowedUserIds is non-empty', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-topic-target-'))
    tempDirs.push(dir)
    const configStore = createImBridgeConfigStore({ dataDir: dir })
    await configStore.updateChannel('feishu', {
      enabled: true,
      appId: 'cli_test',
      allowedUserIds: ['ou_approved_user'],
      allowedChatIds: ['oc_approved_group']
    })
    await configStore.setPairedOwner('feishu', {
      ownerUserId: 'ou_owner',
      dmChatId: 'oc_owner_dm',
      pairedAt: 100
    })

    // (a) Two Feishu group topics route to distinct session IDs through real createScopedBotChatEnsurer + ImBridgeChatRouter
    const topicRouter = new FeishuTopicSessionRouter()
    const createdSessions = new Map<string, string>()
    let sessionSeq = 0
    const bot = { id: 'bot-chief', name: 'Chief', paused: false } as never
    const ensureBotChatSession = createScopedBotChatEnsurer({
      runtime: () => ({ bots: { list: () => [bot] } }) as never,
      ensureHomeSession: async () => 'sess_home_chat',
      hasSession: async (sid) => createdSessions.has(sid),
      createScopedSession: async (_b, scope) => {
        sessionSeq += 1
        const sid = `sess_topic_${sessionSeq}`
        createdSessions.set(sid, scope)
        return sid
      }
    })
    const sentToSessions: string[] = []
    const fakeHost = {
      subscribeTurnCompletions: () => () => undefined,
      journalReads: async () => ({}),
      deps: { store: { requireWritableRecord: () => ({ lease: { runtimeFence: 1 } }) } },
      send: async (_caller: unknown, input: { envelope: { sessionId: string; clientOperationId: string } }) => {
        sentToSessions.push(input.envelope.sessionId)
        return {
          ok: true as const,
          value: { clientMessageId: input.envelope.clientOperationId, submissions: [] }
        }
      },
      waitForSendSettlement: async () => ({ ok: true as const, value: { submissions: [] } })
    }
    const router = new ImBridgeChatRouter({
      listBots: () => [bot],
      listDepartments: async () => [],
      ensureBotChatSession,
      topicRouter,
      requireHost: async () => fakeHost as never,
      deliverReply: async () => undefined
    })

    const owner = { ownerUserId: 'ou_owner', dmChatId: 'oc_approved_group', pairedAt: 100 }
    const allowlist = { allowedChatIds: ['oc_approved_group'], allowedUserIds: ['ou_approved_user'] }
    const r1 = await router.dispatchOwnerMessage({
      msg: {
        channel: 'feishu', senderUserId: 'ou_owner', chatId: 'oc_approved_group', isPrivateChat: false,
        messageId: 'm_t1_1', text: 'Topic alpha work', timestampMs: 1,
        topicId: 'omt_alpha', conversationScopeKey: 'group:topic:omt_alpha'
      },
      owner, allowlist
    })
    const r2 = await router.dispatchOwnerMessage({
      msg: {
        channel: 'feishu', senderUserId: 'ou_owner', chatId: 'oc_approved_group', isPrivateChat: false,
        messageId: 'm_t2_1', text: 'Topic beta work', timestampMs: 2,
        topicId: 'omt_beta', conversationScopeKey: 'group:topic:omt_beta'
      },
      owner, allowlist
    })
    const r1Follow = await router.dispatchOwnerMessage({
      msg: {
        channel: 'feishu', senderUserId: 'ou_owner', chatId: 'oc_approved_group', isPrivateChat: false,
        messageId: 'm_t1_2', text: 'Topic alpha follow-up', timestampMs: 3,
        topicId: 'omt_alpha', conversationScopeKey: 'group:topic:omt_alpha'
      },
      owner, allowlist
    })
    const rDm = await router.dispatchOwnerMessage({
      msg: {
        channel: 'feishu', senderUserId: 'ou_owner', chatId: 'oc_owner_dm', isPrivateChat: true,
        messageId: 'm_dm_1', text: 'Direct message', timestampMs: 4
      },
      owner: { ownerUserId: 'ou_owner', dmChatId: 'oc_owner_dm', pairedAt: 100 }, allowlist
    })

    expect(r1.ok && r2.ok && r1Follow.ok && rDm.ok).toBe(true)
    if (r1.ok && r2.ok && r1Follow.ok && rDm.ok) {
      expect(r1.sessionId).toBe('sess_topic_1')
      expect(r2.sessionId).toBe('sess_topic_2')
      expect(r1.sessionId).not.toBe(r2.sessionId)
      expect(r1Follow.sessionId).toBe(r1.sessionId)
      expect(rDm.sessionId).toBe('sess_home_chat')
    }
    expect(sentToSessions).toEqual(['sess_topic_1', 'sess_topic_2', 'sess_topic_1', 'sess_home_chat'])

    // (b) Strict verifyOwnerTarget rejects arbitrary unapproved dmChatId even when allowedUserIds is non-empty!
    const approvedDmChats = new ApprovedDmChatRegistry()
    const wiredRouter = createRuntimeImBridgeChatRouter({
      runtime: () => ({
        bots: { list: () => [bot] },
        pelagoOrg: { listDepartments: async () => [] },
        imBridge: { configStore }
      }) as never,
      transports: {} as never,
      collectSecrets: async () => [],
      topicRouter,
      approvedDmChats,
      isSessionAwaitingPrompt: () => false,
      onPendingChanged: () => undefined
    })
    const verify = (wiredRouter as unknown as { deps: { verifyOwnerTarget: (ch: 'feishu' | 'telegram', id: string) => Promise<boolean> } }).deps.verifyOwnerTarget
    expect(await verify('feishu', 'oc_owner_dm')).toBe(true)
    expect(await verify('feishu', 'oc_approved_group')).toBe(true)
    expect(await verify('feishu', 'oc_arbitrary_attacker_dm')).toBe(false)

    // Recording a verified DM chat for an allowlisted user approves ONLY that chat, and revoking the user revokes it.
    approvedDmChats.record('feishu', 'oc_approved_user_dm', 'ou_approved_user')
    expect(await verify('feishu', 'oc_approved_user_dm')).toBe(true)
    expect(await verify('feishu', 'oc_other_stranger_dm')).toBe(false)
    expect(
      verifyImOwnerTarget({
        channel: 'feishu',
        dmChatId: 'oc_approved_user_dm',
        channelConfig: { enabled: true, pairedOwner: null, allowedUserIds: [] },
        approvedDmChats
      })
    ).toBe(false)
    router.dispose()
    wiredRouter.dispose()
  })
})
