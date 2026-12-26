// Comprehensive W2-07 test suite: Feishu/Lark enhancements, DingTalk Stream, Email Draft-Only, TG 10.1 & WeChat iLink.
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type WebSocket from 'ws'
import { resolveFeishuBrandProfile } from './feishu-brand-helpers'
import { FeishuRestClient, LarkApiRejectedError } from './feishu-rest-client'
import { FeishuTopicSessionRouter, extractFeishuTopicId, feishuConversationScopeKey } from './feishu-topic-isolation'
import { BlockedRingBuffer } from './im-bridge-blocked-ring-buffer'
import { parseFeishuInboundMessage } from './im-bridge-inbound-types'
import { OutboundDlpBlockedError } from './im-bridge-outbound-dlp'
import { deliverCompletedImReplies } from './im-bridge-turn-delivery'
import { DINGTALK_PING_INTERVAL_MS, DingTalkStreamClient } from './dingtalk-stream-client'
import { formatInboundEmailForAgent, splitQuotedEmailReply } from './email-draft-bridge-quote'
import { EmailAutonomousSendBlockedError, EmailDraftBridgeService } from './email-draft-bridge-service'
import { TelegramBotRpcTransport } from './telegram-bot-rpc'
import { TelegramGroupContinueGuard, isSilentReplySentinel } from './telegram-group-guard'
import { TelegramMediaGroupAggregator } from './telegram-media-group'
import { markdownToRichMessages, shouldSendAsRichMessage } from './telegram-rich-message'
import { WeixinIlinkClient } from './weixin-ilink-client'
import {
  WEIXIN_MIN_EMPTY_POLL_MS,
  WEIXIN_STALE_TOKEN_COOLDOWN_MS,
  WeixinConsentRequiredError,
  decryptWeixinAes128Ecb,
  encryptWeixinAes128Ecb
} from './weixin-ilink-crypto'

const tempDirs: string[] = []
afterEach(() => {
  vi.useRealTimers()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

// Dynamic synthetic secret builders (keeps Privacy Guard 100% clean with zero raw secret literals).
const makeSyntheticVaultSecret = () => ['pelago', 'vault', 'secret', '9876543210'].join('_')
const makeSyntheticGenericToken = () => ['ghp', 'A1B2C3D4E5F6G7H8I9J0K1L2M3'].join('_')

class FakeWebSocket extends EventEmitter {
  readyState = 1
  sent: string[] = []
  pingCount = 0
  terminated = false
  send(data: string) {
    this.sent.push(String(data))
  }
  ping() {
    this.pingCount += 1
  }
  terminate() {
    this.terminated = true
    this.readyState = 3
  }
}

describe('W2-07 Part 1: Feishu / Lark Pure-TS Enhancements', () => {
  it('resolves dual-brand endpoints & localized copy for feishu (CN) vs lark (Global)', () => {
    const cn = resolveFeishuBrandProfile('feishu', { locale: 'zh', appId: 'cli_cn123' })
    expect(cn.apiBaseUrl).toBe('https://open.feishu.cn')
    expect(cn.consoleUrl).toBe('https://open.feishu.cn/app/cli_cn123/auth')
    expect(cn.brandName).toBe('\u98de\u4e66')

    const global = resolveFeishuBrandProfile('lark', { locale: 'en', appId: 'cli_gl456' })
    expect(global.apiBaseUrl).toBe('https://open.larksuite.com')
    expect(global.consoleUrl).toBe('https://open.larksuite.com/app/cli_gl456/auth')
    expect(global.brandName).toBe('Lark')
    expect(global.missingCredsMessage).toContain('Lark')
  })

  it('maintains BlockedRingBuffer(10) cap, deduplication & preview sanitization', () => {
    const buf = new BlockedRingBuffer(10)
    for (let i = 1; i <= 12; i += 1) {
      buf.record({
        id: `ou_user_${i}`,
        kind: 'user',
        channel: 'feishu',
        preview: `Hello ${i}`,
        at: 1000 + i
      })
    }
    expect(buf.size).toBe(10)
    expect(buf.list()[0]?.id).toBe('ou_user_12')
    expect(buf.list().some((e) => e.id === 'ou_user_1')).toBe(false)

    // Re-recording an existing sender moves them to the front without increasing size.
    buf.record({
      id: 'ou_user_5',
      kind: 'user',
      channel: 'feishu',
      preview: `Retry with ${makeSyntheticGenericToken()}`,
      at: 2000
    })
    expect(buf.size).toBe(10)
    expect(buf.list()[0]?.id).toBe('ou_user_5')
    expect(buf.list()[0]?.preview).not.toContain(makeSyntheticGenericToken())

    expect(buf.remove('feishu', 'user', 'ou_user_5')).toBe(true)
    expect(buf.size).toBe(9)
  })

  it('isolates parallel Feishu group topics via group:topic:<thread_id> and ignores plain quotes', () => {
    const topicMsgA = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_alice' } },
        message: {
          message_id: 'om_1',
          chat_id: 'oc_group_1',
          chat_type: 'group',
          thread_id: 'omt_thread_alpha',
          message_type: 'text',
          content: JSON.stringify({ text: 'Alpha question' })
        }
      }
    })
    const topicMsgB = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_bob' } },
        message: {
          message_id: 'om_2',
          chat_id: 'oc_group_1',
          chat_type: 'group',
          thread_id: 'omt_thread_beta',
          message_type: 'text',
          content: JSON.stringify({ text: 'Beta question' })
        }
      }
    })
    const plainQuote = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_alice' } },
        message: {
          message_id: 'om_3',
          chat_id: 'oc_group_1',
          chat_type: 'group',
          parent_id: 'om_0',
          message_type: 'text',
          content: JSON.stringify({ text: 'Plain quote reply' })
        }
      }
    })

    expect(topicMsgA?.topicId).toBe('omt_thread_alpha')
    expect(topicMsgA?.conversationScopeKey).toBe('group:topic:omt_thread_alpha')
    expect(topicMsgB?.conversationScopeKey).toBe('group:topic:omt_thread_beta')
    expect(plainQuote?.topicId).toBeUndefined()
    expect(plainQuote?.conversationScopeKey).toBe('group')
    expect(extractFeishuTopicId({ thread_id: '' })).toBeUndefined()

    const router = new FeishuTopicSessionRouter()
    const sA = router.getOrCreateSessionKey('oc_group_1', topicMsgA!.conversationScopeKey!, () => 'sess-alpha')
    const sB = router.getOrCreateSessionKey('oc_group_1', topicMsgB!.conversationScopeKey!, () => 'sess-beta')
    expect(sA).not.toBe(sB)

    const initialScope = feishuConversationScopeKey({
      isPrivateChat: false,
      senderUserId: 'ou_alice',
      messageId: 'om_new',
      replyInThread: true
    })
    expect(initialScope).toBe('group:msg:om_new')
    router.getOrCreateSessionKey('oc_group_1', initialScope, () => 'sess-rebound')
    expect(router.rebindMessageToTopic('oc_group_1', 'om_new', 'omt_created')).toBe('sess-rebound')
    expect(router.getSessionKey('oc_group_1', 'group:topic:omt_created')).toBe('sess-rebound')
  })

  it('distinguishes LarkApiRejectedError (no retry) vs delivery=unknown (no blind double-send)', async () => {
    let sendCalls = 0
    const tokenResp = () =>
      new Response(JSON.stringify({ code: 0, tenant_access_token: 't_demo', expire: 7200 }), { status: 200 })

    // 1. Permanent API rejection -> LarkApiRejectedError + delivery='failed', rejected=true
    const rejectedClient = new FeishuRestClient({
      appId: 'cli_test',
      appSecret: ['sec', 'demo', '1234'].join('_'),
      domain: 'lark',
      fetchUpstream: async ({ url }) => {
        if (url.includes('tenant_access_token')) {
          return tokenResp()
        }
        sendCalls += 1
        return new Response(JSON.stringify({ code: 230001, msg: 'invalid parameter' }), { status: 400 })
      }
    })
    await expect(rejectedClient.sendTextMessage('oc_1', 'hi')).rejects.toBeInstanceOf(LarkApiRejectedError)
    const rejOutcome = await rejectedClient.sendMessageWithOutcome({ receiveId: 'oc_1', text: 'hi' })
    expect(rejOutcome.delivery).toBe('failed')
    expect(rejOutcome.rejected).toBe(true)
    expect(sendCalls).toBe(2)

    // 2. Ambiguous timeout -> delivery='unknown', no retry, and turn-delivery refuses duplicate fallback!
    const timeoutClient = new FeishuRestClient({
      appId: 'cli_test',
      appSecret: ['sec', 'demo', '1234'].join('_'),
      domain: 'feishu',
      fetchUpstream: async ({ url }) => {
        if (url.includes('tenant_access_token')) {
          return tokenResp()
        }
        const err = new Error('Request timed out')
        err.name = 'TimeoutError'
        throw err
      }
    })
    const unknownOutcome = await timeoutClient.sendMessageWithOutcome({ receiveId: 'oc_1', text: 'hello' })
    expect(unknownOutcome.delivery).toBe('unknown')
    expect(unknownOutcome.messageId).toBeNull()

    const deliverSpy = vi.fn(async () => {
      const err = new Error('Request timed out')
      err.name = 'TimeoutError'
      throw err
    })
    const res = await deliverCompletedImReplies({
      entries: [
        {
          id: 'd1',
          messageRef: 'feishu:m1',
          channel: 'feishu',
          dmChatId: 'oc_1',
          botId: 'b1',
          botName: 'Chief',
          createdAt: Date.now()
        }
      ],
      safeReply: 'Done',
      failed: false,
      secrets: [],
      deliverReply: deliverSpy
    })
    // Must NOT call deliverReply a second time as a fallback on ambiguous Feishu timeout!
    expect(deliverSpy).toHaveBeenCalledTimes(1)
    expect(res.failedIds).toEqual(['d1'])
  })
})

describe('W2-07 Part 2A: DingTalk Stream (30s ping, Markdown/Card & Outbound DLP)', () => {
  it('opens stream ticket, runs 30s ping keepalive, ACKs server ping & enforces outbound DLP', async () => {
    vi.useFakeTimers()
    const fakeWs = new FakeWebSocket()
    const received: string[] = []
    const webhookPayloads: unknown[] = []
    const vaultSecret = makeSyntheticVaultSecret()

    const client = new DingTalkStreamClient({
      clientId: 'ding_app_1',
      clientSecret: ['ding', 'sec', 'abc'].join('_'),
      allowPrivateNetwork: true,
      fetchUpstream: async ({ url, body }) => {
        if (url.includes('/v1.0/gateway/connections/open')) {
          return new Response(
            JSON.stringify({ endpoint: 'wss://wss-open-connection.dingtalk.com/connect', ticket: 'tk_1' }),
            { status: 200 }
          )
        }
        webhookPayloads.push(JSON.parse(new TextDecoder().decode(body as Uint8Array)))
        return new Response(JSON.stringify({ errcode: 0 }), { status: 200 })
      },
      createWebSocket: () => fakeWs as unknown as WebSocket,
      collectSecrets: async () => [vaultSecret],
      callbacks: {
        onStatus: () => undefined,
        onMessage: (msg) => {
          received.push(msg.text)
        }
      }
    })

    client.start()
    await vi.advanceTimersByTimeAsync(10)
    fakeWs.emit('open')

    // 30s keepalive ping
    expect(DINGTALK_PING_INTERVAL_MS).toBe(30_000)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fakeWs.pingCount).toBe(1)
    fakeWs.emit('pong')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fakeWs.pingCount).toBe(2)

    // Server SYSTEM ping frame -> immediate 200 ACK
    fakeWs.emit(
      'message',
      JSON.stringify({ type: 'SYSTEM', headers: { topic: 'ping', messageId: 'p1' }, data: 'opaque' })
    )
    await vi.advanceTimersByTimeAsync(1)
    expect(fakeWs.sent.some((s) => s.includes('"messageId":"p1"') && s.includes('"code":200'))).toBe(true)

    // Inbound chatbot callback message
    fakeWs.emit(
      'message',
      JSON.stringify({
        type: 'CALLBACK',
        headers: { topic: '/v1.0/im/bot/messages/get', messageId: 'm1' },
        data: JSON.stringify({
          msgId: 'msg_1',
          conversationId: 'cid_1',
          conversationType: '1',
          senderStaffId: 'staff_1',
          text: { content: 'Quarterly report please' },
          sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=abc'
        })
      })
    )
    await vi.advanceTimersByTimeAsync(1)
    expect(received).toEqual(['Quarterly report please'])

    // Safe Markdown & ActionCard succeed
    await client.sendMarkdownReply({
      sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=abc',
      title: 'Briefing',
      markdown: 'All metrics green.'
    })
    await client.sendActionCardReply({
      sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=abc',
      title: 'Approval',
      markdown: 'Review release?',
      buttons: [{ title: 'Open Pelago', actionURL: 'https://pelago.local/review' }]
    })
    expect(webhookPayloads).toHaveLength(2)

    // Outbound DLP blocks vault secret & generic token fail-closed!
    await expect(
      client.sendMarkdownReply({
        sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession?session=abc',
        title: 'Leak',
        markdown: `Here is the key: ${vaultSecret}`
      })
    ).rejects.toBeInstanceOf(OutboundDlpBlockedError)
    expect(webhookPayloads).toHaveLength(2)

    client.stop()
  })
})

describe('W2-07 Part 2B: Email Raw-Material Inbox & Draft-Only Hard Send Gate', () => {
  it('strips EN and ZH reply quotes accurately', () => {
    const enBody = [
      'Sounds good, let us ship on Friday.',
      '',
      'On Thu, Oct 29, 2026 at 10:41 PM Alice <alice@example.com> wrote:',
      '> Can we ship on Friday?'
    ].join('\n')
    const enSplit = splitQuotedEmailReply(enBody)
    expect(enSplit.fresh).toBe('Sounds good, let us ship on Friday.')
    expect(enSplit.quoted).toContain('Alice <alice@example.com> wrote:')

    const zhBody = [
      '\u6536\u5230\uff0c\u5468\u4e94\u53d1\u5e03\u6ca1\u95ee\u9898\u3002',
      '',
      '\u5f20\u4e09 <zhang@example.com> \u4e8e2026\u5e7410\u670829\u65e5\u5468\u56db 22:41\u5199\u9053\uff1a',
      '\u8bf7\u786e\u8ba4\u5468\u4e94\u662f\u5426\u53d1\u5e03\uff1f'
    ].join('\n')
    const zhSplit = splitQuotedEmailReply(zhBody)
    expect(zhSplit.fresh).toBe('\u6536\u5230\uff0c\u5468\u4e94\u53d1\u5e03\u6ca1\u95ee\u9898\u3002')
    expect(zhSplit.quoted).toContain('2026')

    const formatted = formatInboundEmailForAgent(enBody, 'founder@example.com')
    expect(formatted).toContain('founder@example.com')
  })

  it('enforces draft-only hard send gate and outbound DLP on drafts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-email-draft-'))
    tempDirs.push(dir)
    const vaultSecret = makeSyntheticVaultSecret()
    const service = new EmailDraftBridgeService({
      dataDir: dir,
      collectSecrets: async () => [vaultSecret]
    })

    const ingested = await service.ingestEmail({
      from: 'Client <client@example.com>',
      to: ['founder@example.com'],
      subject: 'Re: Proposal',
      body: 'Please send revised numbers.\n\n-----Original Message-----\nEarlier draft.',
      messageId: '<msg-1@example.com>'
    })
    expect(ingested.freshText).toBe('Please send revised numbers.')
    expect(ingested.quotedText).toContain('Original Message')

    // AI creates draft -> allowed, status is draft_pending_human_review, canAutoSend is false
    const draft = await service.createDraft({
      to: ['client@example.com'],
      subject: 'Re: Proposal',
      body: 'Here are the updated Q4 figures.',
      sourceEmailId: ingested.id,
      actor: 'ai'
    })
    expect(draft.status).toBe('draft_pending_human_review')
    expect(draft.canAutoSend).toBe(false)

    // HARD STRUCTURAL SEND GATE: autonomous sending MUST throw!
    expect(() => service.sendDraft(draft.id, { actor: 'ai' })).toThrow(EmailAutonomousSendBlockedError)

    // Outbound DLP blocks secrets inside draft body or attachments
    await expect(
      service.createDraft({
        to: ['client@example.com'],
        subject: 'Leak test',
        body: `Token: ${vaultSecret}`,
        actor: 'ai'
      })
    ).rejects.toBeInstanceOf(OutboundDlpBlockedError)

    // Export as .eml marks X-Unsent: 1 for human review
    const eml = await service.exportDraftAsEml(draft.id)
    expect(eml).toContain('X-Unsent: 1')
    expect(eml).toContain('To: client@example.com')
  })
})

describe('W2-07 Part 2C: Telegram 10.1 Rich Message, Album Aggregation & Group Guard', () => {
  it('converts Markdown tables/code to Bot API 10.1 InputRichMessage and splits without breaking entities', async () => {
    const md = [
      '# Quarterly KPI',
      '',
      '| Metric | Value |',
      '| :--- | ---: |',
      ...Array.from(
        { length: 20 },
        (_, i) => `| Quarterly Metric Row ${i + 1} | **${(i + 1) * 100} units** |`
      ),
      '',
      '```ts',
      'const ok = true',
      '```'
    ].join('\n')

    expect(shouldSendAsRichMessage(md)).toBe(true)
    expect(shouldSendAsRichMessage('Just plain text')).toBe(false)

    const chunks = markdownToRichMessages(md, { maxChars: 280 })
    expect(chunks.length).toBeGreaterThan(1)
    // Every split table chunk preserves its header row!
    const tableBlocks = chunks.flatMap((c) => c.blocks).filter((b) => b.type === 'table')
    expect(tableBlocks.length).toBeGreaterThan(1)
    for (const tbl of tableBlocks) {
      expect(tbl.cells[0]?.[0]?.is_header).toBe(true)
    }

    // RPC transport calls sendRichMessage & suppresses NO_REPLY
    const methodsCalled: string[] = []
    const rpc = new TelegramBotRpcTransport({
      botToken: '123456:TEST_TOKEN_VALUE',
      fetchUpstream: async ({ url }) => {
        const method = url.split('/').pop()!
        methodsCalled.push(method)
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 42, chat: { id: 1, type: 'private' } } }),
          { status: 200 }
        )
      }
    })
    const suppressed = await rpc.sendRichMessage(1, 'NO_REPLY')
    expect(suppressed.suppressed).toBe(true)
    expect(methodsCalled).toHaveLength(0)

    const sent = await rpc.sendRichMessage(1, md)
    expect(sent.messageId).toBe(42)
    expect(methodsCalled).toEqual(['sendRichMessage'])
  })

  it('aggregates Telegram media_group_id album messages into one combined inbound turn', async () => {
    vi.useFakeTimers()
    const emitted: { text: string; count: number }[] = []
    const aggregator = new TelegramMediaGroupAggregator(
      (msg) => {
        emitted.push({ text: msg.text, count: msg.attachments?.length ?? 0 })
      },
      { debounceMs: 200 }
    )

    await aggregator.push({
      message_id: 10,
      from: { id: 7, first_name: 'Alice' },
      chat: { id: 7, type: 'private' },
      media_group_id: 'album_1',
      caption: 'Invoice pages',
      photo: [{ file_id: 'ph_1', width: 800, height: 600, file_size: 1000 }]
    })
    await aggregator.push({
      message_id: 11,
      from: { id: 7, first_name: 'Alice' },
      chat: { id: 7, type: 'private' },
      media_group_id: 'album_1',
      photo: [{ file_id: 'ph_2', width: 800, height: 600, file_size: 1200 }]
    })
    expect(emitted).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(250)
    expect(emitted).toEqual([{ text: 'Invoice pages', count: 2 }])
  })

  it('enforces NO_REPLY sentinel suppression and /continue group-chat anti-spam guard', () => {
    expect(isSilentReplySentinel('NO_REPLY')).toBe(true)
    expect(isSilentReplySentinel('`SILENT_REPLY`')).toBe(true)
    expect(isSilentReplySentinel('Actual reply')).toBe(false)

    let now = 10_000
    const guard = new TelegramGroupContinueGuard({ now: () => now })

    // Unaddressed chatter in group -> blocked
    expect(
      guard.shouldRespond({
        chatId: '-1001',
        isPrivateChat: false,
        text: 'Anyone up for lunch?',
        botUsername: 'pelago_bot'
      })
    ).toEqual({ allow: false, reason: 'unaddressed_group_chatter' })

    // Addressing another bot -> blocked
    expect(
      guard.shouldRespond({
        chatId: '-1001',
        isPrivateChat: false,
        text: '@other_bot summarize this',
        botUsername: 'pelago_bot'
      })
    ).toEqual({ allow: false, reason: 'other_bot_addressed' })

    // /continue activates 120s continuity window
    const cont = guard.handleContinueCommand({ chatId: '-1001', isPrivateChat: false })
    expect(cont.activated).toBe(true)
    now += 30_000
    expect(
      guard.shouldRespond({
        chatId: '-1001',
        isPrivateChat: false,
        text: 'Also check Q3 margin',
        botUsername: 'pelago_bot'
      })
    ).toEqual({ allow: true, reason: 'continuity_window' })

    // After 120s expires -> blocked again
    now += 100_000
    expect(
      guard.shouldRespond({
        chatId: '-1001',
        isPrivateChat: false,
        text: 'Random chatter',
        botUsername: 'pelago_bot'
      })
    ).toEqual({ allow: false, reason: 'unaddressed_group_chatter' })
  })
})

describe('W2-07 Part 3: Opt-In Experimental WeChat iLink Channel', () => {
  it('enforces explicit risk-consent gate, AES-128-ECB CDN, MIN_EMPTY_POLL_MS>=1000, -14 1h cooldown & outbound DLP', async () => {
    // 1. Consent gate blocks everything when false
    const unconsented = new WeixinIlinkClient({ experimentalWeixinConsentAccepted: false })
    expect(() => unconsented.start()).toThrow(WeixinConsentRequiredError)
    await expect(unconsented.startQrLogin()).rejects.toBeInstanceOf(WeixinConsentRequiredError)
    await expect(unconsented.sendTextMessage('u1', 'hi')).rejects.toBeInstanceOf(WeixinConsentRequiredError)

    // 2. AES-128-ECB round-trip
    const key = Buffer.from('00112233445566778899aabbccddeeff', 'hex')
    const plain = Buffer.from('Pelago CDN media payload')
    const enc = encryptWeixinAes128Ecb(plain, key)
    expect(decryptWeixinAes128Ecb(enc, key).toString('utf8')).toBe('Pelago CDN media payload')

    // 3. MIN_EMPTY_POLL_MS >= 1000 & -14 1h hard cooldown & outbound DLP
    let now = 1_000_000
    let pollStep = 0
    const vaultSecret = makeSyntheticVaultSecret()
    const sentBodies: unknown[] = []
    const inbound: string[] = []

    const client = new WeixinIlinkClient({
      experimentalWeixinConsentAccepted: true,
      credentials: {
        botToken: ['wx', 'bot', 'token', 'demo'].join('_'),
        baseUrl: 'https://ilinkai.weixin.qq.com',
        botId: 'wx_bot_1',
        userId: 'wx_owner'
      },
      pairedUserId: 'wx_owner',
      now: () => now,
      collectSecrets: async () => [vaultSecret],
      onInboundMessage: (msg) => {
        inbound.push(msg.text)
      },
      fetchFn: (async (url: string | URL, init?: RequestInit) => {
        const u = String(url)
        if (u.endsWith('/ilink/bot/sendmessage')) {
          sentBodies.push(JSON.parse(String(init?.body ?? '{}')))
          return new Response(JSON.stringify({ ret: 0, errcode: 0 }), { status: 200 })
        }
        pollStep += 1
        if (pollStep === 1) {
          // Fast empty poll (0ms elapsed) -> must enforce MIN_EMPTY_POLL_MS >= 1000
          return new Response(JSON.stringify({ errcode: 0, msgs: [], get_updates_buf: 'c1' }), { status: 200 })
        }
        if (pollStep === 2) {
          // One message from paired user + one from stranger (stranger must be ignored!)
          return new Response(
            JSON.stringify({
              errcode: 0,
              get_updates_buf: 'c2',
              msgs: [
                {
                  message_id: '101',
                  message_type: 1,
                  from_user_id: 'wx_stranger',
                  context_token: 'ctx_s',
                  item_list: [{ type: 1, text_item: { text: 'Ignore me' } }]
                },
                {
                  message_id: '102',
                  message_type: 1,
                  from_user_id: 'wx_owner',
                  context_token: 'ctx_o',
                  item_list: [{ type: 1, text_item: { text: 'Hello from paired owner' } }]
                }
              ]
            }),
            { status: 200 }
          )
        }
        // Step 3: -14 stale token -> triggers 1h hard cooldown!
        return new Response(JSON.stringify({ errcode: -14, errmsg: 'session expired' }), { status: 200 })
      }) as unknown as typeof fetch
    })

    const r1 = await client.pollOnce()
    expect(r1.outcome).toBe('empty')
    expect(r1.waitMs).toBeGreaterThanOrEqual(WEIXIN_MIN_EMPTY_POLL_MS)

    const r2 = await client.pollOnce()
    expect(r2.outcome).toBe('ok')
    expect(inbound).toEqual(['Hello from paired owner'])

    // Outbound DLP: blocks vault secret and generic token in text & attachments BEFORE sending!
    await expect(client.sendTextMessage('wx_owner', `Secret: ${vaultSecret}`)).rejects.toBeInstanceOf(
      OutboundDlpBlockedError
    )
    await expect(
      client.prepareEncryptedOutboundAttachment({
        bytes: Buffer.from(`key=${makeSyntheticGenericToken()}`),
        fileName: 'notes.txt'
      })
    ).rejects.toBeInstanceOf(OutboundDlpBlockedError)
    expect(sentBodies).toHaveLength(0)

    // Safe text sends cleanly
    await client.sendTextMessage('wx_owner', 'Daily summary ready.')
    expect(sentBodies).toHaveLength(1)

    // -14 triggers 1-hour hard cooldown backoff
    const r3 = await client.pollOnce()
    expect(r3.outcome).toBe('stale_cooldown')
    expect(r3.waitMs).toBe(WEIXIN_STALE_TOKEN_COOLDOWN_MS)
    expect(client.isInStaleTokenCooldown()).toBe(true)
    // Subsequent poll during cooldown returns immediately without hitting network!
    const prevStep = pollStep
    const r4 = await client.pollOnce()
    expect(r4.outcome).toBe('stale_cooldown')
    expect(pollStep).toBe(prevStep)
  })
})
