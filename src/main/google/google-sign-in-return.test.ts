import { describe, expect, it } from 'vitest'
import {
  GOOGLE_RETURN_HOLD,
  GOOGLE_RETURN_PAGES,
  googleFailedReturnPage,
  readGoogleCallback
} from './google-sign-in-return'

describe('Google sign-in return pages and validation copy', () => {
  it('uses Pelago branding in loopback hold and outcome pages', () => {
    expect(GOOGLE_RETURN_HOLD.received).toContain('<title>Pelago</title>')
    expect(GOOGLE_RETURN_HOLD.pending).toContain('Return to Pelago to finish.')
    expect(GOOGLE_RETURN_PAGES.signedIn).toContain('You can close this tab and return to Pelago.')
    expect(GOOGLE_RETURN_PAGES.cancelled).toContain(
      'Pelago stopped waiting for this sign-in. Return to Pelago to sign in again.'
    )
    expect(googleFailedReturnPage(null, 'unknown')).toContain('Return to Pelago and try again.')
  })

  it('uses Pelago copy when rejecting a mismatched callback URL', () => {
    const expectation = {
      state: 'expected-state',
      redirectUri: 'http://127.0.0.1:4567/google/callback',
      expiresAt: Date.now() + 60_000
    }
    expect(() =>
      readGoogleCallback(
        new URL('http://127.0.0.1:4567/google/callback?state=wrong&code=abc'),
        expectation
      )
    ).toThrow(
      "That address isn't from the Google sign-in Pelago just started on this computer. Start again in Pelago."
    )
  })
})
