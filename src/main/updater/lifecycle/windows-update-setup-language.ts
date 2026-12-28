import { mainI18n } from '../../i18n/main-i18n'

/** Read by PELAGO_CHOOSE_LANGUAGE in config/nsis/pelago-progress.nsh. */
export const PELAGO_SETUP_LANGUAGE_ENV = 'PELAGO_SETUP_LANGUAGE'

/** The installer inherits this environment, so an update speaks the language the app was showing. */
export function passUiLanguageToWindowsSetup(
  language: string | undefined = mainI18n.language
): void {
  if (process.platform === 'win32' && language) {
    process.env[PELAGO_SETUP_LANGUAGE_ENV] = language
  }
}
