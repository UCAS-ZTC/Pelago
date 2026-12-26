// Pure-Node WeChat iLink QR login, CDN AES-128-ECB media & outbound DLP transport helpers.
import { randomBytes, randomUUID } from 'node:crypto'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import type { WeixinQrLoginState } from '../../shared/im-bridge/im-bridge-extended-schemas'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { assertOutboundAttachmentSafe, assertOutboundTextSafe } from './im-bridge-outbound-dlp'
import {
  decryptWeixinAes128Ecb,
  encryptWeixinAes128Ecb,
  markdownToWeixinPlainText,
  parseWeixinAesKey,
  randomWechatUin
} from './weixin-ilink-crypto'

export type WeixinIlinkCredentials = {
  botToken: string
  baseUrl: string
  botId: string
  userId: string
}

const BASE_INFO = { channel_version: '0.1.0' }
const ITEM_TYPE_TEXT = 1

export function createGuardedWeixinFetch(
  fetchUpstream: UpstreamFetchFn,
  allowPrivateNetwork: boolean
): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const parsed = new URL(url)
    if (!allowPrivateNetwork) {
      if (parsed.protocol !== 'https:') {
        throw new Error(`Blocked non-HTTPS WeChat iLink URL: ${parsed.protocol}`)
      }
      if (isExplicitLoopbackHost(parsed.hostname)) {
        throw new Error(`Blocked loopback WeChat iLink host: ${parsed.hostname}`)
      }
    }
    const method = (init?.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => { headers[k] = v })
    }
    const rawBody = init?.body
    const body =
      typeof rawBody === 'string'
        ? new TextEncoder().encode(rawBody)
        : rawBody instanceof Uint8Array
          ? rawBody
          : rawBody instanceof ArrayBuffer
            ? new Uint8Array(rawBody)
            : undefined
    return fetchUpstream({
      url, method: method as 'GET' | 'POST' | 'PATCH' | 'DELETE', headers,
      ...(body ? { body } : {}), signal: init?.signal ?? undefined, allowPrivateNetwork, connectTimeoutMs: 15_000
    })
  }) as typeof fetch
}

export function redactWeixinError(text: string, token?: string): string {
  const clean = token ? text.split(token).join('[REDACTED]') : text
  return redactSecretLike(clean)
}

export async function fetchWeixinQrCode(
  fetchFn: typeof fetch,
  apiBase: string
): Promise<{ qrToken: string; qrUrl: string }> {
  const res = await fetchFn(`${apiBase}/ilink/bot/get_bot_qrcode?bot_type=3`, {
    method: 'GET',
    headers: { 'X-WECHAT-UIN': randomWechatUin() }
  })
  const body = (await res.json()) as { ret?: number; qrcode?: string; qrcode_img_content?: string }
  if (!res.ok || body.ret !== 0 || !body.qrcode || !body.qrcode_img_content) {
    throw new Error(`WeChat iLink QR fetch failed (ret=${String(body.ret ?? res.status)}).`)
  }
  return { qrToken: body.qrcode, qrUrl: body.qrcode_img_content }
}

export async function pollWeixinQrStatus(
  fetchFn: typeof fetch,
  apiBase: string,
  qrToken: string,
  qrUrl: string | null
): Promise<{ state: WeixinQrLoginState; credentials?: WeixinIlinkCredentials }> {
  const res = await fetchFn(
    `${apiBase}/ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(qrToken)}`,
    {
      method: 'GET',
      headers: { 'X-WECHAT-UIN': randomWechatUin(), 'iLink-App-ClientVersion': '1' }
    }
  )
  const body = (await res.json()) as {
    status?: string
    bot_token?: string
    baseurl?: string
    ilink_bot_id?: string
    ilink_user_id?: string
  }
  if (body.status === 'confirmed' && body.bot_token) {
    return {
      state: { status: 'confirmed' },
      credentials: {
        botToken: body.bot_token,
        baseUrl: (body.baseurl || apiBase).replace(/\/+$/, ''),
        botId: body.ilink_bot_id || '',
        userId: body.ilink_user_id || ''
      }
    }
  }
  if (body.status === 'scaned' || body.status === 'scanned') {
    return { state: { status: 'scanned', ...(qrUrl ? { qrUrl } : {}) } }
  }
  if (body.status === 'expired') {
    return { state: { status: 'expired' } }
  }
  return { state: { status: 'wait', ...(qrUrl ? { qrUrl } : {}) } }
}

export async function downloadWeixinCdnMedia(
  fetchFn: typeof fetch,
  cdnBase: string,
  input: { encryptQueryParam?: string; fullUrl?: string; aesKeyRaw?: string }
): Promise<Buffer> {
  const url =
    input.fullUrl ||
    (input.encryptQueryParam
      ? `${cdnBase}/download?encrypted_query_param=${encodeURIComponent(input.encryptQueryParam)}`
      : '')
  if (!url) {
    throw new Error('Missing WeChat iLink CDN media URL.')
  }
  const res = await fetchFn(url, { method: 'GET' })
  if (!res.ok) {
    throw new Error(`WeChat iLink CDN download failed (HTTP ${res.status}).`)
  }
  const raw = Buffer.from(await res.arrayBuffer())
  return input.aesKeyRaw ? decryptWeixinAes128Ecb(raw, parseWeixinAesKey(input.aesKeyRaw)) : raw
}

export async function sendWeixinDlpText(args: {
  fetchFn: typeof fetch
  credentials: WeixinIlinkCredentials
  toUserId: string
  text: string
  contextToken: string
  secrets: readonly string[]
}): Promise<{ clientId: string }> {
  assertOutboundTextSafe(args.text, args.secrets, 'WeChat iLink message')
  const plain = markdownToWeixinPlainText(args.text)
  assertOutboundTextSafe(plain, args.secrets, 'WeChat iLink plain message')
  const clientId = `pelago-${randomUUID()}`
  const res = await args.fetchFn(`${args.credentials.baseUrl}/ilink/bot/sendmessage`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${args.credentials.botToken}`,
      AuthorizationType: 'ilink_bot_token',
      'X-WECHAT-UIN': randomWechatUin(),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      msg: {
        from_user_id: '',
        to_user_id: args.toUserId,
        client_id: clientId,
        message_type: 2,
        message_state: 2,
        context_token: args.contextToken,
        item_list: [{ type: ITEM_TYPE_TEXT, text_item: { text: plain } }]
      },
      base_info: BASE_INFO
    })
  })
  if (!res.ok) {
    throw new Error(
      redactWeixinError(`WeChat iLink sendmessage failed (HTTP ${res.status}).`, args.credentials.botToken)
    )
  }
  return { clientId }
}

export function encryptWeixinDlpAttachment(input: {
  bytes: Uint8Array
  fileName: string
  secrets: readonly string[]
}): { encryptedBytes: Buffer; aesKeyHex: string } {
  assertOutboundAttachmentSafe(input.bytes, input.fileName, input.secrets)
  const key = randomBytes(16)
  return {
    encryptedBytes: encryptWeixinAes128Ecb(input.bytes, key),
    aesKeyHex: key.toString('hex')
  }
}
