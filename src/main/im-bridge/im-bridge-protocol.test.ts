// Protocol codec, SSRF/sealing, live loopback WS/HTTP & vault invariant tests for Pelago IM Bridge.
import { createServer, type Server } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocketServer } from 'ws'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { normalizeImBridgeBaseUrl } from '../../shared/im-bridge/im-bridge-schemas'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  redactStringSnapshotSecrets,
  scanStringForSnapshotSecrets
} from '../../shared/ztc-bots/pelago-company-snapshot-redaction'
import { buildSealedDirectShellEnv } from '../pelago-direct/pelago-direct-shell-runner'
import {
  buildPbbp2AckFrame,
  buildPbbp2PingFrame,
  decodePbbp2Frame,
  encodePbbp2Frame,
  PBBP2_METHOD_CONTROL,
  PBBP2_METHOD_DATA,
  pbbp2HeaderValue
} from './feishu-pbbp2-codec'
import { buildFeishuCard20, FeishuRestClient } from './feishu-rest-client'
import { FeishuWsClient } from './feishu-ws-client'
import { parseJsonRecord } from './feishu-ws-frame-reassembler'
import { createImBridgeConfigStore, defaultImBridgeConfigPath } from './im-bridge-config-store'
import { TelegramBotClient } from './telegram-bot-client'
import {
  assertTelegramCallbackData,
  escapeTelegramHtml,
  formatTelegramHtmlChunks,
  markdownToTelegramHtml,
  splitTelegramText
} from './telegram-html-format'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.()
  }
})

function startHttpMock(
  handler: (req: { method: string; url: string; body: string }) => {
    status?: number
    headers?: Record<string, string>
    body: unknown
  }
): Promise<{ server: Server; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const out = handler({
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          body: Buffer.concat(chunks).toString('utf8')
        })
        res.writeHead(out.status ?? 200, {
          'content-type': 'application/json',
          ...out.headers
        })
        res.end(typeof out.body === 'string' ? out.body : JSON.stringify(out.body))
      })
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      cleanups.push(() => new Promise<void>((r) => server.close(() => r())))
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` })
    })
  })
}

describe('pbbp2 protobuf codec & Feishu WS/REST clients', () => {
  it('round-trips uint64 > 2^53 BigInt IDs, negative int32, headers, payload & skips unknown fields', () => {
    const bigSeq = 9_876_543_210_987_654_321n
    const bigLog = 18_000_000_000_000_000_123n
    const encoded = encodePbbp2Frame({
      seqId: bigSeq,
      logId: bigLog,
      service: -42,
      method: PBBP2_METHOD_DATA,
      headers: [
        { key: 'type', value: 'event' },
        { key: 'message_id', value: 'om_123' }
      ],
      payloadEncoding: 'utf8',
      payloadType: 'json',
      payload: Buffer.from('{"ok":true}'),
      logIdNew: 'log-new-99'
    })
    // Append unknown field #12 (wire type 0 varint = 1) to verify forward compatibility.
    const withUnknown = Buffer.concat([encoded, Buffer.from([(12 << 3) | 0, 1])])
    const decoded = decodePbbp2Frame(withUnknown)
    expect(decoded.seqId).toBe(bigSeq)
    expect(decoded.logId).toBe(bigLog)
    expect(decoded.service).toBe(-42)
    expect(decoded.method).toBe(PBBP2_METHOD_DATA)
    expect(pbbp2HeaderValue(decoded, 'message_id')).toBe('om_123')
    expect(Buffer.from(decoded.payload ?? []).toString('utf8')).toBe('{"ok":true}')
    expect(decoded.logIdNew).toBe('log-new-99')

    const ack = decodePbbp2Frame(buildPbbp2AckFrame(decoded, { code: 200 }, 17))
    expect(ack.seqId).toBe(bigSeq)
    expect(ack.method).toBe(PBBP2_METHOD_DATA)
    expect(pbbp2HeaderValue(ack, 'biz_rt')).toBe('17')
    expect(JSON.parse(Buffer.from(ack.payload ?? []).toString('utf8'))).toEqual({ code: 200 })

    const ping = decodePbbp2Frame(buildPbbp2PingFrame(777))
    expect(ping.method).toBe(PBBP2_METHOD_CONTROL)
    expect(ping.service).toBe(777)
    expect(pbbp2HeaderValue(ping, 'type')).toBe('ping')

    // Malformed varint (>10 bytes) & OOB length must throw cleanly.
    expect(() => decodePbbp2Frame(new Uint8Array(12).fill(0x80))).toThrow()
    expect(() => decodePbbp2Frame(Uint8Array.from([(8 << 3) | 2, 50, 1, 2]))).toThrow()
  })

  it('bootstraps Feishu WS over loopback, reassembles 2 fragments, deduplicates, ACKs events & returns card toast', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await new Promise<void>((resolve, reject) => {
      wss.once('listening', () => resolve())
      wss.once('error', reject)
    })
    cleanups.push(() => new Promise<void>((r) => wss.close(() => r())))
    const wsAddr = wss.address()
    const wsPort = typeof wsAddr === 'object' && wsAddr ? wsAddr.port : 0

    const receivedAcks: ReturnType<typeof decodePbbp2Frame>[] = []
    wss.on('connection', (sock) => {
      sock.on('message', (raw: Buffer) => {
        receivedAcks.push(decodePbbp2Frame(raw))
      })
      // Send fragmented event (sum=2) with duplicate redelivery to test reassembly & dedup.
      const evJson = JSON.stringify({
        header: { event_id: 'ev-1', event_type: 'im.message.receive_v1' },
        event: { message: { message_id: 'om_dup_1', text: 'hello' } }
      })
      const half = Math.floor(evJson.length / 2)
      const part0 = encodePbbp2Frame({
        seqId: 100n,
        logId: 200n,
        service: 9,
        method: PBBP2_METHOD_DATA,
        headers: [
          { key: 'type', value: 'event' },
          { key: 'message_id', value: 'frag-1' },
          { key: 'sum', value: '2' },
          { key: 'seq', value: '0' }
        ],
        payload: Buffer.from(evJson.slice(0, half))
      })
      const part1 = encodePbbp2Frame({
        seqId: 101n,
        logId: 201n,
        service: 9,
        method: PBBP2_METHOD_DATA,
        headers: [
          { key: 'type', value: 'event' },
          { key: 'message_id', value: 'frag-1' },
          { key: 'sum', value: '2' },
          { key: 'seq', value: '1' }
        ],
        payload: Buffer.from(evJson.slice(half))
      })
      const dupFull = encodePbbp2Frame({
        seqId: 102n,
        logId: 202n,
        service: 9,
        method: PBBP2_METHOD_DATA,
        headers: [{ key: 'type', value: 'event' }],
        payload: Buffer.from(evJson)
      })
      const cardFrame = encodePbbp2Frame({
        seqId: 103n,
        logId: 203n,
        service: 9,
        method: PBBP2_METHOD_DATA,
        headers: [{ key: 'type', value: 'card' }],
        payload: Buffer.from(
          JSON.stringify({
            header: { event_id: 'card-ev-1', event_type: 'card.action.trigger' },
            event: { action: { value: { tok: 'im:abc' } } }
          })
        )
      })
      sock.send(part0)
      sock.send(part1)
      sock.send(dupFull)
      sock.send(cardFrame)
    })

    const { baseUrl } = await startHttpMock((req) => {
      if (req.url === '/callback/ws/endpoint') {
        return {
          body: {
            code: 0,
            msg: 'ok',
            data: {
              URL: `ws://127.0.0.1:${wsPort}/ws/v2?service_id=9`,
              ClientConfig: { PingInterval: 60, ReconnectInterval: 5, ReconnectNonce: 1 }
            }
          }
        }
      }
      if (req.url === '/open-apis/auth/v3/tenant_access_token/internal') {
        return { body: { code: 0, tenant_access_token: 't-mock-token', expire: 7200 } }
      }
      if (req.method === 'PATCH' && req.url.startsWith('/open-apis/im/v1/messages/')) {
        return { body: { code: 0, data: {} } }
      }
      return { status: 404, body: { code: 404 } }
    })

    const events: string[] = []
    const statusLog: string[] = []
    const client = new FeishuWsClient({
      appId: 'cli_aabbccddeeff0011',
      appSecret: 'feishu-secret-xyz',
      domain: 'feishu',
      customBaseUrl: baseUrl,
      callbacks: {
        onStatus: (state, err) => {
          statusLog.push(err ? `${state}:${err}` : state)
        },
        onEvent: (t) => {
          events.push(t)
        },
        onCardAction: async () => ({ toast: { type: 'success', content: 'Approved' } })
      }
    })
    cleanups.push(() => client.stop())
    client.start()

    await vi.waitFor(() => {
      expect(receivedAcks.length).toBe(3)
    })
    expect(statusLog).toContain('connected')
    expect(events).toEqual(['im.message.receive_v1'])
    const cardAck = parseJsonRecord(Buffer.from(receivedAcks[2]?.payload ?? []).toString('utf8'))
    expect(cardAck?.code).toBe(200)
    expect(
      JSON.parse(
        Buffer.from(typeof cardAck?.data === 'string' ? cardAck.data : '', 'base64').toString(
          'utf8'
        )
      )
    ).toEqual({
      toast: { type: 'success', content: 'Approved' }
    })

    // Verify stop() during CONNECTING never throws uncaught errors on nextTick.
    const transient = new FeishuWsClient({
      appId: 'cli_aabbccddeeff0011',
      appSecret: 'feishu-secret-xyz',
      domain: 'feishu',
      customBaseUrl: baseUrl,
      callbacks: {
        onStatus: () => undefined,
        onEvent: () => undefined,
        onCardAction: async () => null
      }
    })
    transient.start()
    transient.stop()
    await new Promise((r) => setImmediate(r))

    // Verify Feishu REST Card JSON 2.0 PATCH & strict 28 KiB byte cap with CJK + JSON escapes.
    const rest = new FeishuRestClient({
      appId: 'cli_aabbccddeeff0011',
      appSecret: 'feishu-secret-xyz',
      domain: 'feishu',
      customBaseUrl: baseUrl
    })
    const card = buildFeishuCard20({
      title: 'Approval',
      markdown: '中文审批内容"\n'.repeat(4000),
      buttons: [{ id: '123-ok', label: 'Allow', style: 'primary', callbackValue: { t: 'im:1' } }]
    })
    expect(card.schema).toBe('2.0')
    expect(card.config.update_multi).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(card), 'utf8')).toBeLessThanOrEqual(28 * 1024)
    await expect(rest.patchInteractiveCard('om_msg_1', card)).resolves.toBeUndefined()
  })
})

describe('Telegram Bot API client, HTML formatter, IM vault & secret sealing', () => {
  it('escapes HTML, chunks >4096 chars safely, enforces 64-byte callback_data & redacts token errors', async () => {
    expect(escapeTelegramHtml('<a & "b">')).toBe('&lt;a &amp; &quot;b&quot;&gt;')
    expect(markdownToTelegramHtml('Hi **boss** `a<b`')).toBe('Hi <b>boss</b> <code>a&lt;b</code>')
    const chunks = splitTelegramText('line\n'.repeat(1200), 1000)
    expect(chunks.length).toBeGreaterThan(4)
    expect(chunks.every((c) => c.length <= 1000)).toBe(true)
    const fencedChunks = formatTelegramHtmlChunks(`\`\`\`ts\n${'a < b &\n'.repeat(700)}\`\`\``, {
      markdown: true
    })
    expect(fencedChunks.length).toBeGreaterThan(1)
    expect(
      fencedChunks.every((c) => c.startsWith('<pre>') && c.endsWith('</pre>') && c.length <= 4096)
    ).toBe(true)
    expect(formatTelegramHtmlChunks('   ', { markdown: true })).toEqual([])
    expect(assertTelegramCallbackData('im:AbCdEf123456')).toBe('im:AbCdEf123456')
    expect(() => assertTelegramCallbackData('x'.repeat(65))).toThrow()

    const token = '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghi'
    let pollCalls = 0
    const { baseUrl } = await startHttpMock((req) => {
      if (req.url.endsWith('/getMe')) {
        return { body: { ok: true, result: { id: 1, is_bot: true, username: 'pelago_test_bot' } } }
      }
      if (req.url.endsWith('/deleteWebhook') || req.url.endsWith('/setMyCommands')) {
        return { body: { ok: true, result: true } }
      }
      if (req.url.endsWith('/getUpdates')) {
        pollCalls += 1
        if (pollCalls === 1) {
          return {
            body: {
              ok: true,
              result: [
                {
                  update_id: 50,
                  message: { message_id: 7, chat: { id: 42, type: 'private' }, text: '/status' }
                }
              ]
            }
          }
        }
        return { status: 409, body: { ok: false, error_code: 409, description: 'Conflict' } }
      }
      return { status: 401, body: { ok: false, error_code: 401, description: `bad ${token}` } }
    })

    const seenTexts: string[] = []
    const statuses: string[] = []
    const tg = new TelegramBotClient({
      botToken: token,
      customBaseUrl: baseUrl,
      commands: [{ command: 'status', description: 'Status' }],
      callbacks: {
        onStatus: (s, err) => statuses.push(err ? `${s}:${err}` : s),
        onMessage: (m) => {
          if (m.text) {
            seenTexts.push(m.text)
          }
        },
        onCallbackQuery: () => undefined
      }
    })
    cleanups.push(() => tg.stop())
    tg.start()

    await vi.waitFor(() => {
      expect(statuses.some((s) => s.includes('409 Conflict'))).toBe(true)
    })
    expect(seenTexts).toEqual(['/status'])

    // Token must NEVER leak into thrown API errors.
    await expect(tg.sendMessage(42, 'hi')).rejects.toThrow(/\[REDACTED\]/)
  })

  it('stores IM secrets in vault, enforces URL/rollback safety, redacts Telegram URLs & seals shell env', async () => {
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (plain) => Buffer.from(`enc:${plain}`, 'utf8'),
      decryptString: (cipher) => cipher.toString('utf8').replace(/^enc:/, ''),
      describeProtectionGap: () => null
    })
    cleanups.push(() => _resetSecretStoreForTests())
    const dir = await mkdtemp(join(tmpdir(), 'pelago-im-stage1-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const store = createImBridgeConfigStore({ dataDir: dir })
    const tgToken = '987654321:AbCdEfGhIjKlMnOpQrStUvWxYz01234567-'
    await store.updateTelegram({ enabled: true, botToken: tgToken })
    await store.updateFeishu({
      enabled: true,
      appId: 'cli_A1B2C3D4E5F60708',
      appSecret: 'feishu-super-secret-999'
    })
    expect(await store.vault.getSecret('telegram')).toBe(tgToken)
    expect((await store.vault.getSecretMeta('feishu')).secretTail).toBe('-999')
    expect(await store.vault.listAllSecrets()).toEqual(
      expect.arrayContaining([tgToken, 'feishu-super-secret-999'])
    )

    // Non-secret JSON file must NEVER contain secrets, and invalid URLs must NOT mutate vault.
    const rawJson = await readFile(defaultImBridgeConfigPath(dir), 'utf8')
    expect(rawJson).not.toContain(tgToken)
    expect(rawJson).not.toContain('feishu-super-secret-999')
    expect(() => normalizeImBridgeBaseUrl('javascript:alert(1)')).toThrow()
    expect(() => normalizeImBridgeBaseUrl('https://api.telegram.org/foo?bar=1')).toThrow()
    expect(() => normalizeImBridgeBaseUrl('https://api.telegram.org/a/../b')).toThrow()
    await expect(
      store.updateTelegram({
        botToken: '111111111:NEWTOKENSHOULDNOTPERSIST123456789012',
        customBaseUrl: 'https://api.telegram.org/bad?x=1'
      })
    ).rejects.toThrow()
    expect(await store.vault.getSecret('telegram')).toBe(tgToken)

    // Snapshot redaction catches Telegram Bot API URLs, `-`-terminated tokens & uppercase Feishu App IDs.
    const tgUrl = `https://api.telegram.org/bot${tgToken}/getMe`
    expect(scanStringForSnapshotSecrets(tgUrl, 'test').length).toBeGreaterThan(0)
    expect(redactStringSnapshotSecrets(tgUrl)).toBe(
      'https://api.telegram.org/bot[REDACTED_SECRET]/getMe'
    )
    expect(scanStringForSnapshotSecrets('app=cli_A1B2C3D4E5F60708', 'test').length).toBeGreaterThan(
      0
    )

    // Shell env sealing strips IM env names & vault secret values.
    const sealed = await buildSealedDirectShellEnv({
      sessionId: 'test-session',
      baseEnv: {
        PATH: '/usr/bin',
        TELEGRAM_BOT_TOKEN: tgToken,
        FEISHU_APP_SECRET: 'feishu-super-secret-999',
        PELAGO_IM_CUSTOM: 'should-strip',
        RANDOM_LEAK: `prefix-${tgToken}-suffix`,
        APP_PORT: '3000'
      },
      vaultSecrets: [tgToken, 'feishu-super-secret-999']
    })
    expect(sealed.TELEGRAM_BOT_TOKEN).toBeUndefined()
    expect(sealed.FEISHU_APP_SECRET).toBeUndefined()
    expect(sealed.PELAGO_IM_CUSTOM).toBeUndefined()
    expect(sealed.RANDOM_LEAK).toBeUndefined()
    expect(sealed.APP_PORT).toBe('3000')
  })
})
