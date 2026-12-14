// @vitest-environment happy-dom

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { AutomationsSettingsPane } from '../automations/AutomationsSettingsPane'
import { ShareSkillsSettingsPane } from '../skills/sharing/ShareSkillsSettingsPane'

vi.mock('@/components/orca-profiles/use-orca-profile-auth-status-refresh', () => ({
  useOrcaProfileAuthStatusRefresh: () => {}
}))

afterEach(() => {
  cleanup()
})

describe('classic rail sidebar toggles removed from workflow settings panes', () => {
  it('omits Show automations button from AutomationsSettingsPane', () => {
    render(
      <AutomationsSettingsPane
        settings={getDefaultSettings('/Users/test')}
        updateSettings={async () => {}}
      />
    )

    expect(screen.queryByRole('switch', { name: 'Show automations button' })).toBeNull()
    expect(screen.getByText('Open automations')).toBeTruthy()
  })

  it('omits Show Skills button from ShareSkillsSettingsPane while keeping agent publishing switch', () => {
    render(<ShareSkillsSettingsPane />)

    expect(screen.queryByRole('switch', { name: 'Show Skills button' })).toBeNull()
    expect(
      screen.getByRole('switch', {
        name: /Allow agents and the (Orca|Pelago) CLI to publish skill links/i
      })
    ).toBeTruthy()
  })
})
