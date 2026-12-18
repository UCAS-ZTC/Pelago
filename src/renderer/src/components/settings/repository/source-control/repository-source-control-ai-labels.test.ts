import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES } from '../../../../../../shared/source-control/ai/recipes/source-control-ai-actions'
import { getSourceControlActionLabel } from '../../source-control/source-control-action-recipe-options'
import { textActionPickerEntryView } from '../../source-control/text-actions/source-control-text-action-picker-entries'
import {
  actionScopeLabel,
  agentArgsStateLabel,
  commandTemplateStateLabel
} from './repository-source-control-ai-labels'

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

  it('[E-P2-1] routes repository scope, prompt, args, action labels, and default Model Fabric model through t()', () => {
    const t = ((key: string, fallback?: string) => `[i18n:${key}]${fallback ?? ''}`) as Translate
    expect(actionScopeLabel(false, t)).toContain('pelago.settings.sourceControlAi.scopeGlobal')
    expect(actionScopeLabel(true, t)).toContain('pelago.settings.sourceControlAi.scopeCustomized')
    expect(
      commandTemplateStateLabel(
        {
          hasOverride: false,
          inheritedTemplate: DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES.pullRequest,
          actionId: 'pullRequest'
        },
        t
      )
    ).toContain('pelago.settings.sourceControlAi.promptDefault')
    expect(
      agentArgsStateLabel({ recipe: {}, agent: null, override: undefined }, t)
    ).toContain('pelago.settings.sourceControlAi.argsNone')

    expect(getSourceControlActionLabel('pullRequest', t)).toContain(
      'pelago.settings.sourceControlAi.actions.pullRequest'
    )
    expect(getSourceControlActionLabel('fixCommitFailure', t)).toContain(
      'pelago.settings.sourceControlAi.actions.fixCommitFailure'
    )
    expect(getSourceControlActionLabel('fixPushFailure', t)).toContain(
      'pelago.settings.sourceControlAi.actions.fixPushFailure'
    )
    expect(getSourceControlActionLabel('fixChecks', t)).toContain(
      'pelago.settings.sourceControlAi.actions.fixChecks'
    )
    expect(getSourceControlActionLabel('resolveComments', t)).toContain(
      'pelago.settings.sourceControlAi.actions.resolveComments'
    )

    const view = textActionPickerEntryView(
      {
        agent: 'pelago-direct',
        label: 'Pelago Direct',
        rows: [{ agent: 'pelago-direct', kind: 'chat' }],
        surfaces: ['chat'],
        defaultSurface: 'chat',
        arguments: '',
        terminal: { model: 'default' },
        structured: { model: 'default' },
        textGeneration: {
          defaultLabel: '',
          effortByModel: {},
          modelInArguments: false,
          effortInArguments: false,
          modelArgumentsUnrecognized: false,
          effortArgumentsUnrecognized: false,
          effortInModel: false
        },
        catalog: {
          origin: 'probe',
          fetchedAt: 0,
          models: [{ id: 'default', label: 'Default Model Fabric model', isDefault: true, efforts: [] }]
        }
      },
      'owner',
      '',
      false,
      t
    )
    expect(
      view.catalog.origin !== 'unknown' ? view.catalog.models[0]?.label : ''
    ).toContain('pelago.settings.sourceControlAi.defaultModelFabricModel')
  })
})
