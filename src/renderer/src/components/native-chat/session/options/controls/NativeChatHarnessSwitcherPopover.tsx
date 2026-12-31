import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useAgentDetectionTargetForWorktree } from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import { useAgentMenuObservation } from '../../../../agent/launch-menu/use-new-tab-agent-menu-rows'
import { useAgentLaunchPickerInventory } from '../../../../agent/use-agent-launch-picker-inventory'
import { AgentPickerAgentTabs } from '../../../../agent/AgentPickerAgentRail'
import { useAgentPickerDraftScope } from '../../../../agent/agent-launch-picker-drafts'
import { agentMenuRowSupportsChat } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import { isTuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type {
  SessionOptionDescriptor,
  SessionOptionsCliUpdate,
  SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { nativeChatSessionOptionActionLabel } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatModelCombobox } from './NativeChatModelCombobox'
import { NativeChatSessionOptionRows } from './NativeChatSessionOptionRows'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import type { NativeChatHarnessSwitchControl } from '../structured/use-native-chat-harness-switch'
import { NativeChatHarnessOtherAgentPane } from './NativeChatHarnessOtherAgentPane'
import { PelagoModelFabricInlineSection } from './PelagoModelFabricInlineSection'
import { PelagoModelFabricPrimaryPane } from './PelagoModelFabricPrimaryPane'
import { isManagedModelFabricAgent } from '../../../../../../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  buildHarnessSwitcherChatEntries,
  isInlineHarnessOptionRow
} from './native-chat-harness-switcher-options'

type NativeChatHarnessSwitcherPopoverProps = {
  harnessSwitch: NativeChatHarnessSwitchControl
  model: SessionOptionDescriptor
  modelReason: string | null
  options: readonly SessionOptionDescriptor[]
  pendingIds: ReadonlySet<string>
  cliUpdate?: SessionOptionsCliUpdate
  onSetOption: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void
  onAction: (descriptor: SessionOptionDescriptor) => void
  onClose: () => void
  onNotePick: () => void
}

function HarnessSwitcherBody({
  entries,
  harnessSwitch,
  paneAgent,
  onSelectPane,
  model,
  modelReason,
  options,
  pendingIds,
  cliUpdate,
  onSetOption,
  onAction,
  onClose,
  onNotePick
}: NativeChatHarnessSwitcherPopoverProps & {
  entries: AgentPickerEntry[]
  paneAgent: TuiAgent | null
  onSelectPane: (agent: TuiAgent) => void
}): React.JSX.Element {
  const t = useTranslate()
  const draftScope = useAgentPickerDraftScope()
  const isLocalTarget = !harnessSwitch.target || harnessSwitch.target.kind === 'local'
  const includeModelFabricTab = harnessSwitch.supportsModelFabric !== false && isLocalTarget
  const chatEntries = useMemo(
    () =>
      buildHarnessSwitcherChatEntries(
        entries,
        harnessSwitch.activeAgent,
        harnessSwitch.selectedAgent,
        { includeModelFabricTab }
      ),
    [entries, harnessSwitch.activeAgent, harnessSwitch.selectedAgent, includeModelFabricTab]
  )

  const activeTuiAgent = isTuiAgent(harnessSwitch.activeAgent) ? harnessSwitch.activeAgent : null
  const currentPaneAgent =
    paneAgent ??
    (isTuiAgent(harnessSwitch.selectedAgent) ? harnessSwitch.selectedAgent : activeTuiAgent)
  const paneEntry = currentPaneAgent
    ? (chatEntries.find((entry) => entry.agent === currentPaneAgent) ?? null)
    : null
  const showingLiveActive = currentPaneAgent === harnessSwitch.activeAgent
  const showingModelFabricPrimary =
    isLocalTarget &&
    currentPaneAgent === 'pelago-direct' &&
    harnessSwitch.supportsModelFabric !== false
  const showInlineFabricFooter =
    !showingModelFabricPrimary &&
    harnessSwitch.supportsModelFabric !== false &&
    (Boolean(harnessSwitch.effectiveModelFabric) ||
      Boolean(currentPaneAgent && isManagedModelFabricAgent(currentPaneAgent)))
  const inlineOptions = options.filter(isInlineHarnessOptionRow)
  const extraOptions = options.filter((row) => !isInlineHarnessOptionRow(row))
  const orderedInlineOptions = [
    ...inlineOptions.filter((row) => row.category === 'thought_level'),
    ...inlineOptions.filter((row) => row.category !== 'thought_level')
  ]
  const activeAgentLabel = structuredAgentLabel(harnessSwitch.activeAgent)
  const liveSessionOptions = (
    <>
      {orderedInlineOptions.length > 0 ? (
        <div className="flex min-h-9 min-w-0 shrink-0 items-center border-t border-border px-2.5 py-1.5">
          <div className="min-w-0 flex-1">
            <NativeChatSessionOptionRows
              options={orderedInlineOptions}
              shownReason={model.settable ? null : modelReason}
              pendingIds={pendingIds}
              divided={false}
              layout="inline"
              onSet={onSetOption}
              onAction={onAction}
            />
          </div>
        </div>
      ) : null}
      {extraOptions.length > 0 ? (
        <NativeChatSessionOptionRows
          options={extraOptions}
          shownReason={model.settable ? null : modelReason}
          pendingIds={pendingIds}
          onSet={onSetOption}
          onAction={onAction}
        />
      ) : null}
    </>
  )

  // Clicking a tab browses that agent's models without committing until the user picks a model,
  // effort, Enter, or Switch — matching the launch picker.
  const handleSelectTab = (next: TuiAgent): void => {
    onSelectPane(next)
  }
  const handleSelectModelFabric = (
    agent: string,
    selection: NonNullable<NativeChatHarnessSwitchControl['effectiveModelFabric']>,
    scope: 'session' | 'default'
  ): void => {
    onNotePick()
    void harnessSwitch.switchTo(agent, undefined, scope, selection)
    onClose()
  }
  const handleClearModelFabric = (scope: 'session' | 'default'): void => {
    onNotePick()
    void harnessSwitch.switchTo(harnessSwitch.activeAgent, undefined, scope, null)
    onClose()
  }
  const handleInheritBotFabric = harnessSwitch.canRestoreBotFabricDefault
    ? () => {
        onNotePick()
        void harnessSwitch.switchTo(harnessSwitch.activeAgent, undefined, 'session', 'inherit')
        onClose()
      }
    : undefined

  return (
    <div
      className="scrollbar-sleek flex min-h-0 flex-col overflow-y-auto [&_[cmdk-list]]:min-h-18 [&_[cmdk-root]]:min-h-28"
      data-agent-launch-picker="true"
      onKeyDownCapture={(event) => {
        // Shift+Tab from search returns focus to the active agent tab when tabs are shown.
        if (
          event.key === 'Tab' &&
          event.shiftKey &&
          event.target instanceof HTMLElement &&
          event.target.matches('[cmdk-input]')
        ) {
          const activeTab = event.currentTarget.querySelector<HTMLElement>(
            '[role="tab"][aria-selected="true"]'
          )
          if (activeTab) {
            event.preventDefault()
            event.stopPropagation()
            activeTab.focus()
          }
        }
      }}
    >
      {chatEntries.length > 0 && (chatEntries.length > 1 || !showingModelFabricPrimary) ? (
        <AgentPickerAgentTabs
          entries={chatEntries}
          pane={currentPaneAgent}
          onSelect={handleSelectTab}
        />
      ) : null}
      {showingModelFabricPrimary ? (
        <>
          <PelagoModelFabricPrimaryPane
            target={harnessSwitch.target}
            liveAgent={harnessSwitch.activeAgent}
            activeAgent={harnessSwitch.selectedAgent}
            activeSelection={harnessSwitch.effectiveModelFabric}
            activeModelValue={
              harnessSwitch.activeAgent === 'pelago-direct' &&
              !harnessSwitch.pendingSwitch &&
              model.kind.type === 'select'
                ? (model.fallbackModel ?? model.kind.currentValue)
                : null
            }
            disabled={harnessSwitch.switching}
            canSetBotDefault={harnessSwitch.canSetBotDefault}
            onSelect={handleSelectModelFabric}
            onClear={handleClearModelFabric}
            onInheritBotDefault={handleInheritBotFabric}
            onClose={onClose}
          />
          {showingLiveActive ? liveSessionOptions : null}
        </>
      ) : showingLiveActive || !paneEntry ? (
        <>
          {model.kind.type === 'select' && !model.action ? (
            <NativeChatModelCombobox
              choices={model.kind.choices}
              currentValue={
                harnessSwitch.effectiveModelFabric
                  ? undefined
                  : (model.fallbackModel ?? model.kind.currentValue)
              }
              readOnly={!model.settable}
              readOnlyReason={modelReason}
              busy={pendingIds.has(model.id) || harnessSwitch.switching}
              onSelect={(value) => {
                if (harnessSwitch.effectiveModelFabric) {
                  onNotePick()
                  void harnessSwitch.switchTo(
                    harnessSwitch.activeAgent,
                    { model: value },
                    'session',
                    null
                  )
                  onClose()
                  return
                }
                onSetOption(model, value)
              }}
              cliUpdate={cliUpdate}
              placeholder={t('agentPicker.searchAgentModels', 'Search {{agent}} models…', {
                agent: activeAgentLabel
              })}
            />
          ) : (
            <NativeChatSessionOptionWriteGroup
              busy={pendingIds.has(model.id)}
              className="flex flex-col p-1"
            >
              {modelReason && !model.settable ? (
                <div className="px-2 py-1 text-xs text-muted-foreground">{modelReason}</div>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={!model.settable}
                className="w-full justify-start"
                onClick={() => onAction(model)}
              >
                {nativeChatSessionOptionActionLabel(model, say)}
              </Button>
            </NativeChatSessionOptionWriteGroup>
          )}
          {liveSessionOptions}
        </>
      ) : (
        <NativeChatHarnessOtherAgentPane
          key={paneEntry.agent}
          entry={paneEntry}
          draftScope={draftScope}
          pendingSwitch={
            harnessSwitch.pendingSwitch?.agent === paneEntry.agent
              ? harnessSwitch.pendingSwitch
              : undefined
          }
          disabled={harnessSwitch.switching}
          isBotChat={harnessSwitch.isBotChat}
          canSetBotDefault={harnessSwitch.canSetBotDefault}
          onCommit={(agent, nextOptions, scope) => {
            onNotePick()
            void harnessSwitch.switchTo(agent, nextOptions, scope)
          }}
          onClose={onClose}
        />
      )}
      {showInlineFabricFooter ? (
        <PelagoModelFabricInlineSection
          target={harnessSwitch.target}
          supportsModelFabric={harnessSwitch.supportsModelFabric}
          activeAgent={harnessSwitch.selectedAgent}
          activeSelection={harnessSwitch.effectiveModelFabric}
          disabled={harnessSwitch.switching}
          canSetBotDefault={harnessSwitch.canSetBotDefault}
          onSelect={handleSelectModelFabric}
          onClear={handleClearModelFabric}
          onInheritBotDefault={handleInheritBotFabric}
          onClose={onClose}
        />
      ) : null}
      {harnessSwitch.pendingSwitch ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 border-t border-border px-2.5 py-1.5 text-xs text-muted-foreground"
        >
          <span>
            {t(
              'components.native-chat.harnessSwitch.pendingNextTurn',
              'Switches to {{agent}} for your next message',
              { agent: structuredAgentLabel(harnessSwitch.pendingSwitch.agent) }
            )}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={harnessSwitch.switching}
            onClick={() => {
              onNotePick()
              void harnessSwitch.switchTo(harnessSwitch.activeAgent, undefined, 'session', 'cancel')
            }}
          >
            {t('common.cancel', 'Cancel')}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function ObservedHarnessSwitcherPopover(
  props: NativeChatHarnessSwitcherPopoverProps & {
    paneAgent: TuiAgent | null
    onSelectPane: (agent: TuiAgent) => void
  }
): React.JSX.Element {
  const { harnessSwitch, paneAgent } = props
  const worktreeDetectionTarget = useAgentDetectionTargetForWorktree(
    harnessSwitch.worktreeId ?? null
  )
  const fallbackDetectionTarget = useMemo(() => {
    if (harnessSwitch.worktreeId) {
      return undefined
    }
    if (harnessSwitch.target?.kind === 'environment') {
      return { kind: 'runtime' as const, environmentId: harnessSwitch.target.environmentId }
    }
    return { kind: 'local' as const }
  }, [harnessSwitch.worktreeId, harnessSwitch.target])
  const detectionTarget = worktreeDetectionTarget ?? fallbackDetectionTarget
  const observation = useAgentMenuObservation(
    harnessSwitch.worktreeId ?? null,
    true,
    detectionTarget,
    { wakeOnOpen: true }
  )
  // Filter out terminal-only rows and the active agent (whose options come from the live session)
  // before inventory acquisition so neither starts unused model-catalog jobs.
  const chatModel = useMemo(
    () =>
      observation.model.state === 'settled'
        ? {
            ...observation.model,
            rows: observation.model.rows.filter(
              (row) =>
                row.agent !== harnessSwitch.activeAgent &&
                (agentMenuRowSupportsChat(row) || row.agent === harnessSwitch.selectedAgent)
            )
          }
        : observation.model,
    [observation.model, harnessSwitch.activeAgent, harnessSwitch.selectedAgent]
  )
  const observedEntries = useAgentLaunchPickerInventory(
    harnessSwitch.worktreeId,
    chatModel,
    true,
    paneAgent && paneAgent !== harnessSwitch.activeAgent ? paneAgent : undefined
  )
  return <HarnessSwitcherBody {...props} entries={observedEntries} />
}

/** Mounted only while the composer model/harness popover is open so closed chats add zero overhead. */
export function NativeChatHarnessSwitcherPopover(
  props: NativeChatHarnessSwitcherPopoverProps
): React.JSX.Element {
  const selectedTuiAgent = isTuiAgent(props.harnessSwitch.selectedAgent)
    ? props.harnessSwitch.selectedAgent
    : null
  const [paneAgent, setPaneAgent] = useState<TuiAgent | null>(selectedTuiAgent)
  const [seenSelected, setSeenSelected] = useState(selectedTuiAgent)
  if (selectedTuiAgent !== seenSelected) {
    setSeenSelected(selectedTuiAgent)
    setPaneAgent(selectedTuiAgent)
  }
  if (props.harnessSwitch.entries) {
    return (
      <HarnessSwitcherBody
        {...props}
        entries={props.harnessSwitch.entries}
        paneAgent={paneAgent}
        onSelectPane={setPaneAgent}
      />
    )
  }
  return (
    <ObservedHarnessSwitcherPopover {...props} paneAgent={paneAgent} onSelectPane={setPaneAgent} />
  )
}
