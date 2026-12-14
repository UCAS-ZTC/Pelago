import { describe, expect, it } from 'vitest'
import { DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES } from '../../../../../../shared/source-control/ai/recipes/source-control-ai-actions'
import { commandTemplateStateLabel } from './repository-source-control-ai-labels'

describe('commandTemplateStateLabel', () => {
  it('labels inherited default templates as Pelago default prompt', () => {
    expect(
      commandTemplateStateLabel({
        hasOverride: false,
        inheritedTemplate: DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES.commitMessage,
        actionId: 'commitMessage'
      })
    ).toBe('Pelago default prompt')
    expect(
      commandTemplateStateLabel({
        hasOverride: false,
        inheritedTemplate: 'custom global template',
        actionId: 'commitMessage'
      })
    ).toBe('Global custom prompt')
    expect(
      commandTemplateStateLabel({
        hasOverride: true,
        inheritedTemplate: DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES.commitMessage,
        actionId: 'commitMessage'
      })
    ).toBe('Repository custom prompt')
  })
})
