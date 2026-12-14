import { describe, expect, it } from 'vitest'
import { parseBotDeepLink } from '../../shared/bot-deep-link'
import { parsePluginInstallLink } from '../../shared/plugins/catalog/plugin-install-link'
import { parseBotShareId, parseSkillShareId } from '../../shared/skills/sharing/skill-share-link'
import { DeepLinkState } from './deep-link-state'
import { isRoutedOrcaDeepLink, normalizeDeepLinkScheme } from './open-routing/orca-deep-link-url'
import { PluginInstallLinkState } from './open-routing/skill-share-deep-link-state'

describe('pelago:// and orca:// deep-link routing', () => {
  it('normalizes only leading pelago:// schemes case-insensitively', () => {
    expect(normalizeDeepLinkScheme('pelago://bot/abc')).toBe('orca://bot/abc')
    expect(normalizeDeepLinkScheme('  PELAGO://skills/share/sk_1  ')).toBe(
      'orca://skills/share/sk_1'
    )
    expect(normalizeDeepLinkScheme('orca://bot/abc')).toBe('orca://bot/abc')
    expect(normalizeDeepLinkScheme('notpelago://bot/abc')).toBe('notpelago://bot/abc')
    expect(normalizeDeepLinkScheme('https://example.com/?next=pelago://bot/abc')).toBe(
      'https://example.com/?next=pelago://bot/abc'
    )
  })

  it('routes skill-share and plugin-install URLs under both pelago:// and orca://', () => {
    expect(isRoutedOrcaDeepLink('pelago://skills/share/share_123')).toBe(true)
    expect(isRoutedOrcaDeepLink('orca://skills/share/share_123')).toBe(true)
    expect(isRoutedOrcaDeepLink('pelago://plugins/acme.sample?catalog=community')).toBe(true)
    expect(isRoutedOrcaDeepLink('orca://plugins/acme.sample?catalog=community')).toBe(true)
    expect(isRoutedOrcaDeepLink('pelago://unknown/route')).toBe(false)
    expect(isRoutedOrcaDeepLink('https://example.com/skills/share/share_123')).toBe(false)
  })

  it('captures plugin install links under pelago:// and deduplicates against orca://', () => {
    let now = 1_000
    const pluginState = new PluginInstallLinkState(() => now)
    const published: string[] = []

    expect(
      pluginState.capture(['pelago://plugins/acme.sample?catalog=community'], (value) =>
        published.push(value)
      )
    ).toBe(true)
    expect(published).toEqual(['orca://plugins/acme.sample?catalog=community'])
    expect(pluginState.consume()).toBe('orca://plugins/acme.sample?catalog=community')

    // Equivalent orca:// link inside the repeat window is deduplicated.
    now += 500
    expect(
      pluginState.capture(['orca://plugins/acme.sample?catalog=community'], (value) =>
        published.push(value)
      )
    ).toBe(true)
    expect(published).toHaveLength(1)
    expect(pluginState.consume()).toBeNull()
  })

  it('accepts and captures all DeepLinkState kinds identically for pelago:// and orca://', () => {
    const state = new DeepLinkState(() => 10_000)
    const accessToken = 'a'.repeat(43)
    const connectorCode = 'b'.repeat(43)
    const pelagoLinks = [
      `pelago://bot/access-request?t=${accessToken}`,
      'pelago://bot/bot_1?conversation=slack:C123&botItem=7',
      `pelago://github/link?t=${connectorCode}`,
      'pelago://bots/share/bot_share_1',
      'pelago://skills/share/skill_share_1'
    ]

    for (const url of pelagoLinks) {
      expect(state.accepts(url)).toBe(true)
    }
    expect(state.accepts('pelago://unknown/path')).toBe(false)

    expect(state.capture(pelagoLinks)).toBe(true)
    expect(state.consumeAccessRequest()).toEqual({ token: accessToken })
    expect(parseBotShareId('pelago://bots/share/bot_share_1')).toBe('bot_share_1')
    expect(parseSkillShareId('pelago://skills/share/skill_share_1')).toBe('skill_share_1')
    expect(
      parsePluginInstallLink('pelago://plugins/acme.sample?catalog=community')?.pluginKey
    ).toBe('acme.sample')
    expect(parseBotDeepLink('pelago://bot/bot_1?botItem=7')?.botId).toBe('bot_1')
    expect(state.consumeBotLink()).toEqual({
      botId: 'bot_1',
      conversation: { source: 'slack', externalId: 'C123' },
      botItem: 7
    })
    expect(state.consumeConnectorLink()).toEqual({ source: 'github', token: connectorCode })
    expect(state.consumeBotShare()).toBe('bot_share_1')
    expect(state.consumeSkillShare()).toBe('skill_share_1')
  })
})
