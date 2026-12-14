import { describe, expect, it } from 'vitest'
import {
  formatByteCount,
  formatLoadFailureDescription,
  formatPermissionNotice,
  formatPopupNotice
} from './browser-notices'

const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB

describe('formatByteCount', () => {
  it('carries rounding into the next unit and precision', () => {
    expect(formatByteCount(10 * KB - 1)).toBe('10 KB')
    expect(formatByteCount(MB - 1)).toBe('1.0 MB')
    expect(formatByteCount(GB - 100 * KB)).toBe('1.0 GB')
    expect(formatByteCount(1024 * GB - 100 * MB)).toBe('1.0 TB')
  })

  it('keeps sizes that round below 1024 in their unit', () => {
    expect(formatByteCount(1023 * KB)).toBe('1023 KB')
    expect(formatByteCount(1023.4 * MB)).toBe('1023 MB')
    expect(formatByteCount(1536)).toBe('1.5 KB')
    expect(formatByteCount(9.9 * KB)).toBe('9.9 KB')
    expect(formatByteCount(8 * MB)).toBe('8.0 MB')
    expect(formatByteCount(512)).toBe('512 B')
  })
})

describe('Pelago browser notices copy', () => {
  it('uses Pelago branding for permission, popup, and certificate failure notices', () => {
    expect(
      formatPermissionNotice({
        browserPageId: 'p1',
        origin: 'https://example.com',
        permission: 'openExternal'
      })
    ).toBe(
      'https://example.com asked for permission to open a link outside Pelago, and Pelago denied it.'
    )

    expect(
      formatPopupNotice({
        browserPageId: 'p1',
        origin: 'https://example.com',
        action: 'blocked'
      })
    ).toBe('https://example.com tried to open a popup Pelago does not support here.')

    const identityT = (_key: string, fallback: string, options?: { value0?: string }) =>
      fallback.replace('{{value0}}', options?.value0 ?? '')
    expect(
      formatLoadFailureDescription(
        {
          code: -202,
          description: 'ERR_CERT_AUTHORITY_INVALID',
          validatedUrl: 'https://self.local'
        },
        { kind: 'other', host: 'self.local', recovery: null, errorName: null },
        false,
        identityT as never
      )
    ).toBe("Pelago doesn't trust the authority that issued the certificate for self.local.")
  })
})
