// Invariant tests for IM pairing, 0-token commands, real-journal turn correlation & owner stamping.
import { describe, expect, it, vi } from 'vitest'
import type { AgentSessionExecutionLocation } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionTurnCompletionEvent } from '../../shared/agent-session/view/agent-session-turn-completion-wire'
import type { Bot } from '../../shared/bot-types'
import { actsForOwner } from '../../shared/bots/bot-acts-for'
import { readConnectorMessageAsker } from '../../shared/connector-message-asker'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { ImBridgeOwnerBinding } from '../../shared/im-bridge/im-bridge-schemas'
import { firstMessageActsFor } from '../bots/bot-request-asker'
import {
  buildVerifiedOwnerImAsker,
  ImBridgeChatRouter,
  type ImChatRouterHost
} from './im-bridge-chat-router'
import { parseImModelSpec } from './im-bridge-command-format'
import { ImBridgeCommandRouter } from './im-bridge-command-router'
import {
  IM_CAPTION_ATTACHMENT_IGNORED_NOTICE,
  IM_UNSUPPORTED_ATTACHMENT_NOTICE,
  parseFeishuInboundMessage,
  parseTelegramInboundMessage,
  type ImInboundMessage
} from './im-bridge-inbound-types'
import { dispatchInboundImMessage } from './im-bridge-owner-dispatch'
import {
  IM_PAIRING_TTL_MS,
  ImBridgePairingStore,
  isVerifiedPairedOwnerMessage
} from './im-bridge-pairing-store'

function makeBot(partial: Partial<Bot> & { id: string; name: string }): Bot {
  return {
    id: partial.id,
    name: partial.name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: partial.id,
    agent: partial.agent ?? 'pelago-direct',
    folderWorkspaceId: partial.folderWorkspaceId ?? `fw-${partial.id}`,
    avatar: 'mascot:whale',
    paused: partial.paused ?? false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    chatSessionId: partial.chatSessionId ?? null,
    linear: null,
    github: null,
    createdAt: 1000,
    updatedAt: 1000,
    ...(partial.org ? { org: partial.org } : {}),
    ...(partial.launch ? { launch: partial.launch } : {}),
    ...(partial.modelFabric ? { modelFabric: partial.modelFabric } : {})
  }
}

describe('ImBridgePairingStore & fail-closed P2P trust boundary', () => {
  it('enforces P2P-only, constant-time single-use pairing, rollback on persist failure, 5-try lockout & TTL', async () => {
    let clock = 1_000_000
    let failNextSave = false
    const persistedRef: { current: ImBridgeOwnerBinding | null } = { current: null }
    const store = new ImBridgePairingStore(
      {
        setPairedOwner: async (_channel, owner) => {
          if (failNextSave) {
            failNextSave = false
            throw new Error('disk full')
          }
          persistedRef.current = owner
          return {
            version: 1,
            feishu: {
              enabled: true,
              domain: 'feishu',
              appId: 'cli_1',
              allowPrivateNetwork: false,
              pushSubscriptions: {
                governanceApprovals: true,
                inlineToolApprovals: true,
                failFastAlerts: true,
                delegationReports: true,
                briefingDigests: false
              },
              pairedOwner: owner
            },
            telegram: {
              enabled: false,
              allowPrivateNetwork: false,
              useSystemProxy: true,
              pushSubscriptions: {
                governanceApprovals: true,
                inlineToolApprovals: true,
                failFastAlerts: true,
                delegationReports: true,
                briefingDigests: false
              },
              pairedOwner: null
            }
          }
        }
      },
      { now: () => clock }
    )

    const issued = store.startPairing('feishu')
    expect(issued.code).toMatch(/^\d{6}$/)

    // Group chat attempt must be rejected WITHOUT consuming attempts or binding.
    const groupRes = await store.verifyAndBind('feishu', {
      rawCode: issued.code,
      senderUserId: 'ou_owner',
      dmChatId: 'oc_group',
      isPrivateChat: false
    })
    expect(groupRes.status).toBe('group_rejected')
    expect(store.getPublicPairingState('feishu')?.attemptsRemaining).toBe(5)

    // 4 wrong attempts leave 1 remaining; 5th wrong attempt globally invalidates the code.
    const wrongCode = issued.code === '000000' ? '999999' : '000000'
    for (let i = 4; i >= 1; i -= 1) {
      const bad = await store.verifyAndBind('feishu', {
        rawCode: wrongCode,
        senderUserId: 'ou_attacker',
        dmChatId: 'oc_dm_a',
        isPrivateChat: true
      })
      expect(bad).toEqual({ status: 'invalid', attemptsRemaining: i })
    }
    const locked = await store.verifyAndBind('feishu', {
      rawCode: wrongCode,
      senderUserId: 'ou_attacker',
      dmChatId: 'oc_dm_a',
      isPrivateChat: true
    })
    expect(locked.status).toBe('locked')
    expect(store.getPublicPairingState('feishu')).toBeNull()

    // TTL expiry invalidates unused code.
    const expIssued = store.startPairing('feishu')
    clock += IM_PAIRING_TTL_MS + 1
    expect(
      (
        await store.verifyAndBind('feishu', {
          rawCode: expIssued.code,
          senderUserId: 'ou_owner',
          dmChatId: 'oc_dm_owner',
          isPrivateChat: true
        })
      ).status
    ).toBe('expired')

    // Persistence failure restores active code cleanly; retry succeeds & sanitizes control chars in display name.
    const valid = store.startPairing('feishu')
    failNextSave = true
    await expect(
      store.verifyAndBind('feishu', {
        rawCode: valid.code,
        senderUserId: 'ou_owner',
        senderDisplayName: 'Owner\u0000\nName',
        dmChatId: 'oc_dm_owner',
        isPrivateChat: true
      })
    ).rejects.toThrow('disk full')
    expect(store.getPublicPairingState('feishu')).not.toBeNull()

    const ok = await store.verifyAndBind('feishu', {
      rawCode: valid.code,
      senderUserId: 'ou_owner',
      senderDisplayName: 'Owner\u0000\nName',
      dmChatId: 'oc_dm_owner',
      isPrivateChat: true
    })
    expect(ok.status).toBe('paired')
    expect(persistedRef.current?.ownerDisplayName).toBe('Owner Name')

    // Replay is rejected after single use.
    expect(
      (
        await store.verifyAndBind('feishu', {
          rawCode: valid.code,
          senderUserId: 'ou_other',
          dmChatId: 'oc_dm_other',
          isPrivateChat: true
        })
      ).status
    ).toBe('no_active_code')

    // Fail-closed sender verification rejects group chats & strangers.
    expect(
      isVerifiedPairedOwnerMessage(persistedRef.current, {
        senderUserId: 'ou_owner',
        chatId: 'oc_dm_owner',
        isPrivateChat: true
      })
    ).toBe(true)
    expect(
      isVerifiedPairedOwnerMessage(persistedRef.current, {
        senderUserId: 'ou_owner',
        chatId: 'oc_group',
        isPrivateChat: false
      })
    ).toBe(false)
    expect(
      isVerifiedPairedOwnerMessage(persistedRef.current, {
        senderUserId: 'ou_stranger',
        chatId: 'oc_dm_owner',
        isPrivateChat: true
      })
    ).toBe(false)
  })

  it('parses Feishu & Telegram inbound events (including locale-wrapped post) and ignores bot loops', () => {
    const feishuMsg = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_123' } },
        message: {
          message_id: 'om_1',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'text',
          content: JSON.stringify({ text: '@_user_1 /status' })
        }
      }
    })
    expect(feishuMsg?.text).toBe('/status')
    expect(feishuMsg?.isPrivateChat).toBe(true)
    const localePost = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_123' } },
        message: {
          message_id: 'om_p',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'post',
          content: JSON.stringify({
            zh_cn: { title: '日报', content: [[{ tag: 'text', text: '正常' }]] }
          })
        }
      }
    })
    expect(localePost?.text).toBe('日报\n正常')

    expect(
      parseFeishuInboundMessage('im.message.receive_v1', {
        event: {
          sender: { sender_type: 'app', sender_id: { open_id: 'ou_bot' } },
          message: {
            message_id: 'om_2',
            chat_id: 'oc_dm',
            chat_type: 'p2p',
            message_type: 'text',
            content: '{"text":"loop"}'
          }
        }
      })
    ).toBeNull()

    const tgMsg = parseTelegramInboundMessage({
      message_id: 9,
      from: { id: 777, is_bot: false, first_name: 'Alice\u0007' },
      chat: { id: 777, type: 'private' },
      text: '/briefing weekly'
    })
    expect(tgMsg?.senderDisplayName).toBe('Alice')
    expect(
      parseTelegramInboundMessage({
        message_id: 10,
        from: { id: 1, is_bot: true, first_name: 'SelfBot' },
        chat: { id: 777, type: 'private' },
        text: 'loop'
      })
    ).toBeNull()
  })
})

describe('ImBridgeCommandRouter & ImBridgeChatRouter', () => {
  it('executes zero-token commands, handles multi-word bot names, stays silent in groups & scrubs secrets', async () => {
    expect(parseImModelSpec('pelago-direct/DeepSeek/deepseek-chat')).toEqual({
      agent: 'pelago-direct',
      modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' }
    })
    expect(parseImModelSpec('deepseek/')).toBeNull()

    const secretVal = 'sk-command-leak-should-be-scrubbed-9999' // ztc-privacy-allow
    const chief = makeBot({
      id: 'bot-chief',
      name: 'Chief',
      agent: 'pelago-direct',
      chatSessionId: 'sess-chief',
      org: { role: 'chief' },
      modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' }
    })
    const reviewer = makeBot({
      id: 'bot-rev',
      name: 'Code Reviewer',
      agent: 'claude',
      chatSessionId: 'sess-rev'
    })
    const claudeHelper = makeBot({
      id: 'bot-ch',
      name: 'Claude Helper',
      agent: 'codex',
      chatSessionId: 'sess-ch'
    })
    let activeBotId: string | undefined
    const switchedCalls: string[] = []
    const router = new ImBridgeCommandRouter({
      pairing: { verifyAndBind: vi.fn(async () => ({ status: 'no_active_code' as const })) },
      listBots: () => [chief, reviewer, claudeHelper],
      listDepartments: async () => [],
      listDelegations: async () => [],
      listPendingProposals: async () => [],
      listRecentEvents: async () => {
        throw new Error('events sqlite not ready')
      },
      listEventRules: async () => [],
      listPendingInlineApprovals: async () => [
        {
          sessionId: 'sess-chief',
          itemId: 'item-1',
          botName: 'Chief',
          title: `Run curl -H "Bearer ${secretVal}"`
        }
      ],
      isBotSessionWorking: (sid) => sid === 'sess-chief',
      setActiveBotId: async (_ch, botId) => {
        activeBotId = botId
      },
      stopBotSession: async (bot) => ({ stopped: true, message: `Stopped ${bot.name}` }),
      switchBotModel: async (bot, spec) => {
        switchedCalls.push(
          `${bot.id}:${spec.agent ?? ''}:${spec.modelFabric?.providerId ?? ''}/${spec.modelFabric?.modelId ?? spec.model ?? ''}`
        )
        return `Switched ${bot.name}`
      },
      collectSecrets: async () => [secretVal],
      getTelegramBotUsername: () => 'pelago_bot'
    })

    const msg = (text: string, isPrivateChat = true): ImInboundMessage => ({
      channel: 'telegram',
      senderUserId: '777',
      chatId: isPrivateChat ? '777' : '-100123',
      isPrivateChat,
      messageId: '1',
      text,
      timestampMs: 1_700_000_000_000
    })

    // `/pair` in group chat MUST stay completely silent (`null`), never replying to strangers.
    expect(await router.tryHandlePairingCommand(msg('/pair 123456', false))).toBeNull()
    // Commands addressed to another Telegram bot are ignored.
    expect(await router.tryHandleOwnerCommand(msg('/status@other_bot'), {})).toBeNull()

    // `/briefing` gracefully degrades when events DB throws and omits internal LLM prompt lead.
    const briefing = await router.tryHandleOwnerCommand(msg('/briefing daily'), { activeBotId })
    expect(briefing?.replyText).toContain('The last 24 hours in numbers')
    expect(briefing?.replyText).not.toContain('Please read this briefing and tell me')

    // `/approvals` scrubs vault secrets from tool approval titles.
    const approvals = await router.tryHandleOwnerCommand(msg('/approvals'), { activeBotId })
    expect(approvals?.replyText).not.toContain(secretVal)

    // Multi-word `/model Code Reviewer` inspects WITHOUT mutating model!
    const inspectMulti = await router.tryHandleOwnerCommand(msg('/model Code Reviewer'), {
      activeBotId
    })
    expect(inspectMulti?.replyText).toContain('Code Reviewer')
    expect(switchedCalls).toEqual([])

    // `/model claude` switches active bot to `claude` instead of being hijacked by `"Claude Helper"`.
    await router.tryHandleOwnerCommand(msg('/model claude'), { activeBotId })
    expect(switchedCalls).toEqual(['bot-chief:claude:/'])

    // Multi-word `/model Code Reviewer deepseek/deepseek-reasoner` switches the right bot cleanly.
    await router.tryHandleOwnerCommand(msg('/model Code Reviewer deepseek/deepseek-reasoner'), {
      activeBotId
    })
    expect(switchedCalls).toEqual([
      'bot-chief:claude:/',
      'bot-rev:pelago-direct:deepseek/deepseek-reasoner'
    ])
  })

  it('stamps verified owner asker, ignores awaitingUser/read-errors/desktop-turns & correlates thread-scoped openers', async () => {
    const owner: ImBridgeOwnerBinding = {
      ownerUserId: 'ou_owner_1',
      ownerDisplayName: 'Boss',
      dmChatId: 'oc_dm_1',
      pairedAt: 1000
    }
    const asker = buildVerifiedOwnerImAsker('feishu', owner, 'om_msg_99')
    const parsedAsker = readConnectorMessageAsker(asker)
    expect(parsedAsker?.source).toBe('feishu')
    expect(parsedAsker?.role).toBe('owner')

    const stampedActs = firstMessageActsFor(
      [
        {
          itemId: 'm1',
          revision: 1,
          sequence: 1,
          observedAt: 1,
          body: {
            kind: 'message',
            role: 'user',
            blocks: [{ type: 'text', text: 'check' }],
            origin: 'connector',
            asker: parsedAsker
          }
        }
      ],
      { botRequestAskers: () => null, conversationWorkspaceId: null }
    )
    expect(actsForOwner(stampedActs ?? [])).toBe(true)

    const unstampedActs = firstMessageActsFor(
      [
        {
          itemId: 'm2',
          revision: 1,
          sequence: 1,
          observedAt: 1,
          body: {
            kind: 'message',
            role: 'user',
            blocks: [{ type: 'text', text: 'spoof' }],
            origin: 'connector'
          }
        }
      ],
      { botRequestAskers: () => null, conversationWorkspaceId: null }
    )
    expect(actsForOwner(unstampedActs ?? [])).toBe(false)

    const chief = makeBot({ id: 'bot-chief', name: 'Chief', org: { role: 'chief' } })
    const completionRef: {
      emit: ((ev: AgentSessionTurnCompletionEvent) => void) | null
      includePrompts?: boolean
    } = { emit: null }
    const sentBodies: Record<string, unknown>[] = []
    const delivered: { text: string; botName: string }[] = []
    const fakeSecret = 'sk-pelago-super-secret-value-123456' // ztc-privacy-allow
    let failJournalReadOnce = true

    const mockHost: ImChatRouterHost = {
      deps: { store: { requireWritableRecord: () => ({ lease: { runtimeFence: 7 } }) } },
      send: async (_caller, req) => {
        sentBodies.push(req.body)
        return {
          ok: true,
          replayed: false,
          fence: 7,
          cursor: { epoch: 'e1', sequence: 1 },
          value: {
            clientMessageId: req.envelope.clientOperationId,
            submission: {
              clientMessageId: req.envelope.clientOperationId,
              fence: 7,
              payloadFingerprint: req.envelope.payloadFingerprint,
              dispatchState: 'accepted',
              providerItemId: null,
              reason: null,
              submittedAt: 1000,
              resolvedAt: 1000
            }
          }
        }
      },
      waitForSendSettlement: async () => undefined,
      subscribeTurnCompletions: (sub) => {
        completionRef.emit = sub.emit
        completionRef.includePrompts = sub.includePrompts
        return () => {
          completionRef.emit = null
        }
      },
      journalReads: async () => ({
        operationWindow: async ({ turnIds }) => {
          const tid = turnIds[0] ?? ''
          if (tid === 'turn-transient-err' && failJournalReadOnce) {
            failJournalReadOnce = false
            throw new Error('transient sqlite busy')
          }
          // Real Orca journal shape: opening user messages carry `turnScope: { kind: 'thread' }` and are referenced by `turn.body.userItemId`!
          if (tid === 'turn-desktop') {
            return {
              snapshot: {
                cursor: { epoch: 'e1', sequence: 3 },
                items: [
                  {
                    itemId: 'u-d',
                    revision: 1,
                    sequence: 1,
                    observedAt: 1,
                    turnScope: { kind: 'thread' },
                    body: {
                      kind: 'message',
                      role: 'user',
                      blocks: [{ type: 'text', text: 'desktop hi' }]
                    }
                  },
                  {
                    itemId: 't-d',
                    revision: 1,
                    sequence: 2,
                    observedAt: 2,
                    body: {
                      kind: 'turn',
                      turnId: 'turn-desktop',
                      userItemId: 'u-d',
                      state: 'completed'
                    }
                  },
                  {
                    itemId: 'a-d',
                    revision: 1,
                    sequence: 3,
                    observedAt: 3,
                    turnScope: { kind: 'turn', turnItemId: 't-d' },
                    body: {
                      kind: 'message',
                      role: 'assistant',
                      blocks: [{ type: 'text', text: 'desktop reply' }]
                    }
                  }
                ]
              }
            }
          }
          return {
            snapshot: {
              cursor: { epoch: 'e1', sequence: 6 },
              items: [
                {
                  itemId: 'u-im',
                  revision: 1,
                  sequence: 4,
                  observedAt: 4,
                  turnScope: { kind: 'thread' },
                  body: {
                    kind: 'message',
                    role: 'user',
                    blocks: [{ type: 'text', text: 'hello' }],
                    origin: 'connector',
                    asker: parsedAsker
                  }
                },
                {
                  itemId: 't-im',
                  revision: 1,
                  sequence: 5,
                  observedAt: 5,
                  body: {
                    kind: 'turn',
                    turnId: 'turn-im',
                    userItemId: 'u-im',
                    state: 'completed'
                  }
                },
                {
                  itemId: 'a-im',
                  revision: 1,
                  sequence: 6,
                  observedAt: 6,
                  turnScope: { kind: 'turn', turnItemId: 't-im' },
                  body: {
                    kind: 'message',
                    role: 'assistant',
                    blocks: [{ type: 'text', text: `All clear! key=${fakeSecret}` }]
                  }
                }
              ]
            }
          }
        }
      })
    }

    const router = new ImBridgeChatRouter({
      listBots: () => [chief],
      listDepartments: async () => [],
      ensureBotChatSession: async () => 'sess-1',
      requireHost: async () => mockHost,
      getHost: () => null, // Proves attachToHost attaches directly to requireHost() even when getHost() is null.
      onHostChanged: () => () => undefined,
      collectSecrets: async () => [fakeSecret],
      deliverReply: async ({ botName, text }) => {
        delivered.push({ botName, text })
      }
    })
    router.start()

    const res = await router.dispatchOwnerMessage({
      msg: {
        channel: 'feishu',
        senderUserId: owner.ownerUserId,
        chatId: owner.dmChatId,
        isPrivateChat: true,
        messageId: 'om_msg_99',
        text: 'hello',
        timestampMs: 2000
      },
      owner
    })
    expect(res.ok).toBe(true)
    expect(completionRef.includePrompts).toBe(true)
    expect(sentBodies[0]?.origin).toBe('connector')
    expect(sentBodies[0]?.asker).toEqual(asker)

    const scope: AgentSessionExecutionLocation = {
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      wslDistro: null,
      workspaceId: 'fw-bot-chief',
      workspaceKind: 'folder'
    }

    // 1. Paused turn (`awaitingUser: true`) must NOT consume pending IM turn or send fake reply.
    completionRef.emit?.({
      type: 'completion',
      completion: {
        scope,
        sessionId: 'sess-1',
        turnId: 'turn-im',
        outcome: 'success',
        awaitingUser: true,
        completedAt: 2000
      }
    })
    // 2. Transient journal read error must NOT pop pending IM turn.
    completionRef.emit?.({
      type: 'completion',
      completion: {
        scope,
        sessionId: 'sess-1',
        turnId: 'turn-transient-err',
        outcome: 'success',
        completedAt: 2001
      }
    })
    // 3. Unrelated Desktop turn (thread-scoped opener) must NOT hijack pending IM turn.
    completionRef.emit?.({
      type: 'completion',
      completion: {
        scope,
        sessionId: 'sess-1',
        turnId: 'turn-desktop',
        outcome: 'success',
        journalCursor: { epoch: 'e1', sequence: 3 },
        completedAt: 2002
      }
    })
    // 4. Matching IM turn completion delivers scrubbed reply cleanly.
    completionRef.emit?.({
      type: 'completion',
      completion: {
        scope,
        sessionId: 'sess-1',
        turnId: 'turn-im',
        outcome: 'success',
        journalCursor: { epoch: 'e1', sequence: 6 },
        completedAt: 2003
      }
    })

    await vi.waitFor(() => {
      expect(delivered.length).toBe(1)
    })
    expect(delivered[0]?.botName).toBe('Chief')
    expect(delivered[0]?.text).not.toContain(fakeSecret)
    expect(delivered[0]?.text).toContain('All clear!')
    router.dispose()
  })

  it('parses supported images/docs into attachments and replies politely to unsupported media while staying silent for unpaired senders & groups', async () => {
    const feishuImg = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner_1' } },
        message: {
          message_id: 'om_img_1',
          chat_id: 'oc_dm_1',
          chat_type: 'p2p',
          message_type: 'image',
          content: JSON.stringify({ image_key: 'img_v3_1' })
        }
      }
    })
    expect(feishuImg?.unsupportedAttachment).toBeUndefined()
    expect(feishuImg?.attachments?.[0]).toMatchObject({ kind: 'image', feishuKey: 'img_v3_1' })
    expect(feishuImg?.text).toBe('')

    const feishuAudio = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner_1' } },
        message: {
          message_id: 'om_aud_1',
          chat_id: 'oc_dm_1',
          chat_type: 'p2p',
          message_type: 'audio',
          content: JSON.stringify({ file_key: 'aud_1', duration: 6400 })
        }
      }
    })
    expect(feishuAudio?.unsupportedAttachment).toBeUndefined()
    expect(feishuAudio?.attachments?.[0]).toMatchObject({
      kind: 'audio',
      feishuKey: 'aud_1',
      durationSec: 6
    })

    const feishuVideo = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner_1' } },
        message: {
          message_id: 'om_vid_1',
          chat_id: 'oc_dm_1',
          chat_type: 'p2p',
          message_type: 'media',
          content: JSON.stringify({ file_key: 'vid_1' })
        }
      }
    })
    expect(feishuVideo?.unsupportedAttachment).toBe('video')
    expect(feishuVideo?.text).toBe('')

    const feishuEmptyText = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner_1' } },
        message: {
          message_id: 'om_txt_empty',
          chat_id: 'oc_dm_1',
          chat_type: 'p2p',
          message_type: 'text',
          content: JSON.stringify({ text: '   ' })
        }
      }
    })
    expect(feishuEmptyText).toBeNull()

    const tgPhotoNoCaption = parseTelegramInboundMessage({
      message_id: 21,
      from: { id: 777, is_bot: false, first_name: 'Owner' },
      chat: { id: 777, type: 'private' },
      photo: [{ file_id: 'abc' }]
    })
    expect(tgPhotoNoCaption?.unsupportedAttachment).toBeUndefined()
    expect(tgPhotoNoCaption?.attachments?.[0]).toMatchObject({ kind: 'image', telegramFileId: 'abc' })

    const tgVoiceNoCaption = parseTelegramInboundMessage({
      message_id: 210,
      from: { id: 777, is_bot: false, first_name: 'Owner' },
      chat: { id: 777, type: 'private' },
      voice: { file_id: 'voice_1', duration: 8 }
    })
    expect(tgVoiceNoCaption?.unsupportedAttachment).toBeUndefined()
    expect(tgVoiceNoCaption?.attachments?.[0]).toMatchObject({
      kind: 'audio',
      telegramFileId: 'voice_1',
      durationSec: 8
    })

    const tgVideoNoCaption = parseTelegramInboundMessage({
      message_id: 211,
      from: { id: 777, is_bot: false, first_name: 'Owner' },
      chat: { id: 777, type: 'private' },
      video: { file_id: 'video_1' }
    })
    expect(tgVideoNoCaption?.unsupportedAttachment).toBe('video')

    // Sec L-1: prototype keys on Feishu message_type map safely to 'media'.
    const feishuProto = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner_1' } },
        message: {
          message_id: 'om_proto_1',
          chat_id: 'oc_dm_1',
          chat_type: 'p2p',
          message_type: 'toString',
          content: '{}'
        }
      }
    })
    expect(feishuProto?.unsupportedAttachment).toBe('media')

    const tgVideoWithCaption = parseTelegramInboundMessage({
      message_id: 22,
      from: { id: 777, is_bot: false, first_name: 'Owner' },
      chat: { id: 777, type: 'private' },
      caption: 'Summarize this',
      video: { file_id: 'video_2' }
    })
    expect(tgVideoWithCaption?.unsupportedAttachment).toBe('video')
    expect(tgVideoWithCaption?.text).toBe('Summarize this')

    const tgServiceEvent = parseTelegramInboundMessage({
      message_id: 23,
      from: { id: 777, is_bot: false, first_name: 'Owner' },
      chat: { id: 777, type: 'private' }
    })
    expect(tgServiceEvent).toBeNull()

    const sentReplies: { channel: string; dmChatId: string; text: string }[] = []
    const chatDispatch = vi.fn(async () => ({ ok: true as const }))
    const commandTry = vi.fn(async () => null)
    const deps = {
      configStore: {
        readConfig: async () => ({
          config: {
            feishu: { pairedOwner: { ownerUserId: 'ou_owner_1', dmChatId: 'oc_dm_1', pairedAt: 1000 } },
            telegram: { pairedOwner: { ownerUserId: '777', dmChatId: '777', pairedAt: 1000 } }
          }
        })
      },
      commandRouter: { tryHandlePairingCommand: commandTry, tryHandleOwnerCommand: commandTry },
      chatRouter: { dispatchOwnerMessage: chatDispatch },
      transports: {
        sendTextOrMarkdown: async (input: { channel: string; dmChatId: string; text: string }) => {
          sentReplies.push({ channel: input.channel, dmChatId: input.dmChatId, text: input.text })
          return 'mid-1'
        }
      },
      notifyChanged: vi.fn()
    } as unknown as Parameters<typeof dispatchInboundImMessage>[0]

    await dispatchInboundImMessage(deps, feishuVideo!)
    await dispatchInboundImMessage(deps, tgVideoNoCaption!)
    await dispatchInboundImMessage(deps, { ...feishuVideo!, senderUserId: 'ou_stranger', messageId: 'om_stranger' })
    await dispatchInboundImMessage(deps, {
      ...tgVideoNoCaption!,
      chatId: '-100999',
      isPrivateChat: false,
      messageId: '24'
    })
    expect(chatDispatch).not.toHaveBeenCalled()
    expect(sentReplies).toEqual([
      { channel: 'feishu', dmChatId: 'oc_dm_1', text: IM_UNSUPPORTED_ATTACHMENT_NOTICE },
      { channel: 'telegram', dmChatId: '777', text: IM_UNSUPPORTED_ATTACHMENT_NOTICE }
    ])

    // Bug #13: Telegram unsupported video WITH caption notifies that attachment was ignored AND still delivers caption text.
    await dispatchInboundImMessage(deps, tgVideoWithCaption!)
    expect(chatDispatch).toHaveBeenCalledTimes(1)
    expect(sentReplies[2]).toEqual({
      channel: 'telegram',
      dmChatId: '777',
      text: IM_CAPTION_ATTACHMENT_IGNORED_NOTICE
    })
  })
})
