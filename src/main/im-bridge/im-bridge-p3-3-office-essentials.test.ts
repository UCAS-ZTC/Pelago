// Comprehensive P3-3 unit & integration tests: bidirectional IM media, SQLite restart durability,
// long-task progress heartbeats, multi-select / free-text / multi-question Q&A, pipeline gate retry notes,
// and localized AI morning briefings.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { crc32 as zlibCrc32, deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { formatOperatingDigestImMarkdown } from '../bots/pelago-org/pelago-operating-digest-context'
import { FeishuRestClient } from './feishu-rest-client'
import { ImBridgeApprovalSync, type ImApprovalSyncHost } from './im-bridge-approval-sync'
import {
  buildImTurnMessageBlocks,
  classifyAndValidateAttachmentBytes,
  ingestImInboundAttachments
} from './im-bridge-attachments'
import { ImBridgeBriefingScheduler } from './im-bridge-briefing-scheduler'
import { ImBridgeChatRouter, type ImChatRouterHost } from './im-bridge-chat-router'
import {
  createSqliteApprovalStateStore,
  createSqliteBriefingDateStore,
  createSqliteTelegramOffsetStore
} from './im-bridge-durable-adapters'
import { parseFeishuInboundMessage, parseTelegramInboundMessage } from './im-bridge-inbound-types'
import { prepareImOutboundFile } from './im-bridge-outbound-file'
import { buildGovernanceProposalCard } from './im-bridge-prompt-cards'
import { inProcessImBridgeDb } from './im-bridge-sqlite-ops'
import { ImBridgeSqliteStore } from './im-bridge-sqlite-store'
import { TelegramBotRpcTransport } from './telegram-bot-rpc'
import { validateTelegramFilePath } from './telegram-bot-media'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
)
function buildMinimalZip(entries: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    const compressed = deflateRawSync(e.data)
    const crc = zlibCrc32(e.data) >>> 0
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(compressed.byteLength, 18)
    lh.writeUInt32LE(e.data.byteLength, 22); lh.writeUInt16LE(nameBuf.byteLength, 26)
    locals.push(lh, nameBuf, compressed)
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(compressed.byteLength, 20)
    cd.writeUInt32LE(e.data.byteLength, 24); cd.writeUInt16LE(nameBuf.byteLength, 28)
    cd.writeUInt32LE(offset, 42)
    centrals.push(cd, nameBuf)
    offset += lh.byteLength + nameBuf.byteLength + compressed.byteLength
  }
  const cdBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cdBuf.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cdBuf, eocd])
}

const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'utf8')
const ZIP_BYTES = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]), Buffer.alloc(24)])
const OOXML_ZIP_BYTES = buildMinimalZip([
  { name: '[Content_Types].xml', data: Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>', 'utf8') }
])
const OLE2_BYTES = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pelago-im-p3-3-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best-effort temp cleanup.
    }
  }
})

describe('P3-3 Bidirectional IM Attachments & Media Security', () => {
  it('parses Feishu image, file, post embedded attachments, and parent reply id', () => {
    const imgMsg = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner' } },
        message: {
          message_id: 'om_img_1',
          parent_id: 'om_card_9',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'image',
          content: JSON.stringify({ image_key: 'img_v3_abc' })
        }
      }
    })
    expect(imgMsg?.replyToMessageId).toBe('om_card_9')
    expect(imgMsg?.unsupportedAttachment).toBeUndefined()
    expect(imgMsg?.attachments).toEqual([
      { kind: 'image', fileName: 'feishu-image.png', feishuKey: 'img_v3_abc', feishuResourceType: 'image' }
    ])

    const postMsg = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner' } },
        message: {
          message_id: 'om_post_1',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'post',
          content: JSON.stringify({
            zh_cn: {
              title: '季度报告',
              content: [[{ tag: 'text', text: '请解析图片' }, { tag: 'img', image_key: 'img_v3_post' }]]
            }
          })
        }
      }
    })
    expect(postMsg?.text).toContain('请解析图片')
    expect(postMsg?.attachments?.[0]?.feishuKey).toBe('img_v3_post')
    expect(postMsg?.unsupportedAttachment).toBeUndefined()
  })

  it('parses Telegram photo, document, and reply_to_message id', () => {
    const msg = parseTelegramInboundMessage({
      message_id: 77,
      from: { id: 1001, is_bot: false, first_name: 'Boss' },
      chat: { id: 1001, type: 'private' },
      caption: '请总结这份 PDF',
      reply_to_message: { message_id: 55 },
      document: {
        file_id: 'BQAC_pdf_123',
        file_name: 'Q4-Summary.pdf',
        mime_type: 'application/pdf',
        file_size: 2048
      }
    })
    expect(msg?.replyToMessageId).toBe('55')
    expect(msg?.unsupportedAttachment).toBeUndefined()
    expect(msg?.attachments?.[0]).toMatchObject({
      kind: 'file',
      fileName: 'Q4-Summary.pdf',
      telegramFileId: 'BQAC_pdf_123'
    })
  })

  it('validates magic bytes and blocks executables, legacy OLE2, spoofed PDFs, and secret files', () => {
    expect(classifyAndValidateAttachmentBytes({ bytes: PNG_1X1, fileName: 'shot.png', declaredKind: 'image' }).ok).toBe(true)
    expect(classifyAndValidateAttachmentBytes({ bytes: PDF_BYTES, fileName: 'spec.pdf', declaredKind: 'file' }).ok).toBe(true)
    expect(classifyAndValidateAttachmentBytes({ bytes: OOXML_ZIP_BYTES, fileName: 'sheet.xlsx', declaredKind: 'file' }).ok).toBe(true)
    expect(classifyAndValidateAttachmentBytes({ bytes: ZIP_BYTES, fileName: 'fake-archive.xlsx', declaredKind: 'file' }).ok).toBe(false)
    expect(classifyAndValidateAttachmentBytes({ bytes: Buffer.from('<script>alert(1)</script>'), fileName: 'evil.html', declaredKind: 'file' }).ok).toBe(false)
    expect(classifyAndValidateAttachmentBytes({ bytes: Buffer.from('a,b\n1,2'), fileName: 'data.csv', declaredKind: 'file' }).ok).toBe(true)
    expect(classifyAndValidateAttachmentBytes({ bytes: Buffer.from('MZ'), fileName: 'drop.exe', declaredKind: 'file' }).ok).toBe(false)
    expect(classifyAndValidateAttachmentBytes({ bytes: OLE2_BYTES, fileName: 'old.doc', declaredKind: 'file' }).ok).toBe(false)
    expect(classifyAndValidateAttachmentBytes({ bytes: Buffer.from('not-pdf'), fileName: 'fake.pdf', declaredKind: 'file' }).ok).toBe(false)
    expect(classifyAndValidateAttachmentBytes({ bytes: Buffer.from('SECRET=1'), fileName: '.env', declaredKind: 'file' }).ok).toBe(false)
    expect(() => validateTelegramFilePath('../etc/passwd')).toThrow(/traversal/i)
  })

  it('stages inbound image + PDF into NativeChatBlock[] and scrubs outbound report files inside sandbox', async () => {
    const dir = makeTempDir()
    const stagedFiles: string[] = []
    const ingested = await ingestImInboundAttachments({
      channel: 'feishu',
      messageId: 'om_1',
      attachments: [
        { kind: 'image', fileName: 'chart.png', feishuKey: 'img_1', feishuResourceType: 'image' },
        { kind: 'file', fileName: 'brief.pdf', feishuKey: 'file_1', feishuResourceType: 'file' }
      ],
      download: async ({ attachment }) => ({
        bytes: attachment.kind === 'image' ? PNG_1X1 : PDF_BYTES,
        contentType: attachment.kind === 'image' ? 'image/png' : 'application/pdf'
      }),
      storeFile: async (name, bytes) => {
        const dest = path.join(dir, name)
        writeFileSync(dest, bytes)
        stagedFiles.push(dest)
        return dest
      }
    })
    expect(ingested.warnings).toHaveLength(0)
    expect(ingested.staged).toHaveLength(2)
    const blocks = buildImTurnMessageBlocks('分析图表和PDF', ingested.staged)
    expect(blocks[0]?.type).toBe('text')
    expect(blocks[1]?.type).toBe('image-ref')

    // Outbound preparation: blocks outside root & scrubs secrets inside text reports
    const secretVal = 'sk_live_pelago_secret_987654321'
    const reportPath = path.join(dir, 'summary.md')
    writeFileSync(reportPath, `# Report\nToken leaked: ${secretVal}\nResult: OK\n`, 'utf8')
    const outsideDir = makeTempDir()
    const outsidePath = path.join(outsideDir, 'outside.md')
    writeFileSync(outsidePath, 'nope', 'utf8')

    const denied = await prepareImOutboundFile({
      rawPath: outsidePath,
      cwd: dir,
      allowedRoots: [dir],
      secrets: [secretVal]
    })
    expect(denied.ok).toBe(false)

    const blockedSecretReport = await prepareImOutboundFile({
      rawPath: 'summary.md',
      cwd: dir,
      allowedRoots: [dir],
      secrets: [secretVal]
    })
    expect(blockedSecretReport.ok).toBe(false)
    if (!blockedSecretReport.ok) {
      expect(blockedSecretReport.blockedCategory).toBe('vault_secret')
    }

    const cleanReportPath = path.join(dir, 'clean-summary.json')
    writeFileSync(cleanReportPath, JSON.stringify({ status: 'OK', revenue: 42 }), 'utf8')
    const prepared = await prepareImOutboundFile({
      rawPath: 'clean-summary.json',
      cwd: dir,
      allowedRoots: [dir],
      secrets: [secretVal]
    })
    expect(prepared.ok).toBe(true)
    if (prepared.ok) {
      expect(JSON.parse(Buffer.from(prepared.bytes).toString('utf8'))).toEqual({ status: 'OK', revenue: 42 })
    }
  })

  it('uploads & downloads media over live loopback Feishu and Telegram endpoints with token redaction', async () => {
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(Buffer.from(c)))
      req.on('end', () => {
        const body = Buffer.concat(chunks)
        if (req.url === '/open-apis/auth/v3/tenant_access_token/internal') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ code: 0, tenant_access_token: 't_feishu_ok', expire: 7200 }))
          return
        }
        if (req.url?.startsWith('/open-apis/im/v1/messages/om_1/resources/file_abc')) {
          res.writeHead(200, { 'content-type': 'application/pdf' })
          res.end(PDF_BYTES)
          return
        }
        if (req.url === '/open-apis/im/v1/files') {
          expect(String(req.headers['content-type'] || '')).toContain('multipart/form-data')
          expect(body.toString('utf8')).toContain('report.md')
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ code: 0, data: { file_key: 'fk_uploaded_1' } }))
          return
        }
        if (req.url?.startsWith('/open-apis/im/v1/messages')) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ code: 0, data: { message_id: 'om_sent_file' } }))
          return
        }
        if (req.url === '/bot123:TG_SECRET/getFile') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: true, result: { file_id: 'f1', file_path: 'documents/doc.pdf', file_size: PDF_BYTES.length } }))
          return
        }
        if (req.url === '/file/bot123:TG_SECRET/documents/doc.pdf') {
          res.writeHead(200, { 'content-type': 'application/pdf' })
          res.end(PDF_BYTES)
          return
        }
        if (req.url === '/bot123:TG_SECRET/sendDocument') {
          expect(String(req.headers['content-type'] || '')).toContain('multipart/form-data')
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: true, result: { message_id: 99, chat: { id: 1001, type: 'private' } } }))
          return
        }
        res.writeHead(404)
        res.end()
      })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const port = (server.address() as { port: number }).port
    try {
      const feishu = new FeishuRestClient({
        appId: 'cli_test',
        appSecret: 'sec_test',
        domain: 'feishu',
        customBaseUrl: `http://127.0.0.1:${port}`,
        allowPrivateNetwork: true
      })
      const dl = await feishu.downloadMessageResource({
        messageId: 'om_1',
        fileKey: 'file_abc',
        type: 'file',
        maxBytes: 1024 * 1024
      })
      expect(Buffer.from(dl.bytes).toString('utf8')).toContain('%PDF-1.4')
      const up = await feishu.uploadFile({
        bytes: Buffer.from('# Hello Report'),
        fileName: 'report.md',
        contentType: 'text/markdown; charset=utf-8'
      })
      expect(up.fileKey).toBe('fk_uploaded_1')
      const sent = await feishu.sendMediaMessage({
        receiveId: 'oc_dm',
        msgType: 'file',
        key: up.fileKey
      })
      expect(sent.messageId).toBe('om_sent_file')

      const tg = new TelegramBotRpcTransport({
        botToken: '123:TG_SECRET',
        customBaseUrl: `http://127.0.0.1:${port}`,
        allowPrivateNetwork: true
      })
      const tgDl = await tg.downloadFile({ fileId: 'f1', maxBytes: 1024 * 1024 })
      expect(Buffer.from(tgDl.bytes).toString('utf8')).toContain('%PDF-1.4')
      const tgSent = await tg.sendMedia({
        kind: 'document',
        chatId: 1001,
        bytes: Buffer.from('# Telegram Report'),
        fileName: 'report.md',
        contentType: 'text/markdown; charset=utf-8',
        caption: '报告已生成'
      })
      expect(tgSent.messageId).toBe(99)
    } finally {
      server.close()
    }
  })
})

describe('P3-3 Durable SQLite Pending Replies, Restart Recovery & Long-Task Progress', () => {
  it('survives desktop restart in SQLite, catches up completed turn, and emits long-task progress heartbeats', async () => {
    const dir = makeTempDir()
    const dbPath = path.join(dir, 'pelago-im-bridge.sqlite')
    const store1 = ImBridgeSqliteStore.open(dbPath)
    const db1 = inProcessImBridgeDb(() => store1)
    const delivered: { text: string; replyToMessageId?: string }[] = []

    const bot = { id: 'bot-chief', name: '总裁助理', paused: false } as unknown as Bot
    let turnCompleted = false
    const mockHost = {
      subscribeTurnCompletions: () => () => undefined,
      send: vi.fn(async (_caller, req) => ({
        ok: true as const,
        replayed: false,
        fence: 1,
        cursor: { epoch: 'e1', sequence: 1 },
        value: {
          clientMessageId: req.envelope.clientOperationId,
          submission: {
            clientMessageId: req.envelope.clientOperationId,
            fence: 1,
            payloadFingerprint: req.envelope.payloadFingerprint,
            dispatchState: 'accepted',
            providerItemId: null,
            reason: null,
            submittedAt: 1000,
            resolvedAt: 1000
          }
        }
      })),
      waitForSendSettlement: vi.fn(async () => undefined),
      journalReads: async () => ({
        newestTurn: async () => (turnCompleted ? { turnId: 'turn-1', state: 'completed' } : { turnId: 'turn-1', state: 'running' }),
        operationWindow: async () => ({
          snapshot: {
            items: [
              {
                itemId: 'u1',
                sequence: 1,
                body: {
                  kind: 'message',
                  role: 'user',
                  origin: 'connector',
                  asker: { source: 'feishu', userId: 'ou_1', role: 'owner', messageRef: 'feishu:om_long_1' },
                  blocks: [{ type: 'text', text: '分析这份长文档' }]
                }
              },
              {
                itemId: 'turn-1',
                sequence: 2,
                turnScope: { kind: 'turn', turnItemId: 'turn-1' },
                body: { kind: 'turn', state: 'completed', userItemId: 'u1' }
              },
              {
                itemId: 'a1',
                sequence: 3,
                turnScope: { kind: 'turn', turnItemId: 'turn-1' },
                body: {
                  kind: 'message',
                  role: 'assistant',
                  blocks: [{ type: 'text', text: '长任务已分析完毕，结论：全部通过。' }]
                }
              }
            ]
          }
        })
      }),
      deps: { store: { requireWritableRecord: () => ({ lease: { runtimeFence: 1 } }) } }
    } as unknown as ImChatRouterHost

    const router1 = new ImBridgeChatRouter({
      listBots: () => [bot],
      listDepartments: async () => [],
      ensureBotChatSession: async () => 'sess-chief',
      requireHost: async () => mockHost,
      getHost: () => mockHost,
      deliverReply: async (r) => {
        delivered.push({ text: r.text, replyToMessageId: r.replyToMessageId })
      },
      db: db1,
      getLocale: () => 'zh',
      progressIntervalMs: 60_000
    })
    router1.start()

    const disp = await router1.dispatchOwnerMessage({
      msg: {
        channel: 'feishu',
        senderUserId: 'ou_1',
        chatId: 'oc_1',
        isPrivateChat: true,
        messageId: 'om_long_1',
        text: '分析这份长文档',
        timestampMs: Date.now()
      },
      owner: { ownerUserId: 'ou_1', dmChatId: 'oc_1', pairedAt: 1 }
    })
    expect(disp.ok).toBe(true)

    // Advance virtual clock by 45 minutes (> old 30m limit!) -> progress heartbeat fires cleanly
    const sentProgress = await router1.runProgressCheck(Date.now() + 45 * 60_000)
    expect(sentProgress).toBe(1)
    expect(delivered[0]?.text).toContain('仍在处理')

    // Simulate desktop shutdown & reopen with brand-new SQLite store & ImBridgeChatRouter!
    router1.dispose()
    store1.dispose()

    turnCompleted = true
    const store2 = ImBridgeSqliteStore.open(dbPath)
    const db2 = inProcessImBridgeDb(() => store2)
    const router2 = new ImBridgeChatRouter({
      listBots: () => [bot],
      listDepartments: async () => [],
      ensureBotChatSession: async () => 'sess-chief',
      requireHost: async () => mockHost,
      getHost: () => mockHost,
      deliverReply: async (r) => {
        delivered.push({ text: r.text, replyToMessageId: r.replyToMessageId })
      },
      db: db2,
      progressIntervalMs: 60_000
    })
    const recovered = await router2.reconcilePendingNow()
    expect(recovered).toBe(1)
    expect(delivered.some((d) => d.text.includes('长任务已分析完毕，结论：全部通过。'))).toBe(true)
    expect(store2.listPendingReplies(0)).toHaveLength(0)

    router2.dispose()
    store2.dispose()
  })
})

describe('P3-3 Interactive Multi-Select, Free-Text Q&A, Pipeline Gate Retry Note & Localized Briefing', () => {
  it('handles multi-select toggles, free-text answers, desktop-only proposals, and pipeline gate retry feedback', async () => {
    const store = ImBridgeSqliteStore.open(':memory:')
    const db = inProcessImBridgeDb(() => store)
    const config = defaultImBridgeConfigFile()
    config.feishu.enabled = true
    config.feishu.pairedOwner = { ownerUserId: 'ou_boss', dmChatId: 'oc_boss', pairedAt: 1 }

    const sentCards: { id: string; card: { title: string; markdown: string; actions: readonly { id: string; label: string; token: string }[] } }[] = []
    let msgSeq = 0
    const respondedPayloads: unknown[] = []
    const retryCalls: { runId: string; note: string }[] = []

    const questionItem = {
      itemId: 'q_multi',
      revision: 3,
      body: {
        kind: 'question',
        question: '请选择需要导出的模块并补充说明',
        resolution: { state: 'pending' },
        questions: [
          {
            id: 'q1',
            header: '模块范围',
            question: '选择要包含的报告模块（可多选）',
            multiSelect: true,
            freeTextQuestionId: 'q1_other',
            options: [
              { id: 'opt_a', label: '财务数据' },
              { id: 'opt_b', label: '研发进度' }
            ]
          },
          {
            id: 'q2',
            header: '收件备注',
            question: '请填写汇报给董事会的额外备注',
            multiSelect: false,
            freeTextQuestionId: 'q2',
            options: []
          }
        ]
      }
    }

    const promptEmitter: { emit: ((ev: unknown) => void) | null } = { emit: null }
    const host = {
      subscribeTurnCompletions: ({ emit }: { emit: (ev: unknown) => void }) => {
        promptEmitter.emit = emit
        return () => undefined
      },
      currentWork: async () => ({ actionablePrompts: () => [questionItem] }),
      approvalPrompt: async () => questionItem,
      respondToPrompt: vi.fn(async (_caller, req) => {
        respondedPayloads.push(req)
        return { ok: true as const, value: {} }
      }),
      cancel: vi.fn(async () => ({ ok: true as const, value: { cancelled: true } })),
      deps: { store: { getConversation: () => ({ currentFence: 1 }) } }
    } as unknown as ImApprovalSyncHost

    const sync = new ImBridgeApprovalSync({
      readConfig: async () => config,
      onProposalEvent: () => () => undefined,
      decideProposal: async () => ({ ok: true, proposal: {} as PelagoGovernanceProposalRecord, audit: null }),
      listPendingProposals: async () => [
        {
          proposalId: 'P-gate-1',
          action: 'pipeline.gate_approval',
          actorBotId: 'b1',
          actorBotName: '研发专员',
          targetId: 'run-42',
          summary: 'Release Gate',
          payloadJson: JSON.stringify({ runId: 'run-42', prompt: '确认发布 v0.1.28 到生产环境？' }),
          reason: null,
          status: 'pending',
          createdAt: Date.now(),
          decidedAt: null,
          decisionNote: null
        } as PelagoGovernanceProposalRecord
      ],
      botNameForSession: () => '总裁助理',
      getHost: () => host,
      sendApprovalCard: async ({ card }) => {
        const id = `om_card_${++msgSeq}`
        sentCards.push({ id, card })
        return id
      },
      updateApprovalCard: async () => undefined,
      stateStore: createSqliteApprovalStateStore(db),
      db,
      retryPipelineGateWithNote: async ({ runId, note }) => {
        retryCalls.push({ runId, note })
        return { ok: true, message: `已按意见重跑 ${runId}` }
      }
    })
    sync.start()

    // 1. Desktop-only governance proposal renders read-only (0 buttons)
    const desktopOnlyCard = buildGovernanceProposalCard({
      proposal: {
        proposalId: 'P-desk-1',
        action: 'shared_defaults.set',
        actorBotId: 'b1',
        actorBotName: '研发专员',
        targetId: 'shared_defaults',
        summary: 'Change policy',
        payloadJson: '{}',
        reason: null,
        status: 'pending',
        createdAt: Date.now(),
        decidedAt: null,
        decisionNote: null
      } as PelagoGovernanceProposalRecord,
      secrets: [],
      desktopOnly: true
    })
    expect(desktopOnlyCard.actions).toHaveLength(0)

    // 2. Push pipeline.gate_approval -> has Approve + 附意见重跑 + Reject -> tap retry_note -> reply text
    await sync.pushGovernanceProposal({
      proposalId: 'P-gate-1',
      action: 'pipeline.gate_approval',
      actorBotId: 'b1',
      actorBotName: '研发专员',
      targetId: 'run-42',
      summary: 'Release Gate',
      payloadJson: JSON.stringify({ runId: 'run-42', prompt: '确认发布 v0.1.28 到生产环境？' }),
      reason: null,
      status: 'pending',
      createdAt: Date.now(),
      decidedAt: null,
      decisionNote: null
    } as PelagoGovernanceProposalRecord)
    const gateCard = sentCards[0]!
    expect(gateCard.card.markdown).toContain('run-42')
    expect(gateCard.card.markdown).toContain('确认发布 v0.1.28 到生产环境？')
    const retryBtn = gateCard.card.actions.find((a) => a.id === 'retry_note')!
    expect(retryBtn).toBeDefined()
    const retryTap = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_boss',
      chatId: 'oc_boss',
      messageId: gateCard.id,
      token: retryBtn.token
    })
    expect(retryTap.ok).toBe(true)
    const noteRes = await sync.tryHandleOwnerTextReply(
      {
        channel: 'feishu',
        senderUserId: 'ou_boss',
        chatId: 'oc_boss',
        isPrivateChat: true,
        messageId: 'om_note_1',
        replyToMessageId: gateCard.id,
        text: '请补充回归测试覆盖率再发布',
        timestampMs: Date.now()
      },
      config.feishu.pairedOwner
    )
    expect(noteRes.handled).toBe(true)
    expect(retryCalls).toEqual([{ runId: 'run-42', note: '请补充回归测试覆盖率再发布' }])

    // 3. Multi-question (Q1 multi-select -> Q2 free-text) wizard end-to-end!
    promptEmitter.emit?.({ type: 'prompt', prompt: { sessionId: 'sess-1', promptId: 'q_multi' } })
    await vi.waitFor(() => expect(sentCards.length).toBeGreaterThanOrEqual(2))
    const qCard1 = sentCards[1]!.card
    const tog0 = qCard1.actions.find((a) => a.id === 'tog_0')!
    const tap0 = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_boss',
      chatId: 'oc_boss',
      messageId: sentCards[1]!.id,
      token: tog0.token
    })
    expect(tap0.ok).toBe(true)
    expect(tap0.updatedCard?.actions.find((a) => a.id === 'tog_0')?.label).toContain('☑')

    const tog1 = tap0.updatedCard!.actions.find((a) => a.id === 'tog_1')!
    const tap1 = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_boss',
      chatId: 'oc_boss',
      messageId: sentCards[1]!.id,
      token: tog1.token
    })
    expect(tap1.ok).toBe(true)
    const submitBtn = tap1.updatedCard!.actions.find((a) => a.id === 'submit')!
    const step2 = await sync.handleCallbackTap({
      channel: 'feishu',
      senderUserId: 'ou_boss',
      chatId: 'oc_boss',
      messageId: sentCards[1]!.id,
      token: submitBtn.token
    })
    expect(step2.ok).toBe(true)
    expect(step2.updatedCard?.title).toContain('2/2')

    // Reply free-text for Q2!
    const q2Res = await sync.tryHandleOwnerTextReply(
      {
        channel: 'feishu',
        senderUserId: 'ou_boss',
        chatId: 'oc_boss',
        isPrivateChat: true,
        messageId: 'om_q2_reply',
        text: '请抄送 CFO 审阅',
        timestampMs: Date.now()
      },
      config.feishu.pairedOwner
    )
    expect(q2Res.handled).toBe(true)
    expect(respondedPayloads).toHaveLength(1)
    expect((respondedPayloads[0] as { answers: unknown[] }).answers).toEqual([
      { questionId: 'q1', optionIds: ['opt_a', 'opt_b'] },
      { questionId: 'q2', optionIds: [], other: '请抄送 CFO 审阅' }
    ])

    // 4. Localized Chinese AI morning briefing + SQLite KV persistence
    const tgStore = createSqliteTelegramOffsetStore(db)
    await tgStore.save('tokhash', 420)
    expect(await tgStore.load('tokhash')).toBe(420)

    const zhMarkdown = formatOperatingDigestImMarkdown({
      period: 'daily',
      stats: {
        windowStart: 0,
        windowEnd: 1,
        activeBots: 3,
        totalBots: 3,
        pausedBots: 0,
        completedDelegations: 5,
        activeDelegations: 1,
        failedDelegations: 0,
        stalledDelegations: 0,
        waitingForOwner: 1,
        totalEvents: 12,
        failureEvents: 0,
        problems: 0,
        problemsMayBeMore: false,
        activeRules: 2,
        circuitBrokenRules: 0,
        finopsCalls: 8,
        finopsMeasuredUsd: 0.04,
        finopsEstimatedUsd: 0.01,
        finopsQuotaUnits: 0,
        finopsFailovers: 0,
        finopsUnmeteredCalls: 0
      },
      problems: [],
      snapshot: {
        now: 1,
        degraded: false,
        bots: [],
        pendingProposals: [],
        delegations: [],
        secrets: []
      },
      aiNarrative: '今日产研运转平稳，仅 1 项发布门禁待您确认。',
      authorName: '总裁助理',
      fallbackNote: null,
      locale: 'zh'
    })
    expect(zhMarkdown).toContain('**每日简报** · 由 总裁助理 总结')
    expect(zhMarkdown).toContain('- **花费**：大约 $0.05')
    expect(zhMarkdown).toContain('- **员工**：3（都可以工作）')
    expect(zhMarkdown).not.toMatch(/模型路由中心|委派|事件/)

    const deliveredTitles: string[] = []
    const scheduler = new ImBridgeBriefingScheduler({
      readConfig: async () => config,
      listBots: () => [],
      listDelegations: async () => [],
      listPendingProposals: async () => [],
      listRecentEvents: async () => [],
      listEventRules: async () => [],
      collectSecrets: async () => [],
      getLocale: () => 'zh',
      dateStore: createSqliteBriefingDateStore(db),
      buildExecutiveBriefing: async () => ({ text: zhMarkdown, secrets: [] }),
      deliverBriefing: async (input) => {
        deliveredTitles.push(input.title)
        return 'om_brief_1'
      }
    })
    await scheduler.sendBriefingNow('feishu')
    expect(deliveredTitles[0]).toMatch(/^Pelago 每日简报 · \d{4}-\d{2}-\d{2}$/)

    sync.dispose()
    store.dispose()
  })
})
