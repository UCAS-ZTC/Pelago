// R2-3 dual-track adversarial audit regression suite: OOXML/PDF/polyglot bypasses, SSRF, P2P & voice.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crc32 as zlibCrc32, deflateRawSync, deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import { classifyModelBuiltin } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import {
  normalizeWsUrlForGuard,
  parseElectronProxyStringForWs,
  redactFeishuText
} from './feishu-ws-endpoint'
import { parseTelegramInboundMessage } from './im-bridge-inbound-types'
import { buildMultipartFormData } from './im-bridge-multipart'
import { prepareImOutboundFile } from './im-bridge-outbound-file'
import { dispatchInboundImMessage } from './im-bridge-owner-dispatch'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.()
  }
})

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pelago-im-r2-3-aud-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function buildZip(entries: { name: string; data: Buffer }[]): Buffer {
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

describe('R2-3 Dual-track audit security & edge-case regressions', () => {
  it('blocks OOXML CDATA split, XML comment >, nested ZIP, PNG zTXt & image polyglot bypasses', async () => {
    const dir = makeTempDir()
    const secret = 'pelago_vault_audit_secret_776655'
    const ct = Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>', 'utf8')

    // CDATA split secret
    writeFileSync(
      path.join(dir, 'cdata.docx'),
      buildZip([
        { name: '[Content_Types].xml', data: ct },
        {
          name: 'word/document.xml',
          data: Buffer.from(`<w:t><![CDATA[${secret.slice(0, 13)}]]><![CDATA[${secret.slice(13)}]]></w:t>`, 'utf8')
        }
      ])
    )
    expect((await prepareImOutboundFile({ rawPath: 'cdata.docx', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)

    // Comment containing `>`
    writeFileSync(
      path.join(dir, 'comment-gt.docx'),
      buildZip([
        { name: '[Content_Types].xml', data: ct },
        { name: 'word/document.xml', data: Buffer.from('<w:t>AKIAIOSF<!-- a>b -->ODNN7EXAMPLE</w:t>', 'utf8') }
      ])
    )
    expect((await prepareImOutboundFile({ rawPath: 'comment-gt.docx', cwd: dir, allowedRoots: [dir], secrets: [] })).ok).toBe(false)

    // Nested ZIP embedding (e.g. ppt/embeddings/chart.xlsx)
    const innerXlsx = buildZip([
      { name: '[Content_Types].xml', data: ct },
      { name: 'xl/sharedStrings.xml', data: Buffer.from(`<si><t>${secret}</t></si>`, 'utf8') }
    ])
    writeFileSync(
      path.join(dir, 'nested.pptx'),
      buildZip([
        { name: '[Content_Types].xml', data: ct },
        { name: 'ppt/embeddings/chart.xlsx', data: innerXlsx }
      ])
    )
    expect((await prepareImOutboundFile({ rawPath: 'nested.pptx', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)

    // PNG with compressed zTXt chunk containing vault secret
    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const makePngChunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.byteLength, 0)
      const typeBuf = Buffer.from(type, 'ascii')
      const crc = Buffer.alloc(4); crc.writeUInt32BE(zlibCrc32(Buffer.concat([typeBuf, data])) >>> 0, 0)
      return Buffer.concat([len, typeBuf, data, crc])
    }
    const ztxtData = Buffer.concat([Buffer.from('Comment\0', 'latin1'), Buffer.from([0]), deflateSync(Buffer.from(secret, 'utf8'))])
    const ztxtPng = Buffer.concat([pngHeader, makePngChunk('zTXt', ztxtData), makePngChunk('IEND', Buffer.alloc(0))])
    writeFileSync(path.join(dir, 'ztxt.png'), ztxtPng)
    expect((await prepareImOutboundFile({ rawPath: 'ztxt.png', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)

    // PNG + ZIP polyglot blocked (both as .png and as .docx)
    const polyglot = Buffer.concat([
      Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex'),
      innerXlsx
    ])
    writeFileSync(path.join(dir, 'poly.png'), polyglot)
    writeFileSync(path.join(dir, 'poly.docx'), polyglot)
    expect((await prepareImOutboundFile({ rawPath: 'poly.png', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)
    expect((await prepareImOutboundFile({ rawPath: 'poly.docx', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)
  })

  it('blocks PDF % stream desync, /En#63rypt escapes, stacked FlateDecode & standalone ASCIIHexDecode', async () => {
    const dir = makeTempDir()
    const secret = 'pelago_vault_pdf_audit_554433'

    const comp = deflateSync(Buffer.from(`BT (${secret}) Tj ET`, 'utf8'))
    const commentDesyncPdf = Buffer.concat([
      Buffer.from(`%PDF-1.4\n% stream\n1 0 obj\n<< /Filter /FlateDecode /Length ${comp.byteLength} >>\nstream\n`, 'latin1'),
      comp,
      Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')
    ])
    writeFileSync(path.join(dir, 'desync.pdf'), commentDesyncPdf)
    expect((await prepareImOutboundFile({ rawPath: 'desync.pdf', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)

    writeFileSync(path.join(dir, 'hex-enc.pdf'), Buffer.from('%PDF-1.4\ntrailer << /En#63rypt 5 0 R >>\n%%EOF\n', 'latin1'))
    const hexEnc = await prepareImOutboundFile({ rawPath: 'hex-enc.pdf', cwd: dir, allowedRoots: [dir], secrets: [] })
    expect(hexEnc.ok).toBe(false)
    if (!hexEnc.ok) { expect(hexEnc.blockedCategory).toBe('encrypted_document') }

    const doubleComp = deflateSync(deflateSync(Buffer.from(`BT (${secret}) Tj ET`, 'utf8')))
    writeFileSync(
      path.join(dir, 'stacked.pdf'),
      Buffer.concat([
        Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Filter [/FlateDecode /FlateDecode] /Length ${doubleComp.byteLength} >>\nstream\n`, 'latin1'),
        doubleComp,
        Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1')
      ])
    )
    expect((await prepareImOutboundFile({ rawPath: 'stacked.pdf', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)

    const hexStream = Buffer.from(`BT (${secret}) Tj ET`, 'utf8').toString('hex')
    writeFileSync(
      path.join(dir, 'asciihex.pdf'),
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Filter /ASCIIHexDecode /Length ${hexStream.length} >>\nstream\n${hexStream}\nendstream\nendobj\n%%EOF\n`, 'latin1')
    )
    expect((await prepareImOutboundFile({ rawPath: 'asciihex.pdf', cwd: dir, allowedRoots: [dir], secrets: [secret] })).ok).toBe(false)
  })

  it('guards Feishu WS loopback SSRF, PAC DIRECT priority, credential-only URL redaction, emoji multipart names & voice trailing punctuation', async () => {
    expect(() => normalizeWsUrlForGuard('ws://127.0.0.1:9222/ws', false, false)).toThrow(/loopback/i)
    expect(parseElectronProxyStringForWs('DIRECT; PROXY 127.0.0.1:7890')).toBeNull()
    expect(redactFeishuText('https://alice:topsecret@proxy.corp:8080/path', '')).not.toContain('topsecret') // ztc-privacy-allow

    const emojiName = `${'a'.repeat(179)}🚀report.docx`
    expect(() =>
      buildMultipartFormData([{ name: 'file', filename: emojiName, contentType: 'application/octet-stream', bytes: new Uint8Array([1]) }])
    ).not.toThrow()

    const tgAudio = parseTelegramInboundMessage({
      message_id: 401,
      from: { id: 888, is_bot: false, first_name: 'Owner' },
      chat: { id: 888, type: 'private' },
      audio: { file_id: 'aud_mp3_1', duration: 3, mime_type: 'audio/mpeg', file_size: 1024 }
    })!
    const cfg = defaultImBridgeConfigFile()
    cfg.telegram.pairedOwner = { ownerUserId: '888', dmChatId: '888', pairedAt: 1000 }
    let seenMime: string | null | undefined
    const ranCmds: string[] = []
    await dispatchInboundImMessage(
      {
        configStore: {
          readConfig: async () => ({ config: cfg, recoveredFromBackup: false }),
          vault: { listAllSecrets: async () => [] }
        },
        commandRouter: {
          tryHandlePairingCommand: async () => null,
          tryHandleOwnerCommand: async (m: { text: string }) => {
            ranCmds.push(m.text)
            return { replyText: 'OK', markdown: false }
          }
        },
        chatRouter: { dispatchOwnerMessage: vi.fn() },
        transports: {
          downloadAttachment: async () => ({
            bytes: new Uint8Array([0xff, 0xfb, 0x90, 0x00]),
            contentType: 'application/octet-stream'
          }),
          sendTextOrMarkdown: async () => 'mid-2'
        },
        notifyChanged: vi.fn(),
        getLocale: () => 'zh' as const,
        transcribeVoice: async (inp) => {
          seenMime = inp.mimeType
          return { ok: true, text: '/status。', model: 'whisper-1', sourceLabel: 'Test' }
        }
      } as unknown as Parameters<typeof dispatchInboundImMessage>[0],
      tgAudio
    )
    expect(seenMime).toBe('audio/mpeg')
    expect(ranCmds).toEqual(['/status'])
  })

  it('excludes non-chat Whisper/ASR/TTS/embedding models from LLM tiered routing and preserves voice bubble prefix on chat turns', async () => {
    for (const modelId of [
      'whisper-1',
      'whisper-local-v3',
      'gpt-4o-mini-transcribe',
      'FunAudioLLM/SenseVoiceSmall',
      'paraformer-v2',
      'tts-1-hd',
      'text-embedding-3-large',
      'BAAI/bge-reranker-v2-m3'
    ]) {
      expect(classifyModelBuiltin('pelago-direct', modelId).tier, modelId).toBe('excluded')
    }
    expect(classifyModelBuiltin('pelago-direct', 'gpt-4o-mini').tier).toBe('economy')

    const tgVoice = parseTelegramInboundMessage({
      message_id: 402,
      from: { id: 888, is_bot: false, first_name: 'Owner' },
      chat: { id: 888, type: 'private' },
      voice: { file_id: 'voice_prefix_1', duration: 7, mime_type: 'audio/ogg', file_size: 1024 }
    })!
    const cfg = defaultImBridgeConfigFile()
    cfg.telegram.pairedOwner = { ownerUserId: '888', dmChatId: '888', pairedAt: 1000 }
    let dispatched: { text: string; voiceChatPrefix?: string } | null = null
    await dispatchInboundImMessage(
      {
        configStore: {
          readConfig: async () => ({ config: cfg, recoveredFromBackup: false }),
          vault: { listAllSecrets: async () => [] }
        },
        commandRouter: {
          tryHandlePairingCommand: async () => null,
          tryHandleOwnerCommand: async () => null
        },
        chatRouter: {
          dispatchOwnerMessage: async (inp: { msg: { text: string }; voiceChatPrefix?: string }) => {
            dispatched = { text: inp.msg.text, voiceChatPrefix: inp.voiceChatPrefix }
            return { ok: true as const, bot: { id: 'b1', name: 'Chief' }, sessionId: 's1' }
          }
        },
        transports: {
          downloadAttachment: async () => ({
            bytes: new Uint8Array([0x4f, 0x67, 0x67, 0x53]),
            contentType: 'audio/ogg'
          }),
          sendTextOrMarkdown: async () => 'mid-3'
        },
        notifyChanged: vi.fn(),
        getLocale: () => 'zh' as const,
        transcribeVoice: async () => ({
          ok: true,
          text: '@Chief 汇总今日工单',
          model: 'whisper-local-v3',
          sourceLabel: 'Local Whisper'
        })
      } as unknown as Parameters<typeof dispatchInboundImMessage>[0],
      tgVoice
    )
    expect(dispatched).toEqual({
      text: '@Chief 汇总今日工单',
      voiceChatPrefix: '🎤 [语音转写 · 7s]'
    })
  })
})
