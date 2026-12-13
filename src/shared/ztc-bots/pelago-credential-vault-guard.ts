// Non-payment credential guardrail for Pelago Shared Brain Credential Vault.
// Rejects bank/credit cards (Luhn), CVV/CVC, payment PINs, crypto private keys, and seed phrases.

export const PELAGO_VAULT_CATEGORIES = [
  'email',
  'google_account',
  'social_media',
  'dev_service',
  'other'
] as const

export type PelagoVaultCategory = (typeof PELAGO_VAULT_CATEGORIES)[number]

export const PELAGO_VAULT_VISIBILITIES = ['owner_only', 'departments', 'bots'] as const
export type PelagoVaultVisibility = (typeof PELAGO_VAULT_VISIBILITIES)[number]

export type PaymentGuardReason = 'payment_card_number' | 'payment_keyword' | 'crypto_seed_phrase'

export type PaymentGuardResult =
  | { blocked: false }
  | { blocked: true; reason: PaymentGuardReason; field: string; message: string }

const CARD_CANDIDATE_PATTERN = /(?<![\dA-Za-z])(?:\d[\s./_-]{0,3}){12,18}\d(?![\dA-Za-z])/g
const CARD_BIN_PREFIX =
  /^(?:4\d|5[0-8]|2(?:2[2-9]|[3-6]\d|7[01]|720)|30[0-5]|3[46-9]|35|6011|62\d|63|64[4-9]|65|67|81)/

const PAYMENT_KEYWORD_PATTERN =
  /(?:\b(?:cvv2?|cvc2?|(?:card|amex|credit|debit|security)\s*cid|cid\s*[:#]\s*\d{3,4}|iban|swift\s*code|routing\s*number|sort\s*code|credit\s*card|debit\s*card|bank\s*card|card\s*number|payment\s*pin|alipay|wechat\s*pay|visa|mastercard|amex|unionpay|bip39|seed\s*phrase|recovery\s*phrase|mnemonic|hardware\s*wallet|ledger\s*(?:live|nano|wallet|seed)|metamask|trezor|phantom\s*wallet)\b|银行卡|信用卡|借记卡|储蓄卡|卡号|安全码|支付密码|交易密码|取款密码|网银密码|网银u盾|支付宝|微信支付|助记词|钱包私钥|私钥|銀行卡|信用卡|金融卡|卡號|安全碼|支付密碼|交易密碼|網銀密碼|支付寶|助記詞|錢包私鑰|私鑰)/i

const CRYPTO_PRIVATE_KEY_PATTERN =
  /(?:\b[xt]prv[1-9A-HJ-NP-Za-km-z]{80,}\b|(?<![0-9a-fA-F])0x[0-9a-fA-F]{64}(?![0-9a-fA-F]))/

const SEED_LENGTHS = new Set([12, 15, 18, 21, 24])
const NON_BIP39_PROSE_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'this',
  'that',
  'from',
  'your',
  'into',
  'onto',
  'here',
  'there',
  'when',
  'where',
  'what',
  'which',
  'inside',
  'installed',
  'kept',
  'accounts',
  'password',
  'login',
  'email',
  'authenticator',
  'backup'
])

function normalizeGuardText(text: string): string {
  return text.normalize('NFKC')
}

function passesLuhn(digits: string): boolean {
  let sum = 0
  let doubleNext = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = digits.charCodeAt(i) - 48
    if (digit < 0 || digit > 9) {
      return false
    }
    if (doubleNext) {
      digit *= 2
      if (digit > 9) {
        digit -= 9
      }
    }
    sum += digit
    doubleNext = !doubleNext
  }
  return sum % 10 === 0
}

export function containsPaymentCardNumber(text: string): boolean {
  const normalized = normalizeGuardText(text)
  for (const match of normalized.matchAll(CARD_CANDIDATE_PATTERN)) {
    const digits = match[0].replace(/[\s./_-]+/g, '')
    if (digits.length >= 13 && digits.length <= 19 && CARD_BIN_PREFIX.test(digits)) {
      if (passesLuhn(digits)) {
        return true
      }
    }
  }
  return false
}

export function looksLikeCryptoSeedPhrase(
  text: string,
  options: { strictProseFilter?: boolean } = {}
): boolean {
  const normalized = normalizeGuardText(text)
  if (CRYPTO_PRIVATE_KEY_PATTERN.test(normalized)) {
    return true
  }
  // Strip optional numbered-list prefixes like "1. word", "2) word", "3: word" and split cleanly.
  const stripped = normalized.replace(/(?:^|[\s,;|])\d{1,2}[.):-]\s*/g, ' ')
  const rawTokens = stripped
    .trim()
    .split(/[\s,;|]+/)
    .filter(Boolean)
  const checkRun = (run: string[]): boolean => {
    if (!SEED_LENGTHS.has(run.length)) {
      return false
    }
    if (options.strictProseFilter && run.some((word) => NON_BIP39_PROSE_WORDS.has(word))) {
      return false
    }
    return true
  }
  let currentRun: string[] = []
  for (const tok of rawTokens) {
    const lower = tok.toLowerCase()
    if (/^[a-z]{3,10}$/.test(lower)) {
      currentRun.push(lower)
    } else {
      if (checkRun(currentRun)) {
        return true
      }
      currentRun = []
    }
  }
  return checkRun(currentRun)
}

export function detectForbiddenPaymentCredential(fields: {
  label?: string | null
  serviceName?: string | null
  loginIdentifier?: string | null
  url?: string | null
  notesNonSecret?: string | null
  tags?: readonly string[]
  secretValue?: string | null
  secondarySecret?: string | null
  recoveryNotes?: string | null
}): PaymentGuardResult {
  const allEntries: [string, string][] = [
    ['label', fields.label ?? ''],
    ['serviceName', fields.serviceName ?? ''],
    ['loginIdentifier', fields.loginIdentifier ?? ''],
    ['url', fields.url ?? ''],
    ['notesNonSecret', fields.notesNonSecret ?? ''],
    ['tags', (fields.tags ?? []).join(' ')],
    ['secretValue', fields.secretValue ?? ''],
    ['secondarySecret', fields.secondarySecret ?? ''],
    ['recoveryNotes', fields.recoveryNotes ?? '']
  ]

  for (const [field, rawValue] of allEntries) {
    const value = normalizeGuardText(rawValue)
    if (!value.trim()) {
      continue
    }
    if (PAYMENT_KEYWORD_PATTERN.test(value)) {
      return {
        blocked: true,
        reason: 'payment_keyword',
        field,
        message:
          'Payment, banking, and crypto wallet credentials are not supported in Pelago Vault. Please store financial credentials in a dedicated password manager.'
      }
    }
    if (containsPaymentCardNumber(value)) {
      return {
        blocked: true,
        reason: 'payment_card_number',
        field,
        message:
          'Detected a bank or payment card number. Pelago Vault strictly excludes financial and payment credentials.'
      }
    }
  }

  for (const [field, value, strictProseFilter] of [
    ['secretValue', fields.secretValue ?? '', false],
    ['secondarySecret', fields.secondarySecret ?? '', false],
    ['recoveryNotes', fields.recoveryNotes ?? '', true],
    ['notesNonSecret', fields.notesNonSecret ?? '', true]
  ] as const) {
    if (value.trim() && looksLikeCryptoSeedPhrase(value, { strictProseFilter })) {
      return {
        blocked: true,
        reason: 'crypto_seed_phrase',
        field,
        message:
          'Detected a crypto wallet seed phrase or private key. Pelago Vault does not store cryptocurrency wallet secrets.'
      }
    }
  }

  return { blocked: false }
}
