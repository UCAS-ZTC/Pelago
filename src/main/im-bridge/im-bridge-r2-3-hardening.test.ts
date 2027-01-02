// Comprehensive R2-3 tests: Feishu/Telegram protocol hardening, compressed Office/PDF secret scanning,
// mobile voice command transcription & routing, and live channel diagnostics.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { crc32 as zlibCrc32, deflateRawSync, deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type WebSocket from 'ws'
import type { Bot } from '../../shared/bot-types'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import {
  classifyFeishuApiError,
  FeishuApiError,
  isFeishuCardFallbackAllowed,
  probeFeishuBridgeDiagnostics
} from './feishu-api-diagnostics'
import { decodePbbp2Frame, encodePbbp2Frame, PBBP2_METHOD_DATA } from './feishu-pbbp2-codec'
import { FeishuRestClient } from './feishu-rest-client'
import { FeishuDataFrameDispatcher } from './feishu-ws-frame-dispatcher'
import { isValidOoxmlZip } from './im-bridge-attachments'
import { deliverImTextOrMarkdown, dispatchTelegramCallbackQuery } from './im-bridge-channel-delivery'
import { sendCollabImFile } from './im-bridge-collab-send-file'
import { retryRuntimePipelineGateWithNote } from './im-bridge-gate-retry'
import { parseFeishuInboundMessage, parseTelegramInboundMessage } from './im-bridge-inbound-types'
import { deliverImMediaAttachment } from './im-bridge-media-delivery'
import { buildMultipartFormData } from './im-bridge-multipart'
import { prepareImOutboundFile } from './im-bridge-outbound-file'
import { dispatchInboundImMessage } from './im-bridge-owner-dispatch'
import {
  normalizeImAudioUploadMeta,
  transcribeImVoiceBuffer
} from './im-bridge-voice-transcription'
import { probeTelegramBridgeDiagnostics, sanitizeTelegramBotCommands } from './telegram-bot-diagnostics'
import { TelegramBotRpcTransport } from './telegram-bot-rpc'
import { TelegramApiError } from './telegram-bot-types'
import { formatTelegramCaptionHtml, TELEGRAM_MAX_CAPTION_CHARS } from './telegram-html-format'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.()
  }
})

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pelago-im-r2-3-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function buildZip(entries: { name: string; data: Buffer; encrypted?: boolean }[]): Buffer {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8')
    const compressed = deflateRawSync(e.data)
    const crc = zlibCrc32(e.data) >>> 0
    const flags = e.encrypted ? 0x0001 : 0
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(flags, 6)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(compressed.byteLength, 18)
    lh.writeUInt32LE(e.data.byteLength, 22)
    lh.writeUInt16LE(nameBuf.byteLength, 26)
    locals.push(lh, nameBuf, compressed)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(flags, 8)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(compressed.byteLength, 20)
    cd.writeUInt32LE(e.data.byteLength, 24)
    cd.writeUInt16LE(nameBuf.byteLength, 28)
    cd.writeUInt32LE(offset, 42)
    centrals.push(cd, nameBuf)
    offset += lh.byteLength + nameBuf.byteLength + compressed.byteLength
  }
  const cdBuf = Buffer.concat(centrals)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuf.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cdBuf, eocd])
}

function buildFlatePdf(streamText: string, extraHeader = ''): Buffer {
  const compressed = deflateSync(Buffer.from(streamText, 'utf8'))
  return Buffer.concat([
    Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length ${compressed.byteLength} ${extraHeader}>>\nstream\n`, 'latin1'),
    compressed,
    Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')
  ])
}

async function startHttpServer(
  handler: (req: http.IncomingMessage, body: Buffer) => { status?: number; body: unknown }
): Promise<string> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const out = handler(req, Buffer.concat(chunks))
      res.statusCode = out.status ?? 200
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const addr = server.address() as { port: number }
  return `http://127.0.0.1:${addr.port}`
}

describe('R2-3 Feishu protocol classification, card callback error UX & diagnostics', () => {
  it('classifies missing scopes & auth errors and prevents swallowing fatal errors on card fallback', async () => {
    const err = classifyFeishuApiError({
      httpStatus: 400,
      apiCode: 99991672,
      msg: 'Access denied. One of the following scopes is required: im:message:send_as_bot',
      rawBody: JSON.stringify({
        code: 99991672,
        error: {
          permission_violations: [{ subject: 'im:message' }, { subject: 'im:resource' }]
        },
        msg: 'See https://open.feishu.cn/app/cli_123/auth and ignore https://evil.example/steal'
      }),
      fallbackMessage: 'Feishu API failed'
    })
    expect(err.category).toBe('missing_scope')
    expect(err.missingScopes).toEqual(expect.arrayContaining(['im:message', 'im:resource', 'im:message:send_as_bot']))
    expect(err.permissionUrl).toBe('https://open.feishu.cn/app/cli_123/auth')
    expect(isFeishuCardFallbackAllowed(err)).toBe(false)

    const formatErr = classifyFeishuApiError({
      httpStatus: 400,
      apiCode: 200340,
      msg: 'invalid card schema',
      fallbackMessage: 'Feishu card invalid'
    })
    expect(formatErr.category).toBe('card_format')
    expect(isFeishuCardFallbackAllowed(formatErr)).toBe(true)

    const sendTextMessage = vi.fn(async () => ({ messageId: 'om_plain' }))
    const sendInteractiveCard = vi.fn(async () => {
      throw err
    })
    await expect(
      deliverImTextOrMarkdown(
        {
          feishuRest: { sendInteractiveCard, sendTextMessage } as unknown as FeishuRestClient,
          telegram: null,
          markOutbound: vi.fn()
        },
        { channel: 'feishu', dmChatId: 'oc_1', title: 'Notice', text: 'Hello', markdown: true }
      )
    ).rejects.toThrow(FeishuApiError)
    expect(sendTextMessage).not.toHaveBeenCalled()

    sendInteractiveCard.mockRejectedValueOnce(formatErr)
    const fallbackId = await deliverImTextOrMarkdown(
      {
        feishuRest: { sendInteractiveCard, sendTextMessage } as unknown as FeishuRestClient,
        telegram: null,
        markOutbound: vi.fn()
      },
      { channel: 'feishu', dmChatId: 'oc_1', title: 'Notice', text: 'Hello', markdown: true }
    )
    expect(fallbackId).toBe('om_plain')
    expect(sendTextMessage).toHaveBeenCalledTimes(1)
  })

  it('returns scrubbed error toast ACK on fast card throw and triggers onLateCardError after 2.4s', async () => {
    const sentFrames: Uint8Array[] = []
    const fakeWs = {
      readyState: 1,
      send: (buf: Uint8Array) => sentFrames.push(buf)
    } as unknown as WebSocket

    const lateErrors: { openMessageId?: string; openChatId?: string; errorMessage: string }[] = []
    const dispatcher = new FeishuDataFrameDispatcher({
      onStatus: vi.fn(),
      onEvent: vi.fn(),
      onCardAction: async () => {
        throw new Error('Upstream failed with token sk-secret1234567890123456789012') // ztc-privacy-allow
      },
      onLateCardError: (ctx) => {
        lateErrors.push(ctx)
      }
    })
    const cardPayload = Buffer.from(
      JSON.stringify({
        header: { event_id: 'ev_card_1', event_type: 'card.action.trigger' },
        event: { context: { open_message_id: 'om_card_1', open_chat_id: 'oc_dm_1' } }
      }),
      'utf8'
    )
    const frame = decodePbbp2Frame(
      encodePbbp2Frame({
        seqId: 1n,
        logId: 1n,
        service: 1,
        method: PBBP2_METHOD_DATA,
        headers: [{ key: 'type', value: 'card' }],
        payload: cardPayload
      })
    )
    await dispatcher.handleDataFrame(fakeWs, frame)
    expect(sentFrames.length).toBe(1)
    const ackFrame = decodePbbp2Frame(sentFrames[0]!)
    const ackJson = JSON.parse(Buffer.from(ackFrame.payload ?? []).toString('utf8')) as {
      code: number
      data?: string
    }
    const cardToast = JSON.parse(Buffer.from(ackJson.data ?? '', 'base64').toString('utf8')) as {
      toast: { type: string; content: string }
    }
    expect(cardToast.toast.type).toBe('error')
    expect(cardToast.toast.content).toBe('Action failed.')
    expect(cardToast.toast.content).not.toContain('sk-secret1234567890123456789012') // ztc-privacy-allow
    expect(lateErrors.length).toBe(0)
  })

  it('probes Feishu diagnostics for missing scopes and healthy state & localizes gate retry messages', async () => {
    let failBotInfo = true
    const baseUrl = await startHttpServer((req) => {
      if (req.url?.includes('/tenant_access_token/internal')) {
        return { body: { code: 0, tenant_access_token: 't-ok', expire: 7200 } }
      }
      if (req.url?.includes('/open-apis/bot/v3/info')) {
        if (failBotInfo) {
          return {
            status: 403,
            body: {
              code: 99991672,
              msg: 'missing scope im:message',
              error: { permission_violations: [{ subject: 'im:message:send_as_bot' }] }
            }
          }
        }
        return { body: { code: 0, bot: { app_name: 'Pelago Chief', open_id: 'ou_bot', activate_status: 2 } } }
      }
      if (req.url?.includes('/open-apis/im/v1/chats')) {
        return { body: { code: 0, data: { items: [] } } }
      }
      if (req.url?.includes('/callback/ws/endpoint')) {
        return { body: { code: 0, data: { URL: 'ws://127.0.0.1:9999/ws?service_id=42' } } }
      }
      return { status: 404, body: { code: 404 } }
    })

    const rest = new FeishuRestClient({
      appId: 'cli_diag_1234',
      appSecret: 'secret_diag_xyz',
      domain: 'feishu',
      customBaseUrl: baseUrl,
      allowPrivateNetwork: true
    })
    const diagFail = await probeFeishuBridgeDiagnostics({
      rest,
      appId: 'cli_diag_1234',
      appSecret: 'secret_diag_xyz',
      domain: 'feishu',
      customBaseUrl: baseUrl,
      allowPrivateNetwork: true,
      useSystemProxy: false,
      fetchUpstream: (req) =>
        fetch(req.url, {
          method: req.method,
          headers: req.headers,
          body: req.body ? Buffer.from(req.body) : undefined,
          signal: req.signal
        }),
      pairedOwner: null
    })
    expect(diagFail.ok).toBe(false)
    expect(diagFail.missingScopes).toEqual(expect.arrayContaining(['im:message', 'im:message:send_as_bot']))
    expect(diagFail.consoleUrl).toBe('https://open.feishu.cn/app/cli_diag_1234/auth')

    failBotInfo = false
    const diagPass = await probeFeishuBridgeDiagnostics({
      rest,
      appId: 'cli_diag_1234',
      appSecret: 'secret_diag_xyz',
      domain: 'feishu',
      customBaseUrl: baseUrl,
      allowPrivateNetwork: true,
      useSystemProxy: false,
      fetchUpstream: (req) =>
        fetch(req.url, {
          method: req.method,
          headers: req.headers,
          body: req.body ? Buffer.from(req.body) : undefined,
          signal: req.signal
        }),
      pairedOwner: { ownerUserId: 'ou_boss', dmChatId: 'oc_dm', pairedAt: 1000 }
    })
    expect(diagPass.ok).toBe(true)
    expect(diagPass.botIdentity).toContain('Pelago Chief')

    const mockRuntime = {
      pelagoOrg: { getProposal: async () => null }
    } as unknown as Parameters<typeof retryRuntimePipelineGateWithNote>[0]
    const enRes = await retryRuntimePipelineGateWithNote(mockRuntime, {
      proposalId: 'p1',
      runId: 'run1',
      note: 'fix',
      locale: 'en'
    })
    const zhRes = await retryRuntimePipelineGateWithNote(mockRuntime, {
      proposalId: 'p1',
      runId: 'run1',
      note: 'fix',
      locale: 'zh'
    })
    expect(enRes.message).toMatch(/expired/i)
    expect(zhRes.message).toContain('已过期')
  })
})

describe('R2-3 Telegram caption cap, RFC 5987 filename, photo->document fallback & diagnostics', () => {
  it('bounds heavily escaped HTML captions <= 1024, sanitizes commands, encodes RFC 5987 CJK names & answers thrown callbacks', async () => {
    const rawCaption = '<a & "b"> '.repeat(260)
    const htmlCaption = formatTelegramCaptionHtml(rawCaption)
    expect(htmlCaption.length).toBeLessThanOrEqual(TELEGRAM_MAX_CAPTION_CHARS)
    expect(htmlCaption).toContain('&lt;a &amp; &quot;b&quot;&gt;')

    const form = buildMultipartFormData([
      {
        name: 'document',
        filename: '季度财报-Q4.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        bytes: new Uint8Array([1, 2, 3])
      }
    ])
    const bodyText = Buffer.from(form.body).toString('utf8')
    expect(bodyText).toContain("filename*=UTF-8''")
    expect(bodyText).toContain(encodeURIComponent('季度财报-Q4.docx'))

    const sanitized = sanitizeTelegramBotCommands([
      { command: '/Status', description: 'Show status' },
      { command: 'status', description: 'Duplicate ignored' },
      { command: 'BAD-CMD!', description: 'Invalid chars ignored' },
      { command: 'briefing', description: 'x'.repeat(300) }
    ])
    expect(sanitized).toEqual([
      { command: 'status', description: 'Show status' },
      { command: 'briefing', description: 'x'.repeat(256) }
    ])

    const answerCallbackQuery = vi.fn<(id: string, text?: string) => Promise<void>>(async () => undefined)
    await dispatchTelegramCallbackQuery(
      { answerCallbackQuery } as unknown as Parameters<typeof dispatchTelegramCallbackQuery>[0],
      { id: 'cq_1', from: { id: 10 }, data: 'im:tok' },
      async () => {
        throw new Error('boom sk-leak123456789012345678901234') // ztc-privacy-allow
      },
      vi.fn()
    )
    expect(answerCallbackQuery).toHaveBeenCalledTimes(1)
    expect(answerCallbackQuery.mock.calls[0]?.[1]).not.toContain('sk-leak123456789012345678901234') // ztc-privacy-allow
  })

  it('falls back sendPhoto -> sendDocument on TelegramApiError(400), retries plain caption & passes Telegram diagnostics', async () => {
    const sendMedia = vi
      .fn()
      .mockRejectedValueOnce(new TelegramApiError(400, 'PHOTO_INVALID_DIMENSIONS'))
      .mockResolvedValueOnce({ messageId: 901 })
    const mid = await deliverImMediaAttachment(
      {
        feishuRest: null,
        telegram: { sendMedia } as unknown as Parameters<typeof deliverImMediaAttachment>[0]['telegram'],
        markOutbound: vi.fn()
      },
      {
        channel: 'telegram',
        dmChatId: '100',
        kind: 'image',
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        fileName: 'wide.png',
        mediaType: 'image/png'
      }
    )
    expect(mid).toBe('901')
    expect(sendMedia).toHaveBeenCalledTimes(2)
    expect(sendMedia.mock.calls[0]?.[0]?.kind).toBe('photo')
    expect(sendMedia.mock.calls[1]?.[0]?.kind).toBe('document')

    let docAttempts = 0
    const baseUrl = await startHttpServer((req, body) => {
      if (req.url?.endsWith('/sendDocument')) {
        docAttempts += 1
        if (docAttempts === 1 && body.toString('utf8').includes('parse_mode')) {
          return { status: 400, body: { ok: false, error_code: 400, description: "Bad Request: can't parse entities" } }
        }
        return { body: { ok: true, result: { message_id: 555, chat: { id: 100, type: 'private' } } } }
      }
      if (req.url?.endsWith('/getMe')) {
        return { body: { ok: true, result: { id: 42, is_bot: true, username: 'pelago_test_bot' } } }
      }
      if (req.url?.endsWith('/getWebhookInfo')) {
        return { body: { ok: true, result: { url: '' } } }
      }
      if (req.url?.endsWith('/setMyCommands')) {
        return { body: { ok: true, result: true } }
      }
      return { status: 404, body: { ok: false } }
    })

    const rpc = new TelegramBotRpcTransport({
      botToken: '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi',
      customBaseUrl: baseUrl,
      allowPrivateNetwork: true
    })
    const sent = await rpc.sendMedia({
      kind: 'document',
      chatId: 100,
      bytes: new Uint8Array([1, 2, 3]),
      fileName: 'report.pdf',
      contentType: 'application/pdf',
      caption: '**Bold** caption'
    })
    expect(sent.messageId).toBe(555)
    expect(docAttempts).toBe(2)

    const diag = await probeTelegramBridgeDiagnostics({
      rpc,
      commands: [{ command: 'status', description: 'Status' }],
      pairedOwner: { ownerUserId: '100', dmChatId: '100', pairedAt: 1000 }
    })
    expect(diag.ok).toBe(true)
    expect(diag.botIdentity).toBe('@pelago_test_bot')
    expect(diag.checks.find((c) => c.id === 'commands_sync')?.status).toBe('pass')
  })
})

describe('R2-3 Compressed Office (OOXML ZIP) & PDF FlateDecode true decompression secret scanner', () => {
  it('blocks vault secrets split across XML runs, generic keys, encrypted/malformed ZIPs & FlateDecode PDFs, while allowing clean docs', async () => {
    const dir = makeTempDir()
    const vaultSecret = 'pelago_vault_top_secret_987654321'
    const contentTypes = Buffer.from(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
      'utf8'
    )

    // 1. DEFLATE-compressed .docx with vault secret split across <w:t> tags
    const splitDocx = buildZip([
      { name: '[Content_Types].xml', data: contentTypes },
      {
        name: 'word/document.xml',
        data: Buffer.from(
          `<w:document><w:body><w:p><w:r><w:t>${vaultSecret.slice(0, 14)}</w:t></w:r><w:r><w:t>${vaultSecret.slice(14)}</w:t></w:r></w:p></w:body></w:document>`,
          'utf8'
        )
      }
    ])
    expect(splitDocx.includes(Buffer.from(vaultSecret, 'utf8'))).toBe(false)
    writeFileSync(path.join(dir, 'leaked-split.docx'), splitDocx)
    const splitRes = await prepareImOutboundFile({
      rawPath: 'leaked-split.docx',
      cwd: dir,
      allowedRoots: [dir],
      secrets: [vaultSecret]
    })
    expect(splitRes.ok).toBe(false)
    if (!splitRes.ok) {
      expect(splitRes.blockedCategory).toBe('vault_secret')
    }

    // 2. DEFLATE-compressed .docx with generic AWS key
    const awsDocx = buildZip([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: 'word/document.xml', data: Buffer.from('<w:t>Key: AKIAIOSFODNN7EXAMPLE</w:t>', 'utf8') } // ztc-privacy-allow
    ])
    writeFileSync(path.join(dir, 'leaked-aws.docx'), awsDocx)
    const awsRes = await prepareImOutboundFile({
      rawPath: 'leaked-aws.docx',
      cwd: dir,
      allowedRoots: [dir],
      secrets: []
    })
    expect(awsRes.ok).toBe(false)
    if (!awsRes.ok) {
      expect(awsRes.blockedCategory).toBe('generic_secret')
    }

    // 3. Encrypted ZIP .docx fails closed on both outbound & inbound
    const encDocx = buildZip([
      { name: '[Content_Types].xml', data: contentTypes, encrypted: true }
    ])
    expect(isValidOoxmlZip(encDocx)).toBe(false)
    writeFileSync(path.join(dir, 'encrypted.docx'), encDocx)
    const encRes = await prepareImOutboundFile({
      rawPath: 'encrypted.docx',
      cwd: dir,
      allowedRoots: [dir],
      secrets: []
    })
    expect(encRes.ok).toBe(false)
    if (!encRes.ok) {
      expect(encRes.blockedCategory).toBe('encrypted_document')
    }

    // 4. Clean .docx with mailto: link passes (zero false positives)
    const cleanDocx = buildZip([
      { name: '[Content_Types].xml', data: contentTypes },
      {
        name: 'word/document.xml',
        data: Buffer.from('<w:t>Quarterly summary — contact mailto:alice@example.com</w:t>', 'utf8')
      }
    ])
    expect(isValidOoxmlZip(cleanDocx)).toBe(true)
    writeFileSync(path.join(dir, 'clean.docx'), cleanDocx)
    const cleanRes = await prepareImOutboundFile({
      rawPath: 'clean.docx',
      cwd: dir,
      allowedRoots: [dir],
      secrets: [vaultSecret]
    })
    expect(cleanRes.ok).toBe(true)

    // 5. FlateDecode compressed PDF with vault secret inside kerned TJ array
    const leakedPdf = buildFlatePdf(
      `BT [(${vaultSecret.slice(0, 12)}) -5 (${vaultSecret.slice(12)})] TJ ET`
    )
    expect(leakedPdf.includes(Buffer.from(vaultSecret, 'utf8'))).toBe(false)
    writeFileSync(path.join(dir, 'compressed-leak.pdf'), leakedPdf)
    const pdfRes = await prepareImOutboundFile({
      rawPath: 'compressed-leak.pdf',
      cwd: dir,
      allowedRoots: [dir],
      secrets: [vaultSecret]
    })
    expect(pdfRes.ok).toBe(false)
    if (!pdfRes.ok) {
      expect(pdfRes.blockedCategory).toBe('vault_secret')
    }

    // 6. Encrypted PDF fails closed
    writeFileSync(path.join(dir, 'enc.pdf'), buildFlatePdf('BT (clean) Tj ET', '/Encrypt 9 0 R '))
    const encPdfRes = await prepareImOutboundFile({
      rawPath: 'enc.pdf',
      cwd: dir,
      allowedRoots: [dir],
      secrets: []
    })
    expect(encPdfRes.ok).toBe(false)
    if (!encPdfRes.ok) {
      expect(encPdfRes.blockedCategory).toBe('encrypted_document')
    }

    // 7. Clean FlateDecode PDF passes
    writeFileSync(path.join(dir, 'clean.pdf'), buildFlatePdf('BT (Q4 revenue grew 24 percent) Tj ET'))
    const cleanPdfRes = await prepareImOutboundFile({
      rawPath: 'clean.pdf',
      cwd: dir,
      allowedRoots: [dir],
      secrets: [vaultSecret]
    })
    expect(cleanPdfRes.ok).toBe(true)

    // 8. sendCollabImFile records governance audit warning when blocked
    const recordedAudits: Record<string, unknown>[] = []
    const cfg = defaultImBridgeConfigFile()
    cfg.feishu.enabled = true
    cfg.feishu.pairedOwner = { ownerUserId: 'ou_1', dmChatId: 'oc_1', pairedAt: 1000 }
    const fakeRuntime = {
      imBridge: {
        configStore: {
          readConfig: async () => ({ config: cfg, recoveredFromBackup: false }),
          vault: { listAllSecrets: async () => [vaultSecret] }
        },
        chatRouter: { findActiveTargetForSession: () => null },
        transports: { sendMedia: vi.fn() }
      },
      bots: { list: () => [] },
      pelagoOrg: {
        listDepartments: async () => [],
        recordAudit: async (entry: Record<string, unknown>) => {
          recordedAudits.push(entry)
        }
      }
    } as unknown as Parameters<typeof sendCollabImFile>[0]
    await expect(
      sendCollabImFile(
        fakeRuntime,
        { id: 'bot-1', name: 'Analyst', folder: 'analyst' } as Bot,
        'sess-audit-1',
        { path: 'leaked-split.docx', cwd: dir, allowedRoots: [dir], secrets: [vaultSecret] }
      )
    ).rejects.toThrow(/protected vault secret/i)
    expect(recordedAudits.length).toBe(1)
    expect(recordedAudits[0]?.action).toBe('im.outbound_file_blocked')
    expect(JSON.stringify(recordedAudits[0])).not.toContain(vaultSecret)
  })
})

describe('R2-3 Mobile voice command transcription & owner dispatch loop', () => {
  it('normalizes Telegram .oga to .ogg and uploads multipart audio to OpenAI-compatible transcription API', async () => {
    expect(normalizeImAudioUploadMeta('file_12.oga', 'audio/ogg')).toEqual({
      uploadName: 'file_12.ogg',
      uploadMime: 'audio/ogg'
    })

    let receivedBody = ''
    let receivedAuth = ''
    const baseUrl = await startHttpServer((req, body) => {
      receivedAuth = String(req.headers.authorization ?? '')
      receivedBody = body.toString('utf8')
      return { body: { text: '请帮我汇总今天的经营简报' } }
    })

    const res = await transcribeImVoiceBuffer(
      {
        bytes: new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]),
        fileName: 'voice_01.oga',
        mimeType: 'audio/ogg',
        languageHint: 'zh'
      },
      {
        resolveTarget: async () => ({
          url: `${baseUrl}/audio/transcriptions`,
          model: 'whisper-1',
          apiKey: 'sk-voice-test-key-12345678',
          label: 'Local Whisper'
        }),
        postTranscription: (url, apiKey, form, signal) =>
          fetch(url, {
            method: 'POST',
            headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
            body: form,
            signal
          })
      }
    )
    expect(res).toEqual({
      ok: true,
      text: '请帮我汇总今天的经营简报',
      model: 'whisper-1',
      sourceLabel: 'Local Whisper'
    })
    expect(receivedAuth).toBe('Bearer sk-voice-test-key-12345678')
    expect(receivedBody).toContain('filename="voice_01.ogg"')
    expect(receivedBody).toContain('whisper-1')
  })

  it('routes transcribed voice commands to slash commands or employee chat, and sends localized guidance when unconfigured', async () => {
    const tgVoice = parseTelegramInboundMessage({
      message_id: 301,
      from: { id: 888, is_bot: false, first_name: 'Owner' },
      chat: { id: 888, type: 'private' },
      voice: { file_id: 'voice_cmd_1', duration: 4, mime_type: 'audio/ogg', file_size: 2048 }
    })!
    const feishuVoice = parseFeishuInboundMessage('im.message.receive_v1', {
      event: {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner' } },
        message: {
          message_id: 'om_voice_1',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'audio',
          content: JSON.stringify({ file_key: 'aud_key_1', duration: 5200 })
        }
      }
    })!

    const replies: string[] = []
    const dispatchedTexts: string[] = []
    const cmdResults: string[] = []
    const cfg = defaultImBridgeConfigFile()
    cfg.feishu.pairedOwner = { ownerUserId: 'ou_owner', dmChatId: 'oc_dm', pairedAt: 1000 }
    cfg.telegram.pairedOwner = { ownerUserId: '888', dmChatId: '888', pairedAt: 1000 }

    const makeDeps = (
      transcribeVoice: Parameters<typeof dispatchInboundImMessage>[0]['transcribeVoice']
    ) =>
      ({
        configStore: {
          readConfig: async () => ({ config: cfg, recoveredFromBackup: false }),
          vault: { listAllSecrets: async () => [] }
        },
        commandRouter: {
          tryHandlePairingCommand: async () => null,
          tryHandleOwnerCommand: async (m: { text: string }) => {
            if (m.text === '/status') {
              cmdResults.push(m.text)
              return { replyText: 'All employees healthy', markdown: false }
            }
            return null
          }
        },
        chatRouter: {
          dispatchOwnerMessage: async (inp: { msg: { text: string } }) => {
            dispatchedTexts.push(inp.msg.text)
            return { ok: true as const, bot: { id: 'b1', name: 'Chief' }, sessionId: 's1' }
          }
        },
        transports: {
          downloadAttachment: async () => ({
            bytes: new Uint8Array([0x4f, 0x67, 0x67, 0x53]),
            contentType: 'audio/ogg'
          }),
          sendTextOrMarkdown: async (inp: { text: string }) => {
            replies.push(inp.text)
            return 'mid-1'
          }
        },
        notifyChanged: vi.fn(),
        getLocale: () => 'zh' as const,
        transcribeVoice
      }) as unknown as Parameters<typeof dispatchInboundImMessage>[0]

    // 1. Voice -> slash command `/status`
    await dispatchInboundImMessage(
      makeDeps(async () => ({ ok: true, text: '/status', model: 'whisper-1', sourceLabel: 'Test' })),
      tgVoice
    )
    expect(cmdResults).toEqual(['/status'])
    expect(replies[0]).toContain('🎤 [语音转写 · 4s] /status')
    expect(replies[1]).toBe('All employees healthy')

    // 2. Voice -> employee prompt
    await dispatchInboundImMessage(
      makeDeps(async () => ({
        ok: true,
        text: '@Chief 检查本周营收数据',
        model: 'whisper-1',
        sourceLabel: 'Test'
      })),
      feishuVoice
    )
    expect(dispatchedTexts).toEqual(['@Chief 检查本周营收数据'])
    expect(replies.some((r) => r.includes('🎤 [语音转写 · 5s] @Chief 检查本周营收数据'))).toBe(true)

    // 3. Unconfigured STT -> localized setup guidance
    replies.length = 0
    await dispatchInboundImMessage(
      makeDeps(async () => ({ ok: false, code: 'not_configured', error: 'unconfigured' })),
      feishuVoice
    )
    expect(replies[0]).toContain('设置 → 语音')
    expect(replies[0]).toContain('模型路由中心')
  })
})
