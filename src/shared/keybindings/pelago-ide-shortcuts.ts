// Engineering Mode integrated bottom-terminal toggle shortcut definitions and matchers.
import { formatKeybindingList } from './formatting'
import { keybindingMatchesInput } from './matching-input'
import type { KeybindingInput, KeybindingPlatform } from './types'

export const PELAGO_IDE_BOTTOM_TERMINAL_BINDINGS: Record<KeybindingPlatform, readonly string[]> = {
  darwin: ['Ctrl+Backquote', 'Mod+Backquote'],
  linux: ['Mod+Backquote'],
  win32: ['Mod+Backquote']
}

function resolveKeybindingPlatform(platform: NodeJS.Platform): KeybindingPlatform {
  if (platform === 'darwin' || platform === 'win32') {
    return platform
  }
  return 'linux'
}

export function getPelagoIdeBottomTerminalBindings(platform: NodeJS.Platform): readonly string[] {
  return PELAGO_IDE_BOTTOM_TERMINAL_BINDINGS[resolveKeybindingPlatform(platform)]
}

/** True when the keyboard event triggers the Engineering Mode integrated bottom-terminal toggle. */
export function matchesPelagoIdeBottomTerminalShortcut(
  input: KeybindingInput,
  platform: NodeJS.Platform
): boolean {
  return getPelagoIdeBottomTerminalBindings(platform).some((binding) =>
    keybindingMatchesInput(binding, input, platform)
  )
}

/** Formats the primary Engineering Mode bottom-terminal toggle shortcut for UI tooltips. */
export function formatPelagoIdeBottomTerminalShortcut(platform: NodeJS.Platform): string {
  const [primary] = getPelagoIdeBottomTerminalBindings(platform)
  return primary ? formatKeybindingList([primary], platform) : ''
}

export const PELAGO_IDE_INLINE_REWRITE_BINDINGS: Record<KeybindingPlatform, readonly string[]> = {
  darwin: ['Mod+I', 'Alt+K'],
  linux: ['Mod+I', 'Alt+K'],
  win32: ['Mod+I', 'Alt+K']
}

export function getPelagoIdeInlineRewriteBindings(platform: NodeJS.Platform): readonly string[] {
  return PELAGO_IDE_INLINE_REWRITE_BINDINGS[resolveKeybindingPlatform(platform)]
}

/** True when the keyboard event triggers Monaco Inline AI Rewrite (`Mod+I` or `Alt+K`). */
export function matchesPelagoIdeInlineRewriteShortcut(
  input: KeybindingInput,
  platform: NodeJS.Platform
): boolean {
  return getPelagoIdeInlineRewriteBindings(platform).some((binding) =>
    keybindingMatchesInput(binding, input, platform)
  )
}

/** Formats the primary Monaco Inline AI Rewrite shortcut for UI tooltips. */
export function formatPelagoIdeInlineRewriteShortcut(platform: NodeJS.Platform): string {
  const [primary] = getPelagoIdeInlineRewriteBindings(platform)
  return primary ? formatKeybindingList([primary], platform) : ''
}
