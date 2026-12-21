import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { isExternalAgentVisibleInPelago } from '../../../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentPickerEntry } from '../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { ModelFabricSelectionRef } from '../../../../../../shared/model-fabric/model-fabric-identifiers'
import {
  getCommitMessageAgentCapability,
  getCommitMessageAgentSpec,
  type CustomAgentId
} from '../../../../../../shared/source-control/ai/generation/commit-message-agent-spec'
import type { CommitMessageAiSettings } from '../../../../../../shared/source-control/ai/generation/commit-message-ai-types'
import { isGlobalAiTextAction } from '../../../../../../shared/source-control/ai/recipes/source-control-ai-actions'
import { removeSourceControlAiArgumentFlag } from '../../../../../../shared/source-control/ai/recipes/source-control-ai-argument-flags'
import { projectSourceControlAiToLegacyCommitMessageAi } from '../../../../../../shared/source-control/ai/settings/source-control-ai-legacy-projection'
import {
  getDiscoveredModels,
  getTextGenerationModels,
  resolveThinkingLevel
} from '../../../../../../shared/source-control/ai/settings/source-control-ai-model-selection'
import type {
  AiTextOperation,
  RepoSourceControlAiOverrides,
  SourceControlAiModelChoice,
  SourceControlAiSettings
} from '../../../../../../shared/source-control/ai/settings/source-control-ai-settings-types'
import { resolveSourceControlAiActionModelDefault } from '../../../../../../shared/source-control/ai/source-control-ai-operation-resolution'
import { getAgentCatalogForAction } from '../source-control-action-recipe-options'

export function buildTextActionPickerCatalogEntries(args: {
  source: SourceControlAiSettings
  repoAi?: RepoSourceControlAiOverrides
  operation: AiTextOperation
  scope: 'global' | 'repo'
  hostKey: string
  choice?: SourceControlAiModelChoice
  defaultAgent?: TuiAgent | 'blank' | null
  disabledAgents?: readonly TuiAgent[]
  enabledExternalAgents: readonly TuiAgent[]
  pelagoDefaultModelFabric?: ModelFabricSelectionRef | null
  preservedAgent: TuiAgent | CustomAgentId | null
  legacy?: CommitMessageAiSettings
}): AgentPickerEntry[] {
  const {
    source,
    repoAi,
    operation,
    scope,
    hostKey,
    choice,
    defaultAgent,
    disabledAgents,
    enabledExternalAgents,
    pelagoDefaultModelFabric,
    preservedAgent,
    legacy
  } = args
  const inheritedChoices = { ...source.modelOverridesByOperation }
  if (scope === 'global') {
    delete inheritedChoices[operation]
  }
  const inheritedSource = { ...source, modelOverridesByOperation: inheritedChoices }
  const repoChoices = { ...repoAi?.modelOverridesByOperation }
  if (!isGlobalAiTextAction(operation)) {
    delete repoChoices[operation]
  }
  const inheritedRepo = { ...repoAi, modelOverridesByOperation: repoChoices }
  const inheritedLegacy = projectSourceControlAiToLegacyCommitMessageAi(inheritedSource, legacy)
  const ownSource =
    scope === 'global'
      ? {
          ...source,
          modelOverridesByOperation: { ...source.modelOverridesByOperation, [operation]: choice }
        }
      : source
  const ownRepo =
    scope === 'repo'
      ? {
          ...repoAi,
          modelOverridesByOperation: { ...repoAi?.modelOverridesByOperation, [operation]: choice }
        }
      : undefined
  return getAgentCatalogForAction(operation, preservedAgent)
    .filter(
      (agent) =>
        agent.id === preservedAgent ||
        isExternalAgentVisibleInPelago(agent.id, {
          disabledTuiAgents: disabledAgents,
          pelagoEnabledExternalAgents: enabledExternalAgents
        })
    )
    .flatMap((agent): AgentPickerEntry[] => {
      const capability = getCommitMessageAgentCapability(agent.id)
      if (!capability) {
        return []
      }
      const discovered = getDiscoveredModels(source, legacy, hostKey, agent.id)
      const forcedSource = {
        ...ownSource,
        discoveredModelsByAgent: {},
        discoveredModelsByAgentByHost: { [hostKey]: { [agent.id]: discovered } },
        actions: {
          ...source.actions,
          [operation]: { ...source.actions?.[operation], agentId: agent.id }
        }
      }
      const forcedRepo = !isGlobalAiTextAction(operation)
        ? {
            sourceControlAi: {
              ...(ownRepo ?? repoAi),
              actionOverrides: {
                ...repoAi?.actionOverrides,
                [operation]: { ...repoAi?.actionOverrides?.[operation], agentId: agent.id }
              }
            }
          }
        : null
      const inherited = resolveSourceControlAiActionModelDefault(
        {
          settings: {
            sourceControlAi: forcedSource,
            commitMessageAi: legacy,
            defaultTuiAgent: defaultAgent,
            disabledTuiAgents: disabledAgents ? [...disabledAgents] : undefined,
            pelagoEnabledExternalAgents: [...enabledExternalAgents],
            pelagoDefaultModelFabric
          },
          repo: forcedRepo,
          operation,
          discoveryHostKey: hostKey
        },
        scope
      )
      const params = inherited.ok ? inherited.value.params : undefined
      const models = new Map(
        getTextGenerationModels(capability.models, source, legacy, hostKey, agent.id).map(
          (model) => [model.id, model]
        )
      )
      const effortByModel = Object.fromEntries(
        [...models.values()].map((model) => [
          model.id,
          resolveThinkingLevel({
            model,
            source: ownSource,
            legacy,
            repoOverrides: ownRepo,
            operation
          })
        ])
      )
      const isDirect = agent.id === 'pelago-direct'
      const defaultChoices = {
        model: params?.model ?? capability.defaultModelId,
        ...(params?.thinkingLevel ? { options: { effort: params.thinkingLevel } } : {})
      }
      return [
        {
          agent: agent.id,
          label: agent.label,
          rows: [{ agent: agent.id, kind: isDirect ? 'chat' : 'cli' }],
          surfaces: [isDirect ? 'chat' : 'terminal'],
          defaultSurface: isDirect ? 'chat' : 'terminal',
          arguments: '',
          terminal: defaultChoices,
          structured: isDirect ? defaultChoices : {},
          textGeneration: {
            defaultLabel: '',
            effortByModel,
            modelInArguments: false,
            effortInArguments: false,
            modelArgumentsUnrecognized: false,
            effortArgumentsUnrecognized: false,
            effortInModel: false
          },
          catalog: {
            origin: 'probe',
            fetchedAt: 0,
            models: [...models.values()].map((model) => ({
              id: model.id,
              label: model.label,
              isDefault: model.id === params?.model,
              efforts:
                model.thinkingLevels?.map((level) => ({
                  value: level.id,
                  label: level.label
                })) ?? [],
              defaultEffort: resolveThinkingLevel({
                model,
                source: inheritedSource,
                legacy: inheritedLegacy,
                repoOverrides: inheritedRepo,
                operation
              })
            }))
          }
        }
      ]
    })
}

/** Per-render facts for a text entry: its default row label and what the card's Arguments own. */
export function textActionPickerEntryView(
  entry: AgentPickerEntry,
  ownerKey: string,
  agentArgs: string,
  listing: boolean,
  t: Translate = translate
): AgentPickerEntry {
  const spec = getCommitMessageAgentSpec(entry.agent)!
  const model = removeSourceControlAiArgumentFlag(agentArgs, spec, 'model')
  const effort = removeSourceControlAiArgumentFlag(agentArgs, spec, 'effort')
  const localizedCatalog =
    entry.agent === 'pelago-direct' && entry.catalog.origin !== 'unknown'
      ? {
          ...entry.catalog,
          models: entry.catalog.models.map((item) =>
            item.id === 'default'
              ? {
                  ...item,
                  label: t(
                    'pelago.settings.sourceControlAi.defaultModelFabricModel',
                    'Default Model Routing Center model'
                  )
                }
              : item
          )
        }
      : entry.catalog
  const defaultModel =
    localizedCatalog.origin !== 'unknown'
      ? localizedCatalog.models.find((item) => item.id === entry.terminal.model)
      : undefined
  const defaultLabel = t('agentPicker.sameAsTextDefault', 'Same as default · {{value0}}', {
    value0: [
      defaultModel?.label ?? entry.terminal.model,
      defaultModel?.efforts.find((effort) => effort.value === entry.terminal.options?.effort)?.label
    ]
      .filter(Boolean)
      .join(' · ')
  })
  return {
    ...entry,
    catalog: listing
      ? { ...localizedCatalog, listingInProgress: true as const }
      : localizedCatalog,
    ownerKey,
    textGeneration: {
      ...entry.textGeneration!,
      defaultLabel,
      modelInArguments: model.unrecognized || model.agentArgs !== agentArgs,
      effortInArguments: effort.unrecognized || effort.agentArgs !== agentArgs,
      modelArgumentsUnrecognized: model.unrecognized,
      effortArgumentsUnrecognized: effort.unrecognized,
      effortInModel: spec.effortFlag.some((flag) => flag.modelVariant)
    }
  }
}
