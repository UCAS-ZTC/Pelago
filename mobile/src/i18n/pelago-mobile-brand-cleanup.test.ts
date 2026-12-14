import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mobileMcpSourceLabel } from '../session/native-chat/mcp/mobile-native-chat-mcp-server-copy'
import {
  GITHUB_CONNECTION_CHANGED,
  GITHUB_DESKTOP_UPDATE_REQUIRED,
  GITHUB_TARGET_CHECK_TIMED_OUT
} from '../source-control/review/github-operations/github-target-invocation'
import {
  mobileConnectionPathAccessibilityLabel,
  mobileConnectionPathLabel
} from '../transport/connection/mobile-connection-path-label'

const identityTranslate = (_key: string, fallback?: string) => fallback ?? _key

describe('Pelago mobile brand copy & locale placeholder cleanup', () => {
  it('uses Pelago branding across connection path, MCP source, and GitHub target labels', () => {
    expect(mobileConnectionPathLabel('relay', identityTranslate as never)).toBe('Pelago Relay')
    expect(mobileConnectionPathAccessibilityLabel('relay', identityTranslate as never)).toBe(
      'Pelago Relay'
    )
    expect(mobileMcpSourceLabel('orca', identityTranslate as never)).toBe('Pelago')
    expect(GITHUB_CONNECTION_CHANGED).toContain('Pelago')
    expect(GITHUB_TARGET_CHECK_TIMED_OUT).toContain('Pelago')
    expect(GITHUB_DESKTOP_UPDATE_REQUIRED).toContain('Pelago')
  })

  it('uses pelago:// placeholders in mobile en/zh/zh-Hant locale files', () => {
    for (const locale of ['en', 'zh', 'zh-Hant']) {
      const raw = readFileSync(
        resolve(import.meta.dirname, `locales/${locale}.json`),
        'utf8'
      )
      expect(raw).not.toContain('https://app.orca.dev/bots/share/')
      expect(raw).not.toContain('"orca://pair?code=...')
      expect(raw).toContain('pelago://pair?code=...')
      expect(raw).toContain('pelago://bots/share/')
    }
  })
})
