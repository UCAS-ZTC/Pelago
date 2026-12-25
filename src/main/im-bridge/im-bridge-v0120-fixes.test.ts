// Regression tests for v0.1.20 IM Bridge fixes: proxy DNS bypass, Feishu WS system proxy,
// approval/offset restart persistence, Telegram status self-healing, briefing retry backoff,
// Feishu post image notice, card fallback & escaping, Telegram HTML formatting, delivery fallback & /help.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defaultImBridgeConfigFile,
  FeishuChannelStoredConfigSchema,
  type ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { setMainHttpClient, type MainHttpClient } from '../network/http-client'
import { buildFeishuCard20 } from './feishu-card-builder'
import { parseElectronProxyStringForWs, resolveFeishuWsProxyEnv } from './feishu-ws-endpoint'
import { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import { ImBridgeBriefingScheduler } from './im-bridge-briefing-scheduler'
import { deliverImTextOrMarkdown } from './im-bridge-channel-delivery'
import { formatImHelpText } from './im-bridge-command-format'
import { parseFeishuInboundMessage } from './im-bridge-inbound-types'
import { createImUpstreamFetch } from './im-bridge-proxy-fetch'
import {
  createImBridgeApprovalStateStore,
  createTelegramOffsetStore
} from './im-bridge-state-store'
import { deliverCompletedImReplies } from './im-bridge-turn-reply'
import { TelegramBotClient } from './telegram-bot-client'
import { markdownToTelegramHtml } from './telegram-html-format'

const tempDirs: string[] = []
afterEach(() => {
  setMainHttpClient(null)
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makePairedConfig(): ImBridgeConfigFile {
  const cfg = defaultImBridgeConfigFile()
  cfg.feishu.enabled = true
  cfg.feishu.appId = 'cli_demo_app'
  cfg.feishu.pairedOwner = { ownerUserId: 'ou_owner', dmChatId: 'oc_dm_owner', pairedAt: 1 }
  cfg.feishu.pushSubscriptions.governanceApprovals = true
  cfg.feishu.pushSubscriptions.briefingDigests = true
  cfg.telegram.enabled = true
  cfg.telegram.pairedOwner = { ownerUserId: '777', dmChatId: '777', pairedAt: 1 }
  cfg.telegram.pushSubscriptions.governanceApprovals = true
  return cfg
}

function makeProposal(id = 'prop-restart-1'): PelagoGovernanceProposalRecord {
  return {
    proposalId: id,
    action: 'bot.configure',
    actorBotId: 'bot-chief',
    actorBotName: 'Chief',
    authorizedByBotId: null,
    delegationId: null,
    targetId: 'bot-dev',
    summary: 'Enable fast model',
    reason: 'Audit verification',
    payloadJson: JSON.stringify({ botId: 'bot-dev' }),
    status: 'pending',
    createdAt: 1000,
    decidedAt: null,
    decisionNote: null
  }
}

describe('P1-34a: Proxy DNS precheck & Feishu WS system proxy', () => {
  const clearEnvProxy = (): (() => void) => {
    const keys = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy']
    const saved = keys.map((k) => [k, process.env[k]] as const)
    for (const k of keys) {
      delete process.env[k]
    }
    return () => {
      for (const [k, v] of saved) {
        if (v === undefined) {
          delete process.env[k]
        } else {
          process.env[k] = v
        }
      }
    }
  }

  it('allows public domains behind Electron system proxy despite failing local DNS while blocking DNS rebinding & single-label/IMDS hosts', async () => {
    const restoreEnv = clearEnvProxy()
    try {
      const proxyFetch = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }))
      const resolveProxy = vi.fn(async () => 'PROXY 127.0.0.1:7890; DIRECT')
      setMainHttpClient({
        fetch: proxyFetch,
        proxySession: () => ({ resolveProxy })
      } as unknown as MainHttpClient)

      const resolveDns = vi.fn(async () => {
        throw new Error('local ISP DNS poisoned')
      })
      const upstream = createImUpstreamFetch({ useSystemProxy: true, resolveDns })

      const res = await upstream({
        url: 'https://api.telegram.org/bot_placeholder/getMe',
        method: 'GET',
        headers: {}
      })
      expect(res.status).toBe(200)
      expect(resolveProxy).toHaveBeenCalledWith('https://api.telegram.org/bot_placeholder/getMe')
      expect(proxyFetch).toHaveBeenCalledTimes(1)

      // Literal IMDS IP, forbidden cloud metadata host, and single-label intranet host MUST be blocked under proxy.
      await expect(
        upstream({ url: 'http://169.254.169.254/latest/meta-data/', method: 'GET', headers: {} })
      ).rejects.toThrow()
      await expect(
        upstream({ url: 'http://metadata/latest/meta-data/', method: 'GET', headers: {} })
      ).rejects.toThrow(/Blocked upstream hostname|single-label/i)
      await expect(
        upstream({ url: 'http://intranet/secret', method: 'GET', headers: {} })
      ).rejects.toThrow(/single-label/i)
      await expect(
        upstream({
          url: 'http://metadata.google.internal/computeMetadata/v1/',
          method: 'GET',
          headers: {}
        })
      ).rejects.toThrow(/Blocked upstream hostname/i)

      // DNS rebinding to IMDS or loopback MUST be caught and blocked even when Electron proxy is active (R2-06).
      const rebindImds = createImUpstreamFetch({
        useSystemProxy: true,
        resolveDns: async () => ['169.254.169.254']
      })
      await expect(
        rebindImds({ url: 'https://rebind-imds.example.com/hook', method: 'GET', headers: {} })
      ).rejects.toThrow()
      const rebindLoopback = createImUpstreamFetch({
        useSystemProxy: true,
        resolveDns: async () => ['127.0.0.1']
      })
      await expect(
        rebindLoopback({ url: 'https://rebind-local.example.com/hook', method: 'GET', headers: {} })
      ).rejects.toThrow()
    } finally {
      restoreEnv()
    }
  })

  it('executes strict local DNS lookup when connection is DIRECT', async () => {
    const restoreEnv = clearEnvProxy()
    try {
      setMainHttpClient({
        fetch: vi.fn(),
        proxySession: () => ({ resolveProxy: async () => 'DIRECT' })
      } as unknown as MainHttpClient)
      const resolveDns = vi.fn(async () => {
        throw new Error('direct dns lookup reached')
      })
      const upstream = createImUpstreamFetch({ useSystemProxy: true, resolveDns })
      await expect(
        upstream({ url: 'https://api.telegram.org/bot_placeholder/getMe', method: 'GET', headers: {} })
      ).rejects.toThrow(/direct dns lookup reached/i)
      expect(resolveDns).toHaveBeenCalled()
    } finally {
      restoreEnv()
    }
  })

  it('parses Electron PAC/system proxy strings and resolves Feishu WS proxy env + schema toggle', async () => {
    expect(parseElectronProxyStringForWs('DIRECT')).toBeNull()
    expect(parseElectronProxyStringForWs('PROXY 127.0.0.1:7890; DIRECT')).toBe(
      'http://127.0.0.1:7890'
    )
    expect(parseElectronProxyStringForWs('HTTPS proxy.corp.example:8443')).toBe(
      'https://proxy.corp.example:8443'
    )

    const parsedSchema = FeishuChannelStoredConfigSchema.parse({ useSystemProxy: false })
    expect(parsedSchema.useSystemProxy).toBe(false)

    setMainHttpClient({
      fetch: vi.fn(),
      proxySession: () => ({
        resolveProxy: async (url: string) => {
          expect(url).toBe('https://msg-frontier.feishu.cn/ws/v2')
          return 'PROXY 127.0.0.1:7897; DIRECT'
        }
      })
    } as unknown as MainHttpClient)

    const enabledEnv = await resolveFeishuWsProxyEnv('wss://msg-frontier.feishu.cn/ws/v2', true)
    expect(enabledEnv.HTTPS_PROXY).toBe('http://127.0.0.1:7897')
    expect(enabledEnv.NO_PROXY).toBe('')

    const disabledEnv = await resolveFeishuWsProxyEnv('wss://msg-frontier.feishu.cn/ws/v2', false)
    expect(disabledEnv.HTTPS_PROXY).toBe(process.env.HTTPS_PROXY)
  })
})

describe('P1-34b: Persistent approvals & Telegram offset/self-heal & briefing retry', () => {
  it('persists approval callback tokens and card handles across desktop restarts for both mobile taps and desktop sync', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-im-appr-'))
    tempDirs.push(dir)
    const stateStore = createImBridgeApprovalStateStore(join(dir, 'approvals.json'))
    const cfg = makePairedConfig()

    const sentTokens: string[] = []
    const sendCard = vi.fn(
      async (input: {
        channel: 'feishu' | 'telegram'
        card: { actions: readonly { token: string }[] }
      }) => {
        for (const action of input.card.actions) {
          sentTokens.push(action.token)
        }
        return `${input.channel}_msg_1`
      }
    )
    const updateCard = vi.fn(async () => undefined)
    const decideProposal = vi.fn(async () => ({
      ok: true as const,
      proposal: { ...makeProposal('prop-restart-1'), status: 'approved' as const },
      audit: null
    }))

    // Session 1: push two governance proposals, then dispose (simulate desktop restart).
    const sync1 = new ImBridgeApprovalSync({
      readConfig: async () => cfg,
      onProposalEvent: () => () => undefined,
      decideProposal,
      listPendingProposals: async () => [makeProposal('prop-restart-1'), makeProposal('prop-restart-2')],
      botNameForSession: () => 'Chief',
      sendApprovalCard: sendCard,
      updateApprovalCard: updateCard,
      collectSecrets: async () => [],
      stateStore
    })
    await sync1.pushGovernanceProposal(makeProposal('prop-restart-1'))
    await sync1.pushGovernanceProposal(makeProposal('prop-restart-2'))
    await sync1.flushPersistence()
    sync1.dispose()

    expect(sentTokens.length).toBeGreaterThanOrEqual(4)
    const feishuApproveTokenForP1 = sentTokens[0]!

    // Session 2 (post-restart): fresh instance with same stateStore handles mobile tap on P1
    // AND updates historical mobile cards when P2 is resolved on Desktop.
    const sync2 = new ImBridgeApprovalSync({
      readConfig: async () => cfg,
      onProposalEvent: () => () => undefined,
      decideProposal,
      listPendingProposals: async () => [makeProposal('prop-restart-1'), makeProposal('prop-restart-2')],
      botNameForSession: () => 'Chief',
      sendApprovalCard: sendCard,
      updateApprovalCard: updateCard,
      collectSecrets: async () => [],
      stateStore
    })
    try {
      const outcome = await sync2.handleCallbackTap({
        channel: 'feishu',
        senderUserId: 'ou_owner',
        chatId: 'oc_dm_owner',
        messageId: 'feishu_msg_1',
        token: feishuApproveTokenForP1
      })
      expect(outcome.ok).toBe(true)
      expect(decideProposal).toHaveBeenCalledWith(
        expect.objectContaining({ proposalId: 'prop-restart-1', decision: 'approved' })
      )

      await sync2.markResolved('gov:prop-restart-2', 'Approved on Desktop.')
      expect(updateCard).toHaveBeenCalledWith(
        expect.objectContaining({
          channel: 'feishu',
          messageId: 'feishu_msg_1',
          card: expect.objectContaining({ footerNote: 'Approved on Desktop.', actions: [] })
        })
      )
    } finally {
      sync2.dispose()
    }
  })

  it('persists Telegram update offset across restarts and re-emits connected after transient poll error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-tg-off-'))
    tempDirs.push(dir)
    const offsetStore = createTelegramOffsetStore(join(dir, 'tg-state.json'))
    const offsetsSent: number[] = []
    const statuses: string[] = []
    let pollAttempt = 0

    const makeClient = (
      botToken: string,
      fetchUpstream: ConstructorParameters<typeof TelegramBotClient>[0]['fetchUpstream']
    ) =>
      new TelegramBotClient({
        botToken,
        fetchUpstream,
        offsetStore,
        callbacks: {
          onStatus: (state) => {
            statuses.push(state)
          },
          onMessage: async () => undefined,
          onCallbackQuery: async () => undefined
        }
      })

    let resolveDone!: () => void
    const donePromise = new Promise<void>((r) => {
      resolveDone = r
    })

    const client1 = makeClient('placeholder-bot-token-one', async (req) => {
      if (req.url.endsWith('/getMe')) {
        return new Response(
          JSON.stringify({ ok: true, result: { id: 1, is_bot: true, first_name: 'Pelago', username: 'pelago_test_bot' } }),
          { status: 200 }
        )
      }
      if (req.url.endsWith('/deleteWebhook') || req.url.endsWith('/setMyCommands')) {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })
      }
      if (req.url.endsWith('/getUpdates')) {
        const rawBody = req.body ? Buffer.from(req.body).toString('utf8') : '{}'
        const body = JSON.parse(rawBody) as { offset?: number }
        offsetsSent.push(body.offset ?? 0)
        pollAttempt += 1
        if (pollAttempt === 1) {
          throw new Error('temporary network reset')
        }
        if (pollAttempt === 2) {
          return new Response(
            JSON.stringify({
              ok: true,
              result: [
                {
                  update_id: 42,
                  message: {
                    message_id: 1,
                    date: 1700000000,
                    chat: { id: 777, type: 'private' },
                    from: { id: 777, is_bot: false, first_name: 'Owner' },
                    text: 'hi'
                  }
                }
              ]
            }),
            { status: 200 }
          )
        }
        resolveDone()
        return new Promise<Response>((_, reject) => {
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
      }
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })
    })

    client1.start()
    await donePromise
    client1.stop()

    // Status sequence must show connecting -> connected -> error (poll #1) -> connected (poll #2 recovery)!
    const firstErrIdx = statuses.indexOf('error')
    expect(firstErrIdx).toBeGreaterThan(-1)
    expect(statuses.slice(firstErrIdx + 1)).toContain('connected')

    // Restarted client with the same token MUST resume from offset 43 (not 0).
    let restartedOffset = -1
    let resolveRestart!: () => void
    const restartPromise = new Promise<void>((r) => {
      resolveRestart = r
    })
    const client2 = makeClient('placeholder-bot-token-one', async (req) => {
      if (req.url.endsWith('/getMe')) {
        return new Response(
          JSON.stringify({ ok: true, result: { id: 1, is_bot: true, first_name: 'Pelago', username: 'pelago_test_bot' } }),
          { status: 200 }
        )
      }
      if (req.url.endsWith('/getUpdates')) {
        const rawBody = req.body ? Buffer.from(req.body).toString('utf8') : '{}'
        const body = JSON.parse(rawBody) as { offset?: number }
        restartedOffset = body.offset ?? 0
        resolveRestart()
        return new Promise<Response>((_, reject) => {
          req.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
      }
      return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 })
    })
    client2.start()
    await restartPromise
    client2.stop()

    expect(restartedOffset).toBe(43)
  })

  it('retries failed morning briefings with exponential backoff inside the 3h catchup window', async () => {
    let now = new Date(2026, 5, 10, 9, 5, 0).getTime()
    const cfg = makePairedConfig()
    let calls = 0
    const deliverBriefing = vi.fn(async () => {
      calls += 1
      if (calls === 1) {
        throw new Error('network down after wake')
      }
      if (calls === 2) {
        return null
      }
      return 'msg_ok_3'
    })
    const scheduler = new ImBridgeBriefingScheduler({
      readConfig: async () => cfg,
      listBots: () => [{ id: 'b1', name: 'Chief', paused: false }],
      listDelegations: async () => [],
      listPendingProposals: async () => [],
      listRecentEvents: async () => [],
      listEventRules: async () => [],
      deliverBriefing,
      collectSecrets: async () => [],
      now: () => now,
      retryDelaysMs: [120_000, 300_000, 900_000]
    })
    try {
      // Attempt 1 fails -> schedules retry in +2m; calling tick at +1m does nothing yet.
      await scheduler.tick()
      expect(deliverBriefing).toHaveBeenCalledTimes(1)
      now += 60_000
      await scheduler.tick()
      expect(deliverBriefing).toHaveBeenCalledTimes(1)

      // At +2m retry #1 fires and returns null (disconnected) -> schedules retry in +5m.
      now += 60_000
      await scheduler.tick()
      expect(deliverBriefing).toHaveBeenCalledTimes(2)
      now += 240_000
      await scheduler.tick()
      expect(deliverBriefing).toHaveBeenCalledTimes(2)

      // At +5m retry #2 fires and succeeds -> daily dedup recorded, further ticks do not resend.
      now += 60_000
      await scheduler.tick()
      expect(deliverBriefing).toHaveBeenCalledTimes(3)
      now += 600_000
      await scheduler.tick()
      expect(deliverBriefing).toHaveBeenCalledTimes(3)
    } finally {
      scheduler.dispose()
    }
  })
})

describe('P2-52a: Feishu post mixed media, card fallback/escaping, Telegram HTML, router fallback & /help', () => {
  it('preserves unsupportedAttachment on Feishu post containing text and embedded image', () => {
    const parsed = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_1' } },
        message: {
          chat_id: 'oc_1',
          chat_type: 'p2p',
          message_id: 'om_1',
          message_type: 'post',
          create_time: '1700000000000',
          content: JSON.stringify({
            zh_cn: {
              title: 'Bug Screenshot',
              content: [
                [{ tag: 'text', text: 'Please check this chart' }],
                [{ tag: 'img', image_key: 'img_v3_demo' }]
              ]
            }
          })
        }
      }
    })
    expect(parsed).not.toBeNull()
    expect(parsed?.text).toContain('Please check this chart')
    expect(parsed?.unsupportedAttachment).toBeUndefined()
    expect(parsed?.attachments?.[0]).toMatchObject({ kind: 'image', feishuKey: 'img_v3_demo' })

    const parsedMediaPost = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_1' } },
        message: {
          chat_id: 'oc_1',
          chat_type: 'p2p',
          message_id: 'om_2',
          message_type: 'post',
          create_time: '1700000000001',
          content: JSON.stringify({
            zh_cn: {
              content: [
                [{ tag: 'text', text: 'Video clip' }],
                [{ tag: 'media', file_key: 'vid_demo' }]
              ]
            }
          })
        }
      }
    })
    expect(parsedMediaPost?.unsupportedAttachment).toBe('media')
  })

  it('falls back to plain text when Feishu interactive card delivery fails and escapes footerNote', async () => {
    const card = buildFeishuCard20({
      title: 'Alert',
      markdown: 'Body',
      footerNote: 'Status <script>&alert</script>'
    })
    const footerEl = card.body.elements.at(-1) as { content: string }
    expect(footerEl.content).toContain('&lt;script&gt;&amp;alert&lt;/script&gt;')
    expect(footerEl.content).not.toContain('<script>')

    const sendTextMessage = vi.fn(async () => ({ messageId: 'om_plain_fallback' }))
    const markOutbound = vi.fn()
    const msgId = await deliverImTextOrMarkdown(
      {
        feishuRest: {
          sendInteractiveCard: vi.fn(async () => {
            throw new Error('Feishu card rejected 230099')
          }),
          replyMessage: vi.fn(async () => {
            throw new Error('reply card rejected')
          }),
          sendTextMessage
        } as unknown as Parameters<typeof deliverImTextOrMarkdown>[0]['feishuRest'],
        telegram: null,
        markOutbound
      },
      {
        channel: 'feishu',
        dmChatId: 'oc_1',
        title: 'Chief',
        text: 'Completed audit summary.',
        markdown: true
      }
    )
    expect(msgId).toBe('om_plain_fallback')
    expect(sendTextMessage).toHaveBeenCalledWith('oc_1', 'Chief\n\nCompleted audit summary.')
    expect(markOutbound).toHaveBeenCalledWith('feishu')
  })

  it('converts Markdown headings, unordered lists, and safe http(s) links to Telegram HTML', () => {
    const html = markdownToTelegramHtml(
      [
        '## Weekly Report',
        '- Check [Docs](https://pelago.example/docs?a=1&b=2)',
        '* Ignore [Bad](javascript:alert(1)) & `code <tag>`'
      ].join('\n')
    )
    expect(html).toContain('<b>Weekly Report</b>')
    expect(html).toContain('• Check <a href="https://pelago.example/docs?a=1&amp;b=2">Docs</a>')
    expect(html).toContain('• Ignore [Bad](javascript:alert(1)) &amp; <code>code &lt;tag&gt;</code>')
    expect(html).not.toContain('href="javascript:')
  })

  it('logs scrubbed warning and sends plain-text fallback when chat turn reply delivery rejects', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const deliverReply = vi
      .fn()
      .mockRejectedValueOnce(new Error('card failed with secret_value_xyz'))
      .mockResolvedValueOnce(undefined)

    await deliverCompletedImReplies({
      entries: [
        {
          id: 'p1',
          messageRef: 'feishu:m1',
          channel: 'feishu',
          dmChatId: 'oc_1',
          replyToMessageId: 'm1',
          botId: 'b1',
          botName: 'Chief',
          createdAt: Date.now()
        }
      ],
      safeReply: 'All done',
      failed: false,
      secrets: ['secret_value_xyz'],
      deliverReply
    })

    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(String(warnSpy.mock.calls[0]?.[0])).not.toContain('secret_value_xyz')
    expect(deliverReply).toHaveBeenCalledTimes(2)
    expect(deliverReply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        channel: 'feishu',
        failed: true,
        plainTextFallback: true
      })
    )
    expect(deliverReply.mock.calls[1]?.[0].text).not.toContain('secret_value_xyz')
  })

  it('documents /pipeline approve and reject in /help', () => {
    const help = formatImHelpText()
    expect(help).toContain('approve <id>')
    expect(help).toContain('reject <id>')
  })
})
