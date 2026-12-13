import { describe, expect, it } from 'vitest'
import {
  MAX_BATCH_API_KEYS_INPUT_CHARS,
  classifyPastedKeyText,
  parseBatchApiKeys,
  scrubSubmittedSecrets
} from './model-fabric-batch-keys'

describe('parseBatchApiKeys', () => {
  it('returns empty keys for blank or whitespace-only input', () => {
    expect(parseBatchApiKeys('')).toEqual({
      keys: [],
      duplicateCount: 0,
      overLimit: false,
      tooLarge: false,
      maxKeys: 32,
      invalidLine: null
    })
    expect(parseBatchApiKeys('  \r\n\t\n  ')).toEqual({
      keys: [],
      duplicateCount: 0,
      overLimit: false,
      tooLarge: false,
      maxKeys: 32,
      invalidLine: null
    })
  })

  it('parses CRLF and LF multi-line keys, trims whitespace, and deduplicates exact matches', () => {
    const result = parseBatchApiKeys(
      '  sk-alpha-1111  \r\n\nsk-beta-2222\r\nsk-alpha-1111\nsk-gamma-3333\n'
    )
    expect(result).toEqual({
      keys: ['sk-alpha-1111', 'sk-beta-2222', 'sk-gamma-3333'],
      duplicateCount: 1,
      overLimit: false,
      tooLarge: false,
      maxKeys: 32,
      invalidLine: null
    })
  })

  it('reports the exact 1-based line number for invalid keys', () => {
    const result = parseBatchApiKeys('sk-valid-1111\n\nsk-bad key\nsk-valid-2222')
    expect(result.invalidLine).toEqual({
      line: 3,
      error: 'API key cannot contain whitespace.'
    })
  })

  it('stops scanning early when unique parsed keys exceed capacity or raw payload is oversized', () => {
    const result = parseBatchApiKeys('sk-key-1111\nsk-key-2222\nsk-key-3333', 2)
    expect(result.keys).toHaveLength(2)
    expect(result.overLimit).toBe(true)
    expect(result.tooLarge).toBe(false)
    expect(result.maxKeys).toBe(2)
    expect(result.invalidLine).toBeNull()

    const huge = 'sk-a\n'.repeat(Math.ceil((MAX_BATCH_API_KEYS_INPUT_CHARS + 100) / 5))
    const oversized = parseBatchApiKeys(huge)
    expect(oversized.tooLarge).toBe(true)
    expect(oversized.overLimit).toBe(true)
    expect(oversized.keys).toEqual([])
  })

  it('keeps single-key pastes with trailing newlines in masked single-key mode and scrubs secrets from errors', () => {
    expect(classifyPastedKeyText('sk-single-secret-1234\r\n')).toEqual({
      mode: 'single',
      text: 'sk-single-secret-1234',
      truncated: false
    })
    expect(classifyPastedKeyText('sk-one-1111\nsk-two-2222\n')).toEqual({
      mode: 'batch',
      text: 'sk-one-1111\nsk-two-2222\n',
      truncated: false
    })
    expect(
      scrubSubmittedSecrets('Failed for https://user:pw@example.com with sk-secret-9999', [
        'sk-secret-9999'
      ])
    ).not.toContain('sk-secret-9999')
  })
})
