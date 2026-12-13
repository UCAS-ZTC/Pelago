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
})
