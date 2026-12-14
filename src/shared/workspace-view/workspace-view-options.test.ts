import { describe, expect, it } from 'vitest'
import { WORKSPACE_CARD_DISPLAY_CHOICES } from './workspace-view-options'

describe('workspace-view-options Pelago branding', () => {
  it('labels the CLI card display option as Pelago CLI', () => {
    const cliChoice = WORKSPACE_CARD_DISPLAY_CHOICES.find((choice) => choice.id === 'cli')
    expect(cliChoice).toEqual({ id: 'cli', label: 'Pelago CLI' })
  })
})
