import { describe, expect, it } from 'vitest'
import { pluginDisplayNameFromKey } from './plugin-display-name'

describe('pluginDisplayNameFromKey', () => {
  it('brands orca segments as Pelago while title-casing other segments', () => {
    expect(pluginDisplayNameFromKey('orca.orca-notes')).toBe('Pelago Notes')
    expect(pluginDisplayNameFromKey('com.example.orca_cli')).toBe('Pelago Cli')
    expect(pluginDisplayNameFromKey('example.worktree-notes')).toBe('Worktree Notes')
  })
})
