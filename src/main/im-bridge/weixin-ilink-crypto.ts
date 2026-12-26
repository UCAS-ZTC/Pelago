// Pure Node `crypto` (AES-128-ECB CDN), consent gate & protocol constants for opt-in WeChat iLink channel.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export const WEIXIN_ILINK_API_BASE = 'https://ilinkai.weixin.qq.com'
export const WEIXIN_ILINK_CDN_BASE = 'https://novac2c.cdn.weixin.qq.com/c2c'
export const WEIXIN_STALE_TOKEN_ERRCODE = -14
export const WEIXIN_STALE_TOKEN_COOLDOWN_MS = 60 * 60 * 1000
export const WEIXIN_MIN_EMPTY_POLL_MS = 1000

export class WeixinConsentRequiredError extends Error {
  readonly code = 'WEIXIN_CONSENT_REQUIRED' as const

  constructor(
    message = 'WeChat iLink is an experimental personal channel (not enterprise SLA). Accept explicit risk consent (experimentalWeixinConsentAccepted: true) before enabling.'
  ) {
    super(message)
    this.name = 'WeixinConsentRequiredError'
  }
}

/** Hard opt-in gate: refuses to enable or operate WeChat iLink unless explicit consent is accepted. */
export function assertWeixinExperimentalConsent(accepted: boolean | undefined): void {
  if (accepted !== true) {
    throw new WeixinConsentRequiredError()
  }
}

export function randomWechatUin(): string {
  const num = randomBytes(4).readUInt32LE(0)
  return Buffer.from(String(num), 'utf8').toString('base64')
}

export function parseWeixinAesKey(raw: string): Buffer {
  const trimmed = raw.trim()
  if (/^[0-9a-fA-F]{32}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex')
  }
  const decoded = Buffer.from(trimmed, 'base64')
  if (decoded.byteLength === 16) {
    return decoded
  }
  if (decoded.byteLength === 32 && /^[0-9a-fA-F]{32}$/.test(decoded.toString('ascii'))) {
    return Buffer.from(decoded.toString('ascii'), 'hex')
  }
  throw new Error('Invalid WeChat iLink AES-128 key format.')
}

export function encryptWeixinAes128Ecb(plaintext: Uint8Array, key: Buffer): Buffer {
  if (key.byteLength !== 16) {
    throw new Error('WeChat iLink AES-128-ECB key must be 16 bytes.')
  }
  const cipher = createCipheriv('aes-128-ecb', key, null)
  return Buffer.concat([cipher.update(plaintext), cipher.final()])
}

export function decryptWeixinAes128Ecb(ciphertext: Uint8Array, key: Buffer): Buffer {
  if (key.byteLength !== 16) {
    throw new Error('WeChat iLink AES-128-ECB key must be 16 bytes.')
  }
  const decipher = createDecipheriv('aes-128-ecb', key, null)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}

export function isWeixinStaleTokenResponse(resp: { ret?: number; errcode?: number } | null | undefined): boolean {
  if (!resp) {
    return false
  }
  return resp.errcode === WEIXIN_STALE_TOKEN_ERRCODE || resp.ret === WEIXIN_STALE_TOKEN_ERRCODE
}

export function markdownToWeixinPlainText(md: string): string {
  return md
    .replace(/^```[a-zA-Z0-9_-]*\s*$/gm, '')
    .replace(/^#{1,6}\s+(.+)$/gm, '$1')
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
