// Collapsible technical settings wrapper for NewBotDialog: collapsed by default with a one-line
// summary of defaults, auto-expanded when a blocker or notice requires attention, and always
// shown directly for shared-link security confirmation.
import React, { useId, useState, type ComponentProps } from 'react'
import { ChevronDown } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import {
  canonicalExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { BotAgentMenu } from './use-bot-agent-choices'
import type { BotPermissionIntent } from './use-bot-agent-setup'
import type { BotAgentChatDefault, BotAgentSetup } from './BotAgentLaunchPicker'
import { BotRunsOnPicker } from './BotRunsOnPicker'
import { isTargetDepartmentHostAllowed } from './PelagoNewBotDepartmentBanner'
import type { NewBotDialogProps } from './new-bot-dialog-props'

export type NewBotMoreSettingsStateInput = {
  hostId: ExecutionHostId
  defaultHostId?: ExecutionHostId
  hostBlocked: boolean
  targetDepartment?: NewBotDialogProps['targetDepartment']
  menuState?: 'loading' | 'settled'
  choicesCount: number
  submitted: boolean
  hostBusy: boolean
  otherAccount: string | null
  hasAgentAsked: boolean
  agentDirty: boolean
  toolPresetCustomized?: boolean
}

export type NewBotMoreSettingsState = {
  blocked: boolean
  attention: boolean
  customized: boolean
}

export function resolveNewBotMoreSettingsState(
  input: NewBotMoreSettingsStateInput
): NewBotMoreSettingsState {
  const noAgents = input.menuState === 'settled' && input.choicesCount === 0
  const pendingOnSubmit = input.submitted && !input.hostBlocked && input.choicesCount === 0
  const departmentAllowed = isTargetDepartmentHostAllowed(input.hostId, input.targetDepartment)
  const blocked =
    input.hostBlocked || !departmentAllowed || noAgents || pendingOnSubmit || input.hostBusy
  const attention = blocked || Boolean(input.otherAccount) || input.hasAgentAsked
  const expectedHost =
    canonicalExecutionHostId(input.defaultHostId ?? LOCAL_EXECUTION_HOST_ID) ??
    LOCAL_EXECUTION_HOST_ID
  const customized =
    input.hostId !== expectedHost || input.agentDirty || Boolean(input.toolPresetCustomized)
  return { blocked, attention, customized }
}

export function NewBotMoreSettings({
  alwaysVisible = false,
  dialogOpen,
  defaultHostId,
  targetDepartment,
  menu,
  agentSetup,
  ...pickerProps
}: Omit<
  ComponentProps<typeof BotRunsOnPicker>,
  'model' | 'choices' | 'setup' | 'onSetupChange' | 'keptPermission' | 'chatDefault'
> & {
  /** Shared links sit on the security surface, so their run target and permissions stay visible. */
  alwaysVisible?: boolean
  /** Dialog open flag used to fold the section back to default when reopened. */
  dialogOpen: boolean
  defaultHostId?: ExecutionHostId
  targetDepartment?: NewBotDialogProps['targetDepartment']
  menu: Pick<BotAgentMenu, 'model' | 'choices'>
  agentSetup: {
    setup: BotAgentSetup
    setSetup: (setup: BotAgentSetup, permissionPicked?: boolean) => void
    intent?: BotPermissionIntent
    chatDefault?: BotAgentChatDefault
    dirty: boolean
  }
}): React.JSX.Element {
  const t = useTranslate()
  const contentId = useId()
  const { blocked, attention, customized } = resolveNewBotMoreSettingsState({
    hostId: pickerProps.hostChoice.host.hostId,
    defaultHostId,
    hostBlocked: Boolean(pickerProps.hostChoice.host.blocked),
    targetDepartment,
    menuState: menu.model.state,
    choicesCount: menu.choices.length,
    submitted: Boolean(pickerProps.showSubmitFeedback),
    hostBusy: pickerProps.hostChoice.busy,
    otherAccount: pickerProps.hostChoice.otherAccount,
    hasAgentAsked: Boolean(pickerProps.agentAsked),
    agentDirty: agentSetup.dirty,
    toolPresetCustomized: pickerProps.toolPreset?.customized
  })
  const runsOnProps: ComponentProps<typeof BotRunsOnPicker> = {
    ...pickerProps,
    model: menu.model,
    choices: menu.choices,
    setup: agentSetup.setup,
    onSetupChange: agentSetup.setSetup,
    keptPermission: agentSetup.intent,
    chatDefault: agentSetup.chatDefault
  }
  const [expanded, setExpanded] = useState(() => attention)
  const [prevDialogOpen, setPrevDialogOpen] = useState(dialogOpen)
  const [prevAttention, setPrevAttention] = useState(attention)

  if (dialogOpen !== prevDialogOpen) {
    setPrevDialogOpen(dialogOpen)
    if (!dialogOpen) {
      setExpanded(false)
      setPrevAttention(false)
    } else if (attention) {
      setExpanded(true)
      setPrevAttention(true)
    }
  } else if (attention !== prevAttention) {
    setPrevAttention(attention)
    if (attention) {
      setExpanded(true)
    }
  }
  if (blocked && !expanded) {
    setExpanded(true)
  }

  if (alwaysVisible) {
    return <BotRunsOnPicker {...runsOnProps} />
  }

  const open = expanded || blocked
  const summary = customized
    ? t('pelago.bots.new.moreSettingsCustomSummary', 'Custom settings')
    : t(
        'pelago.bots.new.moreSettingsDefaultSummary',
        'Uses company default model and permissions'
      )

  return (
    <div data-pelago-new-bot-more-settings="" className="rounded-lg border border-border">
      <Collapsible
        open={open}
        onOpenChange={(next) => {
          if (!blocked || next) {
            setExpanded(next)
          }
        }}
      >
        <CollapsibleTrigger variant="summary" aria-controls={contentId}>
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="shrink-0 text-xs font-medium text-foreground">
              {t('pelago.bots.new.moreSettings', 'More settings')}
            </span>
            {!open ? (
              <span className="min-w-0 truncate text-2xs text-muted-foreground">{summary}</span>
            ) : null}
          </span>
          <ChevronDown
            className="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsibleContent id={contentId}>
          <div className="border-t border-border px-2.5 py-2.5">
            <BotRunsOnPicker {...runsOnProps} />
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
