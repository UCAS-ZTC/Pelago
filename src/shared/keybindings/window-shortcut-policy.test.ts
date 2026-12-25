import { describe, expect, it } from 'vitest'
import {
  resolveWindowShortcutAction,
  windowShortcutActionCapturesTerminal
} from './window-shortcut-policy'

describe('[R1-38] Windows/Linux Ctrl+, Settings shortcut policy', () => {
  it('resolves Ctrl+, to openSettings on win32 and linux and Cmd+, on darwin', () => {
    expect(
      resolveWindowShortcutAction(
        { type: 'keyDown', key: ',', code: 'Comma', control: true },
        'win32'
      )
    ).toEqual({ type: 'openSettings' })

    expect(
      resolveWindowShortcutAction(
        { type: 'keyDown', key: ',', code: 'Comma', control: true },
        'linux'
      )
    ).toEqual({ type: 'openSettings' })

    expect(
      resolveWindowShortcutAction(
        { type: 'keyDown', key: ',', code: 'Comma', meta: true },
        'darwin'
      )
    ).toEqual({ type: 'openSettings' })
  })

  it('passes Ctrl+, through to focused terminals under terminal-first policy', () => {
    expect(windowShortcutActionCapturesTerminal({ type: 'openSettings' })).toBe(true)
    expect(
      resolveWindowShortcutAction(
        { type: 'keyDown', key: ',', code: 'Comma', control: true },
        'win32',
        undefined,
        { context: 'terminal', terminalShortcutPolicy: 'terminal-first' }
      )
    ).toBeNull()
  })
})
