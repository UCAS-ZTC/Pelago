import { describe, expect, it, vi } from 'vitest'

vi.mock('lucide-react-native', () => {
  const Icon = () => null
  return {
    Bell: Icon,
    Globe: Icon,
    Info: Icon,
    LifeBuoy: Icon,
    MessageSquare: Icon,
    Mic: Icon,
    Shield: Icon,
    SunMoon: Icon,
    Terminal: Icon,
    Wrench: Icon
  }
})

import { mobileSettingsMenuGroups } from './mobile-settings-menu-items'

describe('mobileSettingsMenuGroups', () => {
  it('points privacy policy and support links to UCAS-ZTC/Pelago with zero orca.dev or stablyai links', () => {
    const opened: string[] = []
    const groups = mobileSettingsMenuGroups({
      push: vi.fn(),
      openExternal: (url) => opened.push(url),
      t: (_key, fallback) => fallback
    })
    const helpGroup = groups[2]
    helpGroup.find((item) => item.id === 'privacyPolicy')?.onPress()
    helpGroup.find((item) => item.id === 'support')?.onPress()

    expect(opened).toEqual([
      'https://github.com/UCAS-ZTC/Pelago#privacy',
      'https://github.com/UCAS-ZTC/Pelago/issues'
    ])
    for (const url of opened) {
      expect(url).not.toContain('orca.dev')
      expect(url).not.toContain('stablyai')
    }
  })
})
