import { describe, expect, it } from 'vitest'
import type { GoogleDefaultRead } from '../google/google-bot-accounts'
import type { GoogleAccountView } from '../google/google-connect-types'
import { botConnectorServices, formatBotConnectors } from './bot-connectors-view'

const account = (email: string): GoogleAccountView => ({
  email,
  status: 'connected',
  services: [{ service: 'gmail', state: 'ready' }],
  connectedAt: 0
})

function googleRow(
  googleAccounts?: string[],
  hostEmails = ['Me@Work.com', 'me@gmail.com'],
  googleDefault: GoogleDefaultRead = { email: 'me@work.com' }
) {
  const services = botConnectorServices(
    { slack: null, linear: null, github: null, google: true, googleAccounts },
    {
      gh: 'signed-in',
      linear: false,
      google: hostEmails.map(account),
      googleApp: true,
      googleDefault
    }
  )
  return services.find((service) => service.source === 'google')
}
const googleDetail = (googleAccounts?: string[]) => googleRow(googleAccounts)?.detail

describe('orca bot connectors, Google', () => {
  it('lists only the accounts the bot may use, with its own default', () => {
    expect(googleDetail(['me@gmail.com'])).toBe('me@gmail.com (default): Gmail ready')
    // The host's email case doesn't hide which is the default.
    expect(googleDetail()).toBe('Me@Work.com (default): Gmail ready; me@gmail.com: Gmail ready')
  })

  it('says none of its accounts is here, not that nobody is signed in', () => {
    expect(googleRow(['gone@x.com'])?.gap).toContain(
      'None of the Google accounts on this computer is chosen for you'
    )
  })

  it('marks no default when the computer’s is unreadable and several are chosen', () => {
    const detail = googleRow(['me@work.com', 'me@gmail.com'], undefined, {
      unreadable: 'Keychain denied.'
    })?.detail
    expect(detail).toBe('Me@Work.com: Gmail ready; me@gmail.com: Gmail ready')
  })

  it('clearly distinguishes GitHub CLI access from webhook/event wake and uses pelago CLI hints', () => {
    const services = botConnectorServices(
      { slack: null, linear: null, github: null, google: false },
      { gh: 'signed-in', linear: false, google: [], googleApp: false }
    )
    const rendered = formatBotConnectors({ bot: 'Ops', services, workspaces: [] })
    expect(rendered).toContain('GitHub CLI access (active commands): `gh`, as your owner. Signed in.')
    expect(rendered).toContain('GitHub webhook/event wake (automatic triggers — requires webhook/event rule): Not configured.')
    expect(rendered).toContain('`pelago bot connectors --offer github`')
    expect(rendered).toContain('`pelago event rules list`')
    expect(rendered).toContain('`pelago linear`')
    expect(rendered).toContain('`pelago slack`')
    expect(rendered).not.toContain('orca ')

    const wakingServices = botConnectorServices(
      { slack: null, linear: null, github: { repos: [] } as never, google: false },
      { gh: 'signed-in', linear: true }
    )
    const wakingText = formatBotConnectors({ bot: 'Ops', services: wakingServices, workspaces: [] })
    expect(wakingText).toContain('GitHub webhook/event wake (automatic triggers): Connected — Pelago wakes Ops')
  })
})
