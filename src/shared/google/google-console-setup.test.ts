import { describe, expect, it } from 'vitest'
import { GOOGLE_PERSONAL_APP_LINKS, googleAppExportFileName } from './google-console-setup'

describe('Google console setup Pelago branding', () => {
  it('uses Pelago GitHub repository URLs and avoids invalid github.com authorizedDomain', () => {
    expect(GOOGLE_PERSONAL_APP_LINKS).toEqual({
      homePage: 'https://github.com/UCAS-ZTC/Pelago',
      privacyPolicy: 'https://github.com/UCAS-ZTC/Pelago/blob/main/README.md#privacy',
      authorizedDomain: ''
    })
  })

  it('formats exported team app file names with a .pelago.json suffix', () => {
    expect(googleAppExportFileName('my-project')).toBe('my-project-google-app.pelago.json')
    expect(googleAppExportFileName(undefined)).toBe('team-google-app.pelago.json')
  })
})
