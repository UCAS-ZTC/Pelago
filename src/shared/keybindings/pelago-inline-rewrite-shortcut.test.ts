import { describe, expect, it } from 'vitest'
import { KEYBINDING_DEFINITIONS } from './definitions'
import { keybindingMatchesAction } from './matching'
import {
  formatPelagoIdeInlineRewriteShortcut,
  getPelagoIdeInlineRewriteBindings,
  matchesPelagoIdeInlineRewriteShortcut
} from './pelago-ide-shortcuts'

describe('Pelago IDE inline rewrite shortcuts', () => {
  it('matches Mod+I and Alt+K across darwin, linux, and win32 without colliding with Mod+K', () => {
    expect(getPelagoIdeInlineRewriteBindings('win32')).toEqual(['Mod+I', 'Alt+K'])
    expect(getPelagoIdeInlineRewriteBindings('darwin')).toEqual(['Mod+I', 'Alt+K'])
    expect(formatPelagoIdeInlineRewriteShortcut('win32')).toContain('Ctrl')

    const winCtrlI = { key: 'i', code: 'KeyI', ctrlKey: true, altKey: false, metaKey: false, shiftKey: false }
    const winAltK = { key: 'k', code: 'KeyK', ctrlKey: false, altKey: true, metaKey: false, shiftKey: false }
    const macCmdI = { key: 'i', code: 'KeyI', ctrlKey: false, altKey: false, metaKey: true, shiftKey: false }
    const winCtrlK = { key: 'k', code: 'KeyK', ctrlKey: true, altKey: false, metaKey: false, shiftKey: false }

    expect(matchesPelagoIdeInlineRewriteShortcut(winCtrlI, 'win32')).toBe(true)
    expect(matchesPelagoIdeInlineRewriteShortcut(winAltK, 'win32')).toBe(true)
    expect(matchesPelagoIdeInlineRewriteShortcut(macCmdI, 'darwin')).toBe(true)
    expect(matchesPelagoIdeInlineRewriteShortcut(winCtrlK, 'win32')).toBe(false)

    // Ensure Mod+I / Alt+K do not collide with any default global or terminal shortcut in definitions.
    for (const def of KEYBINDING_DEFINITIONS) {
      if (def.scope === 'global' || def.scope === 'terminal') {
        expect(keybindingMatchesAction(def.id, winCtrlI, 'win32')).toBe(false)
        expect(keybindingMatchesAction(def.id, winAltK, 'win32')).toBe(false)
        expect(keybindingMatchesAction(def.id, macCmdI, 'darwin')).toBe(false)
      }
    }
  })
})
