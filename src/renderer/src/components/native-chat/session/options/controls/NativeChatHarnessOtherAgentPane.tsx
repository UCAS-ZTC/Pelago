import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { AgentLaunchSetupPanel } from '../../../../agent/AgentLaunchSetupPanel'
import { useAgentPickerSetup } from '../../../../agent/agent-launch-picker-drafts'
import type { TuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent'
import type {
  AgentPickerDraft,
  AgentPickerDraftOwner,
  AgentPickerEntry
} from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import { agentPickerEffectiveChoices } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-effective-choices'
import type { AgentSessionPendingProviderSwitchSummary } from '../../../../../../../shared/agent-session/agent-session-wire'
import { isBotAgent } from '../../../../../../../shared/bot-types'
import {
  PelagoBotSwitchScopeToggle,
  PelagoBotToolsOffWarning,
  type PelagoHarnessSwitchScope
} from './PelagoBotHarnessSwitchExtras'
import {
  pendingDraftForEntry,
  switchOptionsFromChoices
} from './native-chat-harness-switcher-options'

export function NativeChatHarnessOtherAgentPane({
  entry,
  draftScope,
  pendingSwitch,
  disabled,
  isBotChat,
  canSetBotDefault,
  onCommit,
  onClose
}: {
  entry: AgentPickerEntry
  draftScope: AgentPickerDraftOwner
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | undefined
  disabled: boolean
  isBotChat?: boolean
  canSetBotDefault?: boolean
  onCommit: (
    agent: TuiAgent,
    options: Record<string, string> | undefined,
    scope: PelagoHarnessSwitchScope
  ) => void
  onClose: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [scope, setScope] = useState<PelagoHarnessSwitchScope>('session')
  const showScopeToggle = canSetBotDefault === true && isBotAgent(entry.agent)
  const deferAutoCommit = showScopeToggle && scope === 'default'
  const seed = useMemo(() => pendingDraftForEntry(entry, pendingSwitch), [entry, pendingSwitch])
  const setup = useAgentPickerSetup({
    entry,
    initial: seed,
    seed,
    surface: 'chat',
    draftScope,
    mode: 'select',
    open: true
  })
  if (!setup.ready) {
    return null
  }
  const commitDraft = (draft: AgentPickerDraft, close: boolean): void => {
    const chatDraft: AgentPickerDraft = { ...draft, surface: 'chat' }
    if (!setup.accept(chatDraft, !close)) {
      return
    }
    const effective = agentPickerEffectiveChoices(entry, chatDraft)
    onCommit(entry.agent, switchOptionsFromChoices(effective), showScopeToggle ? scope : 'session')
    if (close) {
      onClose()
    }
  }
  return (
    <div className="flex flex-col">
      {showScopeToggle ? (
        <div className="flex items-center justify-between gap-2 border-b border-border px-2.5 py-1.5">
          <span className="text-2xs text-muted-foreground">
            {t('ztc.modelSwitch.scopeLabel', 'Switch scope')}
          </span>
          <PelagoBotSwitchScopeToggle scope={scope} disabled={disabled} onChange={setScope} />
        </div>
      ) : null}
      <AgentLaunchSetupPanel
        entry={entry}
        mode="select"
        draft={setup.draft}
        getDraft={setup.getDraft}
        disabled={disabled}
        autoFocus
        onDraftChange={(next, edit) => {
          const previousEffort = setup.getDraft()?.choices.options?.effort
          setup.change(next)
          if (!deferAutoCommit && (edit === 'choice' || edit === 'speed')) {
            const effortPicked =
              edit === 'choice' && next.choices.options?.effort !== previousEffort
            commitDraft(next, effortPicked)
          }
        }}
        onPickModel={(next, close) => {
          setup.change(next)
          if (!deferAutoCommit) {
            commitDraft(next, close)
          }
        }}
        onUse={(next) => {
          commitDraft(next, true)
          return true
        }}
      >
        {isBotChat ? <PelagoBotToolsOffWarning agent={entry.agent} label={entry.label} /> : null}
        {entry.surfaces.includes('chat') ? (
          <div className="flex items-center justify-end border-t border-border px-2.5 py-2">
            <Button
              type="button"
              size="xs"
              disabled={disabled}
              onClick={() => {
                const current = setup.getDraft()
                if (current) {
                  commitDraft(current, true)
                }
              }}
            >
              {t('components.native-chat.harnessSwitch.switchTo', 'Switch to {{agent}}', {
                agent: entry.label
              })}
            </Button>
          </div>
        ) : null}
      </AgentLaunchSetupPanel>
    </div>
  )
}
