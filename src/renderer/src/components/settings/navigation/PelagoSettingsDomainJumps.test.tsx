// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { translate } from '@/i18n/i18n'
import {
  getMatchingPelagoDomainJumps,
  PelagoSettingsSidebarDomainFooter
} from './PelagoSettingsDomainJumps'

afterEach(() => {
  cleanup()
})

describe('getMatchingPelagoDomainJumps cloud quarantine', () => {
  it('excludes jump-hub-plugins and cloud sharing skill keywords when cloudCompatEnabled is false', () => {
    expect(getMatchingPelagoDomainJumps('plugins', false, translate, false)).toEqual([])
    expect(getMatchingPelagoDomainJumps('extension', false, translate, false)).toEqual([])
    expect(getMatchingPelagoDomainJumps('share skills', false, translate, false)).toEqual([])
    expect(getMatchingPelagoDomainJumps('shared links', false, translate, false)).toEqual([])

    const localSkillMatches = getMatchingPelagoDomainJumps('skills', false, translate, false)
    expect(localSkillMatches.map((entry) => entry.id)).toContain('jump-hub-skills')

    const localArtifactMatches = getMatchingPelagoDomainJumps('artifacts', false, translate, false)
    expect(localArtifactMatches.map((entry) => entry.id)).toContain('jump-code-artifacts')
  })

  it('defaults cloudCompatEnabled to false when omitted', () => {
    expect(getMatchingPelagoDomainJumps('plugins', false, translate)).toEqual([])
    expect(getMatchingPelagoDomainJumps('share skills', false, translate)).toEqual([])
  })

  it('includes jump-hub-plugins and cloud sharing keywords when cloudCompatEnabled is true', () => {
    const pluginMatches = getMatchingPelagoDomainJumps('plugins', false, translate, true)
    expect(pluginMatches.map((entry) => entry.id)).toContain('jump-hub-plugins')

    const shareSkillsMatches = getMatchingPelagoDomainJumps('share skills', false, translate, true)
    expect(shareSkillsMatches.map((entry) => entry.id)).toContain('jump-hub-skills')

    const sharedLinksMatches = getMatchingPelagoDomainJumps('shared links', false, translate, true)
    expect(sharedLinksMatches.map((entry) => entry.id)).toContain('jump-hub-skills')
  })
})

describe('PelagoSettingsSidebarDomainFooter copy', () => {
  it('uses standalone copy without mentioning Plugins when cloudCompatEnabled is false', () => {
    render(<PelagoSettingsSidebarDomainFooter cloudCompatEnabled={false} />)
    expect(screen.getByText('Bots, MCP & Skills moved to workspaces')).toBeTruthy()
    expect(screen.queryByText(/Plugins/i)).toBeNull()
  })

  it('includes Plugins in footer copy when cloudCompatEnabled is true', () => {
    render(<PelagoSettingsSidebarDomainFooter cloudCompatEnabled={true} />)
    expect(screen.getByText('Bots, MCP, Skills & Plugins moved to workspaces')).toBeTruthy()
  })
})
