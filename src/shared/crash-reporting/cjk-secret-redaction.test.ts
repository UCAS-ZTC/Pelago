import { describe, expect, it } from 'vitest'
import { containsSecretLike, redactSecretLike } from './crash-report-redaction'
import { redactString } from '../observability/redactor'

const synth = (...parts: string[]) => parts.join('')

describe('Chinese secret label detection & redaction', () => {
  const realSecretCases = [
    ['simplified password with fullwidth colon', synth('\u5bc6\u7801\uff1a', 'Abc123', '!@#')],
    ['simplified secret key with equals', synth('\u79d8\u94a5=', 'k9x8m7', '_p2q')],
    ['simplified passphrase with ascii colon', synth('\u53e3\u4ee4: ', 'Pass', '2026!x')],
    ['simplified key with shi', synth('\u5bc6\u94a5\u662f', 'Key99', '-abc')],
    ['simplified token with wei', synth('\u4ee4\u724c\u4e3a ', 'tok_', 'a1b2c3d4')],
    ['simplified access token', synth('\u8bbf\u95ee\u4ee4\u724c\uff1a', 'at-', '9f8e7d6c')],
    ['simplified auth code', synth('\u6388\u6743\u7801=', 'AUTH', '-9281x')],
    ['API key with space', synth('API \u5bc6\u94a5\uff1a', 'ak_9f8e', '7d6c5b')],
    ['traditional password', synth('\u5bc6\u78bc\uff1a', 'TrAd', '9876!z')],
    ['traditional key', synth('\u91d1\u9470=', 'key.', '88aa99bb')],
    ['traditional token', synth('\u6b0a\u6756\uff1a', 'tk_77', '8899aa')],
    ['6-digit verification code', synth('\u9a8c\u8bc1\u7801\uff1a', '482', '910')],
    ['4-digit verification code', synth('\u9a8c\u8bc1\u7801=', '90', '42')],
    ['8-digit traditional verification code', synth('\u9a57\u8b49\u78bc\uff1a', '1234', '5678')]
  ] as const

  it.each(realSecretCases)('detects and redacts %s across redaction and logs', (_label, text) => {
    expect(containsSecretLike(text)).toBe(true)
    const redacted = redactSecretLike(text)
    expect(redacted).not.toBe(text)
    expect(redacted).toContain('[redacted]')
    // Idempotent on second pass.
    expect(redactSecretLike(redacted)).toBe(redacted)
    // Structured log redactor also redacts the Chinese secret assignment.
    expect(redactString(text)).not.toBe(text)
  })

  const safeChineseCases = [
    '\u767b\u5f55\u9875\u51fa\u73b0\u5bc6\u7801\uff1a\u7531\u4e3b\u4eba\u4eb2\u81ea\u8f93\u5165',
    '\u5bc6\u7801\uff1a\u8bf7\u5230\u4fdd\u9669\u7bb1\u91cc\u53d6',
    '\u5bc6\u7801\u957f\u5ea6\uff1a8 \u4f4d\u4ee5\u4e0a',
    '\u5bc6\u94a5\uff1a\u89c1 1Password',
    '\u4ee4\u724c\uff1a<TOKEN>',
    '\u5bc6\u7801\uff1a******',
    'API \u5bc6\u94a5\uff1a\u5df2\u653e\u8fdb\u5bc6\u94a5\u5e93',
    // Too short (<6) or single character class (all letters or non-OTP digits).
    '\u5bc6\u7801\uff1aab12',
    '\u5bc6\u7801\uff1aabcdef',
    '\u5bc6\u7801\uff1a123456',
    '\u9a8c\u8bc1\u7801\uff1a123',
    '\u9a8c\u8bc1\u7801\uff1a123456789'
  ] as const

  it.each(safeChineseCases)('does not false-positive on safe phrase: %s', (text) => {
    expect(containsSecretLike(text)).toBe(false)
    expect(redactSecretLike(text)).toBe(text)
    expect(redactString(text)).toBe(text)
  })
})

it('does not take an English note about a password for a password', () => {
  for (const note of ['password: ask the owner', 'The token: see the vault page', 'secret = none']) {
    expect(containsSecretLike(note)).toBe(false)
  }
})
