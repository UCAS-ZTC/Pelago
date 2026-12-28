import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../i18n/main-i18n', () => ({ mainI18n: { language: 'zh-Hant' } }))

import {
  PELAGO_SETUP_LANGUAGE_ENV,
  passUiLanguageToWindowsSetup
} from './windows-update-setup-language'

const platform = process.platform

function setPlatform(value: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value })
}

beforeEach(() => vi.stubEnv(PELAGO_SETUP_LANGUAGE_ENV, undefined))
afterEach(() => {
  setPlatform(platform)
  vi.unstubAllEnvs()
})

describe('passUiLanguageToWindowsSetup', () => {
  it('gives the Windows installer the language the app shows', () => {
    setPlatform('win32')
    passUiLanguageToWindowsSetup()
    expect(process.env[PELAGO_SETUP_LANGUAGE_ENV]).toBe('zh-Hant')
    passUiLanguageToWindowsSetup('zh')
    expect(process.env[PELAGO_SETUP_LANGUAGE_ENV]).toBe('zh')
  })

  it('leaves other platforms alone', () => {
    setPlatform('linux')
    passUiLanguageToWindowsSetup('zh')
    expect(process.env[PELAGO_SETUP_LANGUAGE_ENV]).toBeUndefined()
  })
})
