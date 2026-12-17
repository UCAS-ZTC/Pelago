import { describe, expect, it } from 'vitest'
import {
  containsPaymentCardNumber,
  detectForbiddenPaymentCredential,
  looksLikeCryptoSeedPhrase
} from './pelago-credential-vault-guard'

describe('pelago-credential-vault-guard (non-payment boundary)', () => {
  it('allows normal Google, email, social media, and developer credentials', () => {
    expect(
      detectForbiddenPaymentCredential({
        label: 'Work Gmail',
        serviceName: 'Google',
        loginIdentifier: 'founder@example.com',
        url: 'https://mail.google.com',
        notesNonSecret: 'Uses App Password for IMAP sync',
        secretValue: 'abcd-efgh-ijkl-mnop'
      })
    ).toEqual({ blocked: false })

    expect(
      detectForbiddenPaymentCredential({
        label: 'Xiaohongshu Main Account',
        serviceName: '小红书',
        loginIdentifier: '13800138000',
        notesNonSecret: '主运营号，登录需手机验证码'
      })
    ).toEqual({ blocked: false })

    // Regression M5: ?cid= in URLs and normal English recovery/non-secret sentences must NOT false-positive
    expect(
      detectForbiddenPaymentCredential({
        label: 'Google Ads Console',
        serviceName: 'Google',
        loginIdentifier: 'ads@example.com',
        url: 'https://ads.google.com/aw/overview?cid=1234567890',
        notesNonSecret:
          'Main account for team marketing work across our social media accounts daily',
        recoveryNotes:
          'backup authenticator installed on my spare pixel phone kept inside desk drawer'
      })
    ).toEqual({ blocked: false })
  })

  it('blocks Luhn-valid payment card numbers across fields including NFKC & varied separators', () => {
    // Construct synthetic Luhn-valid Visa test number dynamically
    const syntheticCard = ['4111', '1111', '1111', '1111'].join('-')
    expect(containsPaymentCardNumber(syntheticCard)).toBe(true)
    expect(containsPaymentCardNumber(['4111', '1111', '1111', '1111'].join(' . '))).toBe(true)
    // Full-width NFKC digits
    expect(containsPaymentCardNumber('４１１１　１１１１　１１１１　１１１１')).toBe(true)
    const result = detectForbiddenPaymentCredential({
      label: 'My Account',
      serviceName: 'Service',
      loginIdentifier: 'user',
      secretValue: syntheticCard
    })
    expect(result.blocked).toBe(true)
    if (result.blocked) {
      expect(result.reason).toBe('payment_card_number')
    }
  })

  it('blocks payment keywords such as CVV, bank card, Alipay, MetaMask, and payment PIN', () => {
    for (const bad of [
      { label: '招商银行卡', serviceName: 'CMB', loginIdentifier: 'u' },
      { label: 'Note', serviceName: 'App', loginIdentifier: 'u', notesNonSecret: 'CVV: 123' },
      { label: '支付宝账号', serviceName: 'Alipay', loginIdentifier: 'u' },
      { label: '微信支付密码', serviceName: 'WeChat', loginIdentifier: 'u' },
      { label: 'MetaMask Vault', serviceName: 'Crypto', loginIdentifier: 'u' },
      {
        label: 'Amex Note',
        serviceName: 'Card',
        loginIdentifier: 'u',
        notesNonSecret: 'card cid 1234'
      }
    ]) {
      const result = detectForbiddenPaymentCredential(bad)
      expect(result.blocked).toBe(true)
    }
  })

  it('blocks 12/15/24-word crypto wallet seed phrases (including numbered/uppercase) and private keys', () => {
    const seed12 =
      'abandon ability able about above absent absorb abstract absurd abuse access accident'
    const numberedUpperSeed =
      '1. ABANDON 2. ABILITY 3. ABLE 4. ABOUT 5. ABOVE 6. ABSENT 7. ABSORB 8. ABSTRACT 9. ABSURD 10. ABUSE 11. ACCESS 12. ACCIDENT'
    const syntheticEvmKey = `0x${'ab'.repeat(32)}`
    expect(looksLikeCryptoSeedPhrase(seed12)).toBe(true)
    expect(looksLikeCryptoSeedPhrase(numberedUpperSeed)).toBe(true)
    expect(looksLikeCryptoSeedPhrase(syntheticEvmKey)).toBe(true)
    for (const payload of [
      { recoveryNotes: seed12 },
      { notesNonSecret: numberedUpperSeed },
      { secretValue: syntheticEvmKey }
    ]) {
      const result = detectForbiddenPaymentCredential({
        label: 'Backup Note',
        serviceName: 'Notes',
        loginIdentifier: 'owner',
        ...payload
      })
      expect(result.blocked).toBe(true)
      if (result.blocked) {
        expect(result.reason).toBe('crypto_seed_phrase')
      }
    }
  })

  it('stops false positives on dev private keys, Alipay/WeChat Open Platform dev creds, and normal 12-word English sentences (P2-46)', () => {
    // 1. Developer SSH / TLS / RSA 私钥 / 私鑰 must NOT be blocked
    expect(
      detectForbiddenPaymentCredential({
        category: 'dev_service',
        label: '生产服务器 SSH 私钥',
        serviceName: 'AWS EC2',
        loginIdentifier: 'ubuntu',
        notesNonSecret: '用于发布部署的 TLS 私鑰 备份'
      })
    ).toEqual({ blocked: false })

    // 2. Alipay / WeChat Open Platform developer credentials must NOT be blocked
    expect(
      detectForbiddenPaymentCredential({
        category: 'dev_service',
        label: '支付宝开放平台 AppSecret',
        serviceName: 'Alipay Open Platform',
        loginIdentifier: 'app_20260001',
        url: 'https://open.alipay.com/dev/workspace',
        notesNonSecret: '沙箱回调验签凭据',
        secretValue: ['dev', 'secret', '99887766'].join('_')
      })
    ).toEqual({ blocked: false })

    expect(
      detectForbiddenPaymentCredential({
        category: 'dev_service',
        label: '微信开放平台小程序开发密钥',
        serviceName: 'WeChat Open Platform',
        loginIdentifier: 'wx1234567890',
        url: 'https://open.weixin.qq.com',
        secretValue: ['wx', 'appsecret', '11223344'].join('_')
      })
    ).toEqual({ blocked: false })

    // Still blocks real payment password even if open platform is mentioned!
    expect(
      detectForbiddenPaymentCredential({
        label: '支付宝开放平台 支付密码',
        serviceName: 'Alipay Open Platform',
        loginIdentifier: 'u'
      }).blocked
    ).toBe(true)

    // 3. Normal 12-word English sentences must NOT false-positive as crypto seed phrases (even in secretValue / recoveryNotes)
    const normal12a =
      'please reset account access through company okta portal before contacting support desk'
    const normal12b =
      'Always rotate service keys quarterly after deploying major production release builds here.'
    const normal12c =
      'contact staging server admin whenever oauth tokens expire during weekly deploy checks'
    expect(looksLikeCryptoSeedPhrase(normal12a)).toBe(false)
    expect(looksLikeCryptoSeedPhrase(normal12b)).toBe(false)
    expect(looksLikeCryptoSeedPhrase(normal12c)).toBe(false)
    expect(
      detectForbiddenPaymentCredential({
        label: 'Internal Portal',
        serviceName: 'Okta',
        loginIdentifier: 'ops@acme.io',
        secretValue: normal12a,
        recoveryNotes: normal12c,
        notesNonSecret: normal12b
      })
    ).toEqual({ blocked: false })
  })

  it('catches comma-separated Luhn cards, Chinese BIP-39 seeds, contextual 64-hex private keys, and Base58 WIF keys (P2-46)', () => {
    // Comma-separated Luhn card
    const commaCard = ['4111', '1111', '1111', '1111'].join(',')
    expect(containsPaymentCardNumber(commaCard)).toBe(true)
    expect(
      detectForbiddenPaymentCredential({ label: 'Note', secretValue: commaCard }).blocked
    ).toBe(true)

    // Chinese BIP-39 12 single Han characters
    const zhSeed = ['的', '一', '是', '了', '我', '不', '人', '在', '他', '有', '这', '个'].join(' ')
    expect(looksLikeCryptoSeedPhrase(zhSeed)).toBe(true)
    expect(
      detectForbiddenPaymentCredential({ label: 'Backup', recoveryNotes: zhSeed }).blocked
    ).toBe(true)

    // Contextual raw 64-hex crypto private key vs normal SHA-256 commit digest
    const syntheticHex64 = ['a1b2c3d4', 'e5f60718', '293a4b5c', '6d7e8f90'].join('').repeat(2)
    expect(
      detectForbiddenPaymentCredential({
        label: 'Ethereum Wallet',
        serviceName: 'ETH',
        loginIdentifier: 'addr',
        secretValue: syntheticHex64
      }).blocked
    ).toBe(true)
    expect(
      detectForbiddenPaymentCredential({
        label: 'Release Build',
        serviceName: 'GitHub',
        loginIdentifier: 'ci',
        notesNonSecret: `sha256 checksum ${syntheticHex64}`
      })
    ).toEqual({ blocked: false })

    // Synthetic Base58 WIF private key (51 chars starting with 5H/5J/5K or 52 chars starting with K/L)
    const syntheticWif51 = ['5K', 'y2aBcD3eFgH4jKmN5pQrS6tUvW7xYzA8bCdE9fGhJ2kMnP3qR'].join('')
    const syntheticWif52 = ['Kw', 'DiBf89QgGbjEhKnhXJuH7LrciVrZi3qYjgd9M7rFU73sVHnoWn'].join('')
    expect(looksLikeCryptoSeedPhrase(syntheticWif51)).toBe(true)
    expect(looksLikeCryptoSeedPhrase(syntheticWif52)).toBe(true)
    expect(
      detectForbiddenPaymentCredential({ label: 'Key', secretValue: syntheticWif52 }).blocked
    ).toBe(true)
  })
})
