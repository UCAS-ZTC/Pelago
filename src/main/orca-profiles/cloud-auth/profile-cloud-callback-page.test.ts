import { describe, expect, it } from 'vitest'
import {
  orcaCallbackReceivedPage,
  orcaCallbackSuccessPage,
  orcaCloudCallbackOutcome
} from './profile-cloud-callback-page'

describe('Pelago loopback callback pages', () => {
  it('renders Pelago as the initial page title', () => {
    const html = orcaCallbackReceivedPage()
    expect(html).toContain('<title>Pelago</title>')
    expect(html).toContain('Finishing sign-in…')
  })

  it('prompts the user to return to Pelago in the default success page', () => {
    const html = orcaCallbackSuccessPage('Signed in to GitHub')
    expect(html).toContain('<title>Signed in to GitHub</title>')
    expect(html).toContain('You can close this tab and return to Pelago.')
  })

  it('renders Pelago branding for connected, cancelled and failed cloud outcomes', () => {
    const connected = orcaCloudCallbackOutcome({ status: 'connected' })
    expect(connected).toContain('Signed in to Pelago')
    expect(connected).toContain('You can close this tab and return to Pelago.')

    const cancelled = orcaCloudCallbackOutcome({ status: 'cancelled' })
    expect(cancelled).toContain('Pelago sign-in was cancelled')
    expect(cancelled).toContain(
      'Pelago stopped waiting for this sign-in. Return to Pelago to sign in again.'
    )

    const failed = orcaCloudCallbackOutcome({ status: 'failed', error: 'bad_state' })
    expect(failed).toContain('Pelago could not finish signing in')
    expect(failed).toContain('Return to Pelago and try again. (bad_state)')
  })
})
