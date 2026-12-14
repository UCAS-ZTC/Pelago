import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getTerminalOrcaFileOpenHint,
  getTerminalUrlOpenHint,
  getTerminalUrlOrcaBrowserHint
} from './terminal-link-open-hints'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('terminal link open hints Pelago copy', () => {
  it('uses Pelago wording on non-macOS and macOS platforms', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    expect(getTerminalOrcaFileOpenHint()).toBe('Click for actions or Ctrl+click to open in Pelago')
    expect(getTerminalUrlOpenHint({ openLinksInApp: false, modifierInverts: true })).toBe(
      'Click for actions, Ctrl+click to open, or Shift+Ctrl+click to open in Pelago'
    )
    expect(getTerminalUrlOrcaBrowserHint()).toBe('Shift+Ctrl+click to open in Pelago')

    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' })
    expect(getTerminalOrcaFileOpenHint(false)).toBe('⌘+click to open in Pelago')
    expect(getTerminalUrlOrcaBrowserHint()).toBe('⇧⌘+click to open in Pelago')
  })
})
