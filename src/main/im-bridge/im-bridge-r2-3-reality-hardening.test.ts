// Regression suite for the 7 R2-3 hardening fixes (#2, #3, #4 P0 + #5, #6, #7, #8 P1).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import { classifyModelBuiltin } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import { FeishuApiError, isFeishuCardFallbackAllowed } from './feishu-api-diagnostics'
import { probeFeishuBridgeDiagnostics } from './feishu-bridge-probe'
import type { FeishuRestClient } from './feishu-rest-client'
import type { Pbbp2Frame } from './feishu-pbbp2-codec'
import { FeishuDataFrameDispatcher } from './feishu-ws-frame-dispatcher'
import {
  decodeWavPcm16ToMonoFloat32,
  normalizeImAudioUploadMeta,
  sniffImAudioContainer
} from './im-bridge-audio-magic'
import { deliverImApprovalCard, patchImApprovalCard } from './im-bridge-channel-delivery'
import { sendCollabImFile } from './im-bridge-collab-send-file'
import { formatImHelpText } from './im-bridge-command-format'
import { imCopy } from './im-bridge-i18n'
import { transcribeImVoiceLocally } from './im-bridge-local-stt'
import { buildMultipartFormData } from './im-bridge-multipart'
import { prepareImOutboundFile } from './im-bridge-outbound-file'
import { scanPdfDocumentForSecrets } from './im-bridge-pdf-secret-scan'
import { preprocessInboundImVoice } from './im-bridge-voice-dispatch'
import { transcribeImVoiceBuffer } from './im-bridge-voice-transcription'
import { probeTelegramBridgeDiagnostics } from './telegram-bot-diagnostics'
import { TelegramBotRpcTransport } from './telegram-bot-rpc'
import { TelegramApiError } from './telegram-bot-types'
import type { SttEventSink, SttService } from '../speech/stt-service'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'pelago-r2-3-reality-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function buildMinimalWav16(samples: number[], sampleRate = 16000): Uint8Array {
  const dataSize = samples.length * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < samples.length; i += 1) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i]! * 32767))), 44 + i * 2)
  }
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

function encodePngUpPredictor(rows: Buffer[]): Buffer {
  const out: Buffer[] = []
  let prev: Buffer = Buffer.alloc(rows[0]!.byteLength, 0)
  for (const row of rows) {
    const line = Buffer.alloc(row.byteLength + 1)
    line[0] = 2 // PNG Up filter
    for (let i = 0; i < row.byteLength; i += 1) {
      line[i + 1] = (row[i]! - prev[i]!) & 0xff
    }
    out.push(line)
    prev = row
  }
  return Buffer.concat(out)
}

function buildPredictorPdf(rawPayload: Buffer, predictorDict: string): Buffer {
  const compressed = deflateSync(rawPayload)
  const head = Buffer.from(
    `%PDF-1.5\n1 0 obj\n<< /Filter /FlateDecode /DecodeParms << ${predictorDict} >> /Length ${compressed.byteLength} >>\nstream\n`,
    'latin1'
  )
  const tail = Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')
  return Buffer.concat([head, compressed, tail])
}

describe('R2-3 Hardening #2: Magic-byte audio sniffing, AMR transcode, multi-MRC fallback, local STT & excluded models', () => {
  it('sniffs AMR/M4A/WAV/MP3/WebM magic bytes even when Feishu labels file as .ogg', () => {
    const amr = Buffer.from('#!AMR\n\x04\x00\x00\x00', 'latin1')
    expect(sniffImAudioContainer(amr)).toEqual({ ext: '.amr', mime: 'audio/amr', whisperNative: false })
    expect(normalizeImAudioUploadMeta('feishu-voice.ogg', 'audio/ogg', amr)).toEqual({
      uploadName: 'feishu-voice.amr',
      uploadMime: 'audio/amr'
    })

    const m4a = Buffer.from('\x00\x00\x00\x18ftypM4A \x00\x00\x00\x00', 'latin1')
    expect(normalizeImAudioUploadMeta('feishu-voice.ogg', 'audio/ogg', m4a)).toEqual({
      uploadName: 'feishu-voice.m4a',
      uploadMime: 'audio/mp4'
    })

    const wav = buildMinimalWav16([0, 0.25, -0.25, 0])
    expect(normalizeImAudioUploadMeta('voice.bin', undefined, wav)).toEqual({
      uploadName: 'voice.wav',
      uploadMime: 'audio/wav'
    })
    const pcm = decodeWavPcm16ToMonoFloat32(wav)
    expect(pcm?.sampleRate).toBe(16000)
    expect(pcm?.samples.length).toBe(4)
  })

  it('transcodes AMR to WAV before cloud upload and falls back across multiple MRC candidates on 404/401', async () => {
    const amr = Buffer.from('#!AMR\n\x04\x00\x00\x00', 'latin1')
    const wav = buildMinimalWav16([0, 0.5, -0.5, 0])
    const calls: { url: string; fileName: string }[] = []

    const res = await transcribeImVoiceBuffer(
      { bytes: amr, fileName: 'feishu-voice.ogg', mimeType: 'audio/ogg' },
      {
        transcodeToWav: async () => wav,
        resolveTargets: async () => [
          { url: 'https://bad.example/v1/audio/transcriptions', model: 'whisper-1', apiKey: 'k1', label: 'BadMRC' },
          { url: 'https://good.example/v1/audio/transcriptions', model: 'whisper-large-v3-turbo', apiKey: 'k2', label: 'GoodMRC' }
        ],
        postTranscription: async (url, _key, form) => {
          const file = form.get('file') as File
          calls.push({ url, fileName: file.name })
          if (url.includes('bad.example')) {
            return new Response(JSON.stringify({ error: { message: 'Not Found' } }), { status: 404 })
          }
          return new Response(JSON.stringify({ text: '已切换到第二个模型路由服务商' }), { status: 200 })
        }
      }
    )
    expect(res).toEqual({
      ok: true,
      text: '已切换到第二个模型路由服务商',
      model: 'whisper-large-v3-turbo',
      sourceLabel: 'GoodMRC'
    })
    expect(calls).toEqual([
      { url: 'https://bad.example/v1/audio/transcriptions', fileName: 'feishu-voice.wav' },
      { url: 'https://good.example/v1/audio/transcriptions', fileName: 'feishu-voice.wav' }
    ])
  })

  it('transcribes WAV via Pelago local on-device speech engine and handles multiple voice clips', async () => {
    const wav = buildMinimalWav16([0.1, -0.1, 0.2, -0.2])
    let activeSink: SttEventSink | null = null
    const fakeStt = {
      startDictation: vi.fn(async (_model: string, sink: SttEventSink) => {
        activeSink = sink
        sink({ type: 'ready' })
      }),
      feedAudio: vi.fn(() => false),
      stopDictation: vi.fn(async () => {
        activeSink?.({ type: 'final', text: '本地语音引擎识别成功' })
        activeSink?.({ type: 'stopped' })
      })
    } as unknown as SttService

    const localRes = await transcribeImVoiceLocally({
      bytes: wav,
      fileName: 'clip.wav',
      modelInfo: { modelId: 'sense-voice-zh-en-ja-ko-yue', label: 'SenseVoice' },
      sttService: fakeStt
    })
    expect(localRes).toEqual({
      ok: true,
      text: '本地语音引擎识别成功',
      model: 'sense-voice-zh-en-ja-ko-yue',
      sourceLabel: 'Local Speech (SenseVoice)'
    })

    const notices: string[] = []
    const outcome = await preprocessInboundImVoice(
      {
        transports: {
          downloadAttachment: vi.fn(async ({ attachment }) => ({
            bytes: wav,
            contentType: 'audio/wav',
            resolvedFileName: attachment.fileName
          })),
          sendTextOrMarkdown: vi.fn(async ({ text }) => {
            notices.push(text)
            return 'm1'
          })
        },
        dmChatId: 'oc_1',
        locale: 'zh',
        collectSecrets: async () => [],
        transcribeVoice: vi
          .fn()
          .mockResolvedValueOnce({ ok: true, text: '第一段指令', model: 'm', sourceLabel: 'L' })
          .mockResolvedValueOnce({ ok: true, text: '第二段补充', model: 'm', sourceLabel: 'L' })
      },
      {
        channel: 'feishu',
        senderUserId: 'ou_1',
        chatId: 'oc_1',
        isPrivateChat: true,
        messageId: 'om_multi',
        text: '',
        attachments: [
          { kind: 'audio', fileName: 'v1.ogg', durationSec: 3, feishuKey: 'k1', feishuResourceType: 'file' },
          { kind: 'audio', fileName: 'v2.ogg', durationSec: 4, feishuKey: 'k2', feishuResourceType: 'file' }
        ],
        timestampMs: Date.now()
      }
    )
    expect(outcome.kind).toBe('passthrough')
    if (outcome.kind === 'passthrough') {
      expect(outcome.msg.text).toBe('第一段指令\n第二段补充')
      expect(outcome.voiceChatPrefix).toBe('🎤 [语音转写 · 7s]')
    }
    expect(notices[0]).toContain('7s')
  })

  it('excludes ASR, STT, TTS, image-gen, and embedding models from chat auto-routing', () => {
    for (const modelId of [
      'qwen3-asr',
      'deepgram-stt-v2',
      'flux-1.1-pro',
      'imagen-3.0',
      'stable-diffusion-xl',
      'sdxl-turbo',
      'doubao-seedream-3.0',
      'kolors-v2',
      'kokoro-82m',
      'bark-large',
      'fish-speech-1.5',
      'speech-01-turbo',
      'intfloat/e5-large-v2',
      'm3e-base',
      'gte-large-zh'
    ]) {
      expect(classifyModelBuiltin('pelago-direct', modelId).tier).toBe('excluded')
    }
  })
})

describe('R2-3 Hardening #3: Honest Feishu IM scope probe', () => {
  it('fails im_scopes when Feishu returns 99991672 missing scope and warns when unpaired', async () => {
    const fakeRestMissing = {
      getTenantAccessToken: async () => 'tok',
      getBotInfo: async () => ({ bot: { app_name: 'Chief', activate_status: 2 } }),
      probeImChatList: async () => {
        throw new FeishuApiError({
          message: 'Missing im:chat scope',
          httpStatus: 403,
          apiCode: 99991672,
          category: 'missing_scope',
          missingScopes: ['im:chat:readonly', 'im:message']
        })
      }
    } as unknown as FeishuRestClient

    const failReport = await probeFeishuBridgeDiagnostics({
      rest: fakeRestMissing,
      appId: 'cli_test_1',
      appSecret: 'sec_test_1',
      domain: 'feishu',
      allowPrivateNetwork: true,
      useSystemProxy: false,
      fetchUpstream: async () =>
        new Response(JSON.stringify({ code: 0, data: { URL: 'ws://127.0.0.1:9999/ws?service_id=7' } }), { status: 200 }),
      pairedOwner: { ownerUserId: 'ou_1', dmChatId: 'oc_1', pairedAt: 1000 },
      locale: 'zh-Hant'
    })
    expect(failReport.ok).toBe(false)
    expect(failReport.checks.find((c) => c.id === 'im_scopes')?.status).toBe('fail')
    expect(failReport.missingScopes).toContain('im:message')

    // Optional chat-list-only scope (`im:chat:readonly`) downgrades to warn so healthy 1:1 DM bots stay green!
    const fakeRestOptionalOnly = {
      getTenantAccessToken: async () => 'tok',
      getBotInfo: async () => ({ bot: { app_name: 'Chief', activate_status: 2 } }),
      probeImChatList: async () => {
        throw new FeishuApiError({
          message: 'Missing im:chat:readonly',
          httpStatus: 403,
          apiCode: 99991672,
          category: 'missing_scope',
          missingScopes: ['im:chat:readonly']
        })
      }
    } as unknown as FeishuRestClient

    const dmOnlyReport = await probeFeishuBridgeDiagnostics({
      rest: fakeRestOptionalOnly,
      appId: 'cli_test_1',
      appSecret: 'sec_test_1',
      domain: 'feishu',
      allowPrivateNetwork: true,
      useSystemProxy: false,
      fetchUpstream: async () =>
        new Response(
          JSON.stringify({
            code: 0,
            data: { URL: 'wss://msg-frontier.feishu.cn/ws/v2?service_id=7&device_id=1' }
          }),
          { status: 200 }
        ),
      pairedOwner: { ownerUserId: 'ou_1', dmChatId: 'oc_1', pairedAt: 1000 },
      locale: 'zh'
    })
    expect(dmOnlyReport.ok).toBe(true)
    expect(dmOnlyReport.checks.find((c) => c.id === 'im_scopes')?.status).toBe('warn')

    const fakeRestOk = {
      getTenantAccessToken: async () => 'tok',
      getBotInfo: async () => ({ bot: { app_name: 'Chief', activate_status: 2 } }),
      probeImChatList: async () => ({ items: [] })
    } as unknown as FeishuRestClient

    const unpairedReport = await probeFeishuBridgeDiagnostics({
      rest: fakeRestOk,
      appId: 'cli_test_1',
      appSecret: 'sec_test_1',
      domain: 'feishu',
      allowPrivateNetwork: true,
      useSystemProxy: false,
      fetchUpstream: async () =>
        new Response(JSON.stringify({ code: 0, data: { URL: 'ws://127.0.0.1:9999/ws?service_id=7' } }), { status: 200 }),
      pairedOwner: null,
      locale: 'zh'
    })
    expect(unpairedReport.checks.find((c) => c.id === 'im_scopes')?.status).toBe('warn')
  })
})

describe('R2-3 Hardening #4 & #7: Modern PDF /Predictor 12 & 2 decoding, XMP split-XML scan, text secret block & audit action', () => {
  it('unfilters PNG /Predictor 12 and TIFF /Predictor 2 PDF streams cleanly while still catching hidden secrets', () => {
    const cleanRows = [Buffer.from('Hello'), Buffer.from('World'), Buffer.from('PDF15')]
    const cleanPdf = buildPredictorPdf(encodePngUpPredictor(cleanRows), '/Predictor 12 /Columns 5')
    expect(scanPdfDocumentForSecrets(cleanPdf, 'modern.pdf', ['super_secret_vault_token_99']).safe).toBe(true)

    const secret = ['sk', 'proj', 'PredictorSecretToken1234567890'].join('-')
    const padded = secret.padEnd(40, ' ')
    const secretRows = [
      Buffer.from(padded.slice(0, 10)),
      Buffer.from(padded.slice(10, 20)),
      Buffer.from(padded.slice(20, 30)),
      Buffer.from(padded.slice(30, 40))
    ]
    const secretPdf = buildPredictorPdf(encodePngUpPredictor(secretRows), '/Predictor 12 /Columns 10')
    const hit = scanPdfDocumentForSecrets(secretPdf, 'leaked-pred.pdf', [])
    expect(hit.safe).toBe(false)
    if (!hit.safe) {
      expect(hit.category).toBe('generic_secret')
    }

    // Malformed predictor filter byte fails closed
    const badPng = Buffer.from([99, 1, 2, 3, 4, 5])
    const badPdf = buildPredictorPdf(badPng, '/Predictor 12 /Columns 5')
    expect(scanPdfDocumentForSecrets(badPdf, 'corrupt.pdf', []).safe).toBe(false)

    // P0: Indirect /Filter or /DecodeParms object references MUST fail closed (never treated as plaintext!)
    const indirectFilterPdf = Buffer.from(
      '%PDF-1.7\n1 0 obj\n<< /Filter 9 0 R /Length 8 >>\nstream\nabcdefgh\nendstream\nendobj\n%%EOF\n',
      'latin1'
    )
    expect(scanPdfDocumentForSecrets(indirectFilterPdf, 'ind-filter.pdf', []).safe).toBe(false)

    const indirectDecodeParmsPdf = Buffer.from(
      '%PDF-1.7\n1 0 obj\n<< /Filter /FlateDecode /DecodeParms 12 0 R /Length 8 >>\nstream\nabcdefgh\nendstream\nendobj\n%%EOF\n',
      'latin1'
    )
    expect(scanPdfDocumentForSecrets(indirectDecodeParmsPdf, 'ind-parms.pdf', []).safe).toBe(false)
  })

  it('catches split-XML and XML-attribute entity secrets inside PDF XMP metadata streams', () => {
    const xmp = `<?xpacket begin=""?><x:xmpmeta><dc:title>sk-live-SplitXml<span>Secret9876543210abcd</span></dc:title></x:xmpmeta>`
    const pdf = Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Metadata /Length ${xmp.length} >>\nstream\n${xmp}\nendstream\nendobj\n%%EOF\n`, 'latin1')
    const hit = scanPdfDocumentForSecrets(pdf, 'xmp-leak.pdf', [])
    expect(hit.safe).toBe(false)

    const xmpAttr = `<?xpacket begin=""?><x:xmpmeta><rdf:Description dc:title="&#x73;k-live-AttrEntitySecret9876543210"/></x:xmpmeta>`
    const attrPdf = Buffer.from(`%PDF-1.7\n1 0 obj\n<< /Type /Metadata /Length ${xmpAttr.length} >>\nstream\n${xmpAttr}\nendstream\nendobj\n%%EOF\n`, 'latin1')
    expect(scanPdfDocumentForSecrets(attrPdf, 'xmp-attr-leak.pdf', []).safe).toBe(false)
  })

  it('blocks secret-bearing JSON without silent mutation and audits policy-blocked files under im.outbound_file_blocked', async () => {
    const dir = makeTempDir()
    const secret = 'vault_live_secret_xyz_887766'
    writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ apiKey: secret }), 'utf8')
    writeFileSync(path.join(dir, '.env'), 'FOO=bar\n', 'utf8')

    const jsonRes = await prepareImOutboundFile({
      rawPath: 'config.json',
      cwd: dir,
      allowedRoots: [dir],
      secrets: [secret]
    })
    expect(jsonRes.ok).toBe(false)
    if (!jsonRes.ok) {
      expect(jsonRes.blockedCategory).toBe('vault_secret')
    }

    const audits: Record<string, unknown>[] = []
    const cfg = defaultImBridgeConfigFile()
    cfg.feishu.enabled = true
    cfg.feishu.pairedOwner = { ownerUserId: 'ou_1', dmChatId: 'oc_1', pairedAt: 1000 }
    const fakeRuntime = {
      imBridge: {
        configStore: {
          readConfig: async () => ({ config: cfg, recoveredFromBackup: false }),
          vault: { listAllSecrets: async () => [secret] }
        },
        chatRouter: { findActiveTargetForSession: () => null },
        transports: { sendMedia: vi.fn() }
      },
      bots: { list: () => [] },
      pelagoOrg: {
        listDepartments: async () => [],
        recordAudit: async (entry: Record<string, unknown>) => { audits.push(entry) }
      }
    } as unknown as Parameters<typeof sendCollabImFile>[0]

    await expect(
      sendCollabImFile(fakeRuntime, { id: 'b1', name: 'Ops', folder: 'ops' } as Bot, 's1', {
        path: '.env',
        cwd: dir,
        allowedRoots: [dir]
      })
    ).rejects.toThrow(/blocked by security policy/i)
    expect(audits.length).toBe(1)
    expect(audits[0]?.action).toBe('im.outbound_file_blocked')
  })
})

describe('R2-3 Hardening #5, #6 & #8: Feishu fallback/slow-callback DM, Telegram HTML-400 retry & command drift, filename ext & locale', () => {
  it('falls back Feishu approval card delivery & patch to plain text on card errors only and guarantees slow-callback error DM', async () => {
    expect(
      isFeishuCardFallbackAllowed(
        new FeishuApiError({ message: 'card rejected', httpStatus: 400, apiCode: 230099, category: 'card_format' })
      )
    ).toBe(true)
    expect(
      isFeishuCardFallbackAllowed(
        new FeishuApiError({ message: 'Transient 503', httpStatus: 503, category: 'server_error' })
      )
    ).toBe(false)
    expect(
      isFeishuCardFallbackAllowed(
        new FeishuApiError({ message: 'No permission', httpStatus: 403, category: 'missing_scope' })
      )
    ).toBe(false)

    const sendTextMessage = vi.fn(async () => ({ messageId: 'om_txt_1' }))
    const fakeRest = {
      sendInteractiveCard: vi.fn(async () => {
        throw new FeishuApiError({ message: 'card rejected', httpStatus: 400, apiCode: 230099, category: 'card_format' })
      }),
      patchInteractiveCard: vi.fn(async () => {
        throw new FeishuApiError({ message: 'cannot patch text msg', httpStatus: 400, apiCode: 230001, category: 'unknown' })
      }),
      sendTextMessage
    } as unknown as FeishuRestClient

    const card = { title: 'Approval #1', markdown: 'Run deploy', template: 'orange' as const, actions: [{ id: 'a', label: 'Approve', style: 'primary' as const, token: 't1' }] }
    const msgId = await deliverImApprovalCard(
      { feishuRest: fakeRest, telegram: null, markOutbound: vi.fn() },
      { channel: 'feishu', dmChatId: 'oc_1', card }
    )
    expect(msgId).toBe('om_txt_1')
    expect(sendTextMessage).toHaveBeenCalledTimes(1)

    await patchImApprovalCard(
      { feishuRest: fakeRest, telegram: null, markOutbound: vi.fn() },
      { channel: 'feishu', dmChatId: 'oc_1', messageId: 'om_txt_1', card: { ...card, actions: [] } }
    )
    expect(sendTextMessage).toHaveBeenCalledTimes(2)

    // Slow callback returning BOTH card.data AND error toast must STILL notify via onLateCardError
    vi.useFakeTimers()
    try {
      const lateErrors: string[] = []
      const dispatcher = new FeishuDataFrameDispatcher({
        onStatus: vi.fn(),
        onEvent: vi.fn(),
        onCardAction: () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve({
                  toast: { type: 'error', content: 'Approval already expired' },
                  card: { type: 'raw', data: { schema: '2.0' } }
                }),
              3000
            )
          ),
        onLateCardUpdate: vi.fn(async () => undefined),
        onLateCardError: ({ errorMessage }) => {
          lateErrors.push(errorMessage)
        }
      })
      const frame: Pbbp2Frame = {
        seqId: 1n,
        logId: 1n,
        service: 1,
        method: 1,
        headers: [{ key: 'type', value: 'card' }],
        payload: Buffer.from(
          JSON.stringify({
            header: { event_id: 'ev_slow_1', event_type: 'card.action.trigger' },
            event: { context: { open_message_id: 'om_1', open_chat_id: 'oc_1' }, operator: { open_id: 'ou_1' } }
          }),
          'utf8'
        )
      }
      const pending = dispatcher.handleDataFrame({ readyState: 1, send: vi.fn() } as never, frame)
      await vi.advanceTimersByTimeAsync(3500)
      await pending
      expect(lateErrors).toContain('Approval already expired')
    } finally {
      vi.useRealTimers()
    }
  })

  it('retries Telegram sendMessage & editMessageText as plain text on HTML-400 and detects command description drift', async () => {
    const payloads: Record<string, unknown>[] = []
    const rpc = new TelegramBotRpcTransport({
      botToken: '123456:ABCDEF_test_token',
      allowPrivateNetwork: true,
      fetchUpstream: async (req) => {
        const body = JSON.parse(Buffer.from(req.body ?? []).toString('utf8')) as Record<string, unknown>
        payloads.push(body)
        if (body.parse_mode === 'HTML') {
          return new Response(
            JSON.stringify({ ok: false, error_code: 400, description: "Bad Request: can't parse entities: Unsupported start tag" }),
            { status: 400 }
          )
        }
        return new Response(JSON.stringify({ ok: true, result: { message_id: 99, date: 1, chat: { id: 1, type: 'private' } } }), { status: 200 })
      }
    })
    const sent = await rpc.sendMessage(1, '**Hello** <bad>', { markdown: true })
    expect(sent.messageId).toBe(99)
    expect(payloads[0]?.parse_mode).toBe('HTML')
    expect(payloads[1]?.parse_mode).toBeUndefined()

    await rpc.editMessageText(1, 99, '**Edited**', { markdown: true })
    expect(payloads[2]?.parse_mode).toBe('HTML')
    expect(payloads[3]?.parse_mode).toBeUndefined()

    // Drift detection when remote has same length but stale command description
    const syncEvents: { ok: boolean; count: number }[] = []
    const fakeRpc = {
      redactToken: (t: string) => t,
      getMe: async () => ({ id: 7, is_bot: true, first_name: 'Bot', username: 'pelago_bot' }),
      callMethod: async (method: string) => {
        if (method === 'getWebhookInfo') { return { url: '' } }
        if (method === 'getMyCommands') { return [{ command: 'status', description: 'OLD DESC' }] }
        return {}
      },
      setMyCommands: vi.fn()
    } as unknown as TelegramBotRpcTransport

    const driftReport = await probeTelegramBridgeDiagnostics({
      rpc: fakeRpc,
      commands: [{ command: 'status', description: 'NEW DESC' }],
      pairedOwner: null,
      syncCommands: false,
      onCommandSyncResult: (s) => syncEvents.push(s)
    })
    expect(driftReport.checks.find((c) => c.id === 'commands_sync')?.status).toBe('warn')
    expect(syncEvents.length).toBe(0)

    // Ensure TelegramApiError exported type works
    expect(new TelegramApiError(400, 'err').statusCode).toBe(400)
  })

  it('preserves file extension when truncating >180-char multipart filenames and returns single-locale trilingual copy', () => {
    const longName = `${'报告文档'.repeat(60)}.docx`
    const { body } = buildMultipartFormData([
      { name: 'file', filename: longName, contentType: 'application/octet-stream', bytes: new Uint8Array([1, 2]) }
    ])
    const header = Buffer.from(body).toString('utf8')
    expect(header).toContain('.docx"')
    expect(header).toContain('.docx\r\n')

    expect(imCopy('zh').unsupportedAttachmentNotice).not.toContain('IM Bridge supports')
    expect(imCopy('zh-Hant').unsupportedAttachmentNotice).toContain('貼圖')
    expect(imCopy('en').unsupportedAttachmentNotice).not.toContain('当前 IM')
    expect(formatImHelpText('zh')).toContain('Pelago 远程指挥指令')
    expect(formatImHelpText('zh-Hant')).toContain('遠端指揮指令')
  })
})
