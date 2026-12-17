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
