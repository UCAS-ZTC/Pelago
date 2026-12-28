// During an update the user must see one window, in their language, and every error message.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PELAGO_SETUP_LANGUAGE_ENV } from '../../../src/main/updater/lifecycle/windows-update-setup-language'

const nsisDir = resolve(import.meta.dirname, '../../nsis')

function read(filename: string): string {
  return readFileSync(resolve(nsisDir, filename), 'utf8').replaceAll('\r\n', '\n')
}

function macro(source: string, name: string): string {
  const start = source.indexOf(`!macro ${name}\n`)
  expect(start, name).toBeGreaterThan(-1)
  return source.slice(start, source.indexOf('!macroend', start))
}

/** Every text must be present, each one after the one before it. */
function expectInOrder(source: string, texts: string[]): void {
  let from = 0
  for (const text of texts) {
    const at = source.indexOf(text, from)
    expect(at, text).toBeGreaterThan(-1)
    from = at + text.length
  }
}

describe('Pelago installer windows', () => {
  const progressNsh = read('pelago-progress.nsh')
  const rollbackNsh = read('pelago-upgrade-rollback.nsh')
  const setupCs = read('PelagoSetup.cs')

  it('hides the NSIS window behind the Pelago one, and shows it again when that one cannot start', () => {
    const banner = macro(progressNsh, 'customInstallBanner')
    expectInOrder(banner, [
      'PELAGO_NSIS_WINDOW_OPACITY 0',
      'Exec \'"$PLUGINSDIR\\PelagoSetup.exe" $1 "${VERSION}" $0 $pelagoLanguage $HWNDPARENT\'',
      'IfErrors pelagoFallback',
      'pelagoFallback:',
      'PELAGO_NSIS_WINDOW_OPACITY 255',
      'pelagoReady:'
    ])
    // Hiding it before our window is up would let that window open behind other programs.
    expect(banner).not.toMatch(/^\s*HideWindow/m)
    expect(setupCs).toContain('if (args.Length != 5) return;')
    expectInOrder(setupCs, ['void RefreshStatus()', 'HideNsisWindow();', 'RaiseInstallerDialog();'])
  })

  it('brings the NSIS window back when the Pelago window fails half-way', () => {
    expectInOrder(setupCs, [
      'replacesNsisWindow = true;',
      'Application.Run(form);',
      'finished = form.leaving;',
      'finally',
      'if (replacesNsisWindow && !finished)',
      'ShowWindowAsync(nsisWindow, SW_SHOW);'
    ])
  })

  it('keeps questions and errors on top of other windows', () => {
    expectInOrder(setupCs, ['void RaiseInstallerDialog()', 'SetWindowPos(hwnd, HWND_TOPMOST'])
    const boxes = rollbackNsh.split('\n').filter((line) => /^\s*MessageBox\b/.test(line))
    expect(boxes).toHaveLength(4)
    for (const box of boxes) {
      expect(box).toContain('MB_TOPMOST|MB_SETFOREGROUND')
    }
  })

  it('chooses one language for all installer windows before the first of them opens', () => {
    const choose = macro(progressNsh, 'PELAGO_CHOOSE_LANGUAGE')
    expectInOrder(choose, [
      `ReadEnvStr $R0 "${PELAGO_SETUP_LANGUAGE_ENV}"`,
      '$R0 == "zh"',
      'StrCpy $LANGUAGE 2052',
      '$R0 == "zh-Hant"',
      'StrCpy $LANGUAGE 1028',
      '$R0 == "en"',
      'StrCpy $LANGUAGE 1033',
      // Chinese Windows with an English display language still gets Chinese.
      'GetUserDefaultUILanguage()',
      'GetSystemDefaultUILanguage()'
    ])
    expect(macro(rollbackNsh, 'customInit')).toContain('!insertmacro PELAGO_CHOOSE_LANGUAGE')
    expect(setupCs).toContain('traditional = language == "1028";')
    expect(setupCs).toContain('chinese = traditional || language == "2052";')
    expect(setupCs).not.toContain('CurrentUICulture')
  })
})
