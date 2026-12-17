// Non-payment credential guardrail for Pelago Shared Brain Credential Vault.
// Rejects bank/credit cards (Luhn), CVV/CVC, payment PINs, crypto private keys, and BIP-39 seed phrases.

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

const CARD_CANDIDATE_PATTERN = /(?<![\dA-Za-z])(?:\d[\s,./_-]{0,3}){12,18}\d(?![\dA-Za-z])/g
const CARD_BIN_PREFIX =
  /^(?:4\d|5[0-8]|2(?:2[2-9]|[3-6]\d|7[01]|720)|30[0-5]|3[46-9]|35|6011|62\d|63|64[4-9]|65|67|81)/

// Unconditional financial/wallet keywords; excludes bare dev terms like SSH/TLS/API "私钥"/"私鑰".
const STRICT_PAYMENT_KEYWORD_PATTERN =
  /(?:\b(?:cvv2?|cvc2?|(?:card|amex|credit|debit|security)\s*cid|cid\s*[:#]\s*\d{3,4}|iban|swift\s*code|routing\s*number|sort\s*code|credit\s*card|debit\s*card|bank\s*card|card\s*number|payment\s*pin|visa|mastercard|amex|unionpay|bip39|seed\s*phrase|recovery\s*phrase|mnemonic|hardware\s*wallet|ledger\s*(?:live|nano|wallet|seed)|metamask|trezor|phantom\s*wallet)\b|银行卡|信用卡|借记卡|储蓄卡|卡号|安全码|支付密码|交易密码|取款密码|网银密码|网银u盾|助记词|钱包私钥|以太坊私钥|比特币私钥|加密货币私钥|銀行卡|金融卡|卡號|安全碼|支付密碼|交易密碼|網銀密碼|助記詞|錢包私鑰|以太坊私鑰|比特幣私鑰)/i

// Consumer wallet brands blocked unless clearly an Alipay/WeChat Open Platform developer integration.
const CONSUMER_WALLET_BRAND_PATTERN = /(?:\b(?:alipay|wechat\s*pay)\b|支付宝|支付寶|微信支付)/i
const OPEN_PLATFORM_DEV_CONTEXT =
  /(?:开放平台|開放平台|公众平台|公眾平台|蚂蚁开放|螞蟻開放|小程序开发|小程序開發|沙箱|开发者|開發者|\b(?:open\s*platform|open\.alipay\.com|open\.weixin\.qq\.com|mp\.weixin\.qq\.com|openapi|app_?id|app_?secret|mch_?id|merchant\s*api|sandbox|developer\s*(?:portal|console|platform|app|api|key|secret)|alipay\s*sdk|wechat\s*(?:open|dev|sdk))\b)/i

const CRYPTO_EXTENDED_OR_EVM_KEY_PATTERN =
  /(?:\b[xtyz]prv[1-9A-HJ-NP-Za-km-z]{80,}\b|(?<![0-9a-fA-F])0x[0-9a-fA-F]{64}(?![0-9a-fA-F]))/
const CRYPTO_BARE_HEX64_PATTERN = /(?<![0-9a-fA-F])[0-9a-fA-F]{64}(?![0-9a-fA-F])/
const CRYPTO_WIF_CANDIDATE_PATTERN =
  /(?<![A-Za-z0-9_-])(?:5[HJK][1-9A-HJ-NP-Za-km-z]{49}|[KL][1-9A-HJ-NP-Za-km-z]{51})(?![A-Za-z0-9_-])/g
const CRYPTO_KEY_CONTEXT_PATTERN =
  /(?:\b(?:wallet|crypto|web3|evm|eth|ethereum|btc|bitcoin|tron|trx|solana|polygon|bnb|bsc|priv(?:ate)?\s*key|wif)\b|钱包|錢包|以太坊|比特币|比特幣|波场|波場|区块链|區塊鏈|加密货|加密貨)/i
const NON_CRYPTO_HASH_CONTEXT_PATTERN =
  /\b(?:sha-?256|checksum|digest|commit|hmac|fingerprint|app_?secret|client_?secret|ssh|rsa|tls|ssl|jwt|pem)\b/i

const SEED_LENGTHS = new Set([12, 15, 18, 21, 24])
const SINGLE_HAN_CHAR = /^\p{Script=Han}$/u
const BIP39_ING_WORDS = new Set([
  'bring', 'ceiling', 'evening', 'feeling', 'king', 'morning', 'nothing', 'opening',
  'painting', 'pudding', 'ring', 'sibling', 'sing', 'spring', 'sting', 'string',
  'swing', 'thing', 'wedding', 'wing', 'writing'
])
// Verified words guaranteed absent from the official 2048-word BIP-39 English wordlist.
const NON_BIP39_ENGLISH_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'your', 'our', 'his', 'her', 'its',
  'their', 'them', 'they', 'she', 'him', 'who', 'whom', 'whose', 'which', 'what', 'when',
  'where', 'why', 'how', 'into', 'onto', 'upon', 'through', 'during', 'without', 'within',
  'against', 'while', 'since', 'unless', 'though', 'than', 'here', 'there', 'some', 'many',
  'most', 'each', 'every', 'both', 'few', 'very', 'much', 'not', 'but', 'nor', 'yet', 'too',
  'are', 'was', 'were', 'been', 'has', 'had', 'does', 'did', 'would', 'could', 'should',
  'must', 'might', 'shall', 'cannot', 'dont', 'wont', 'cant', 'used', 'uses', 'made',
  'makes', 'needs', 'needed', 'wants', 'wanted', 'kept', 'keeps', 'sent', 'sends', 'got',
  'gets', 'sets', 'goes', 'went', 'gone', 'done', 'said', 'says', 'told', 'tells', 'asked',
  'asks', 'found', 'finds', 'given', 'gives', 'taken', 'takes', 'worked', 'works', 'called',
  'calls', 'stored', 'stores', 'saved', 'saves', 'shared', 'shares', 'rotate', 'rotated',
  'reset', 'resets', 'updated', 'updates', 'created', 'creates', 'deleted', 'deletes',
  'opened', 'opens', 'closed', 'closes', 'signed', 'signs', 'logged', 'copied', 'copies',
  'contact', 'contacts', 'login', 'logout', 'signin', 'signup', 'password', 'passwd',
  'secrets', 'apikey', 'tokens', 'oauth', 'okta', 'github', 'gitlab', 'google', 'gmail',
  'slack', 'notion', 'linear', 'discord', 'figma', 'vercel', 'stripe', 'aws', 'gcp', 'azure',
  'docker', 'staging', 'prod', 'dev', 'admin', 'admins', 'server', 'servers', 'portal',
  'console', 'panel', 'browser', 'chrome', 'safari', 'firefox', 'iphone', 'android', 'pixel',
  'macbook', 'windows', 'linux', 'yubikey', 'totp', 'sms', 'otp', 'mfa', 'sso', 'vpn', 'ssh',
  'tls', 'ssl', 'dns', 'cdn', 'api', 'sdk', 'cli', 'url', 'uri', 'http', 'https', 'imap',
  'smtp', 'ldap', 'saml', 'jwt', 'pem', 'rsa', 'ecdsa', 'webhook', 'sandbox', 'merchant',
  'appid', 'openid', 'wechat', 'weixin', 'alipay', 'backup', 'backups', 'recovery',
  'accounts', 'emails', 'phones', 'devices', 'keys', 'codes', 'notes', 'teams', 'users',
  'owners', 'members', 'guests', 'bots', 'apps', 'sites', 'pages', 'links', 'files',
  'folders', 'inside', 'outside', 'daily', 'weekly', 'monthly', 'yearly', 'primary',
  'default', 'spare', 'private', 'public', 'company', 'internal', 'external', 'support',
  'billing', 'sales', 'ops', 'devops', 'infra', 'desk', 'email', 'tickets', 'clients'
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
    const digits = match[0].replace(/[\s,./_-]+/g, '')
    if (digits.length >= 13 && digits.length <= 19 && CARD_BIN_PREFIX.test(digits)) {
      if (passesLuhn(digits)) {
        return true
      }
    }
  }
  return false
}

function containsBase58WifKey(normalized: string): boolean {
  for (const match of normalized.matchAll(CRYPTO_WIF_CANDIDATE_PATTERN)) {
    const token = match[0]
    if (/[1-9]/.test(token) && /[A-HJ-NP-Z]/.test(token) && /[a-km-z]/.test(token)) {
      return true
    }
  }
  return false
}

function isCandidateBip39Sequence(segment: string): boolean {
  const trimmed = segment.trim().replace(/^[a-z\u4e00-\u9fff\s]{1,24}[:：]\s*/iu, '')
  if (!trimmed) {
    return false
  }
  // Strip optional numbered prefixes ("1. word", "2) word", "3: word") before tokenizing.
  const stripped = trimmed.replace(/(?:^|[\s,，、;|])\d{1,2}[.):：-]\s*/g, ' ').trim()
  if (!stripped) {
    return false
  }
  // Reject natural prose sentences with internal sentence breaks or trailing period.
  if (/[.!?。！？]$/.test(stripped) || /[a-z][.!?]\s+[a-z]/i.test(stripped)) {
    return false
  }
  const tokens = stripped.split(/[\s,，、;|]+/).filter(Boolean)
  if (!SEED_LENGTHS.has(tokens.length)) {
    return false
  }
  // Chinese BIP-39: 12/15/18/21/24 space/comma/number-separated single Han ideographs.
  if (tokens.every((tok) => SINGLE_HAN_CHAR.test(tok))) {
    return true
  }
  // Sentence-cased English ("Main account for ...") is prose unless ALL-CAPS or numbered.
  const isNumbered = /(?:^|[\s,;|])1[.):-]\s*/.test(trimmed)
  const isSentenceCase =
    !isNumbered &&
    /^[A-Z][a-z]+$/.test(tokens[0]!) &&
    tokens.slice(1).every((tok) => /^[a-z]+$/.test(tok))
  if (isSentenceCase) {
    return false
  }
  for (const rawTok of tokens) {
    const lower = rawTok.toLowerCase()
    if (!/^[a-z]{3,8}$/.test(lower)) {
      return false
    }
    if (NON_BIP39_ENGLISH_WORDS.has(lower)) {
      return false
    }
    if (lower.endsWith('ing') && !BIP39_ING_WORDS.has(lower)) {
      return false
    }
  }
  return true
}

export function looksLikeCryptoSeedPhrase(
  text: string,
  options: { strictProseFilter?: boolean; hasCryptoContext?: boolean } = {}
): boolean {
  const normalized = normalizeGuardText(text)
  if (CRYPTO_EXTENDED_OR_EVM_KEY_PATTERN.test(normalized) || containsBase58WifKey(normalized)) {
    return true
  }
  const cryptoCtx =
    (options.hasCryptoContext === true || CRYPTO_KEY_CONTEXT_PATTERN.test(normalized)) &&
    !NON_CRYPTO_HASH_CONTEXT_PATTERN.test(normalized)
  if (cryptoCtx && CRYPTO_BARE_HEX64_PATTERN.test(normalized)) {
    return true
  }
  if (isCandidateBip39Sequence(normalized)) {
    return true
  }
  const lines = normalized.split(/\r?\n/)
  if (lines.length > 1 && lines.some((line) => isCandidateBip39Sequence(line))) {
    return true
  }
  return false
}

export function detectForbiddenPaymentCredential(fields: {
  category?: PelagoVaultCategory | null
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
  const combinedNormalized = normalizeGuardText(allEntries.map(([, val]) => val).join('\n'))
  const isOpenPlatformDev = OPEN_PLATFORM_DEV_CONTEXT.test(combinedNormalized)
  const hasCryptoContext =
    CRYPTO_KEY_CONTEXT_PATTERN.test(combinedNormalized) &&
    !NON_CRYPTO_HASH_CONTEXT_PATTERN.test(combinedNormalized)

  for (const [field, rawValue] of allEntries) {
    const value = normalizeGuardText(rawValue)
    if (!value.trim()) {
      continue
    }
    if (
      STRICT_PAYMENT_KEYWORD_PATTERN.test(value) ||
      (!isOpenPlatformDev && CONSUMER_WALLET_BRAND_PATTERN.test(value))
    ) {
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

  for (const [field, value] of [
    ['secretValue', fields.secretValue ?? ''],
    ['secondarySecret', fields.secondarySecret ?? ''],
    ['recoveryNotes', fields.recoveryNotes ?? ''],
    ['notesNonSecret', fields.notesNonSecret ?? '']
  ] as const) {
    if (value.trim() && looksLikeCryptoSeedPhrase(value, { hasCryptoContext })) {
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
