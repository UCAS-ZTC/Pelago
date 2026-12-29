// "New automation": first when it should run, then the form that fits.
import { CalendarClock, Newspaper, Plus, Workflow, Zap, type LucideIcon } from 'lucide-react'
import { RailPagePrimaryButton } from '@/components/rail-page/RailPageHeader'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { openEventRule, openWorkflow } from './automatic-work-requests'

type Choice = { id: string; icon: LucideIcon; label: string; hint: string; onSelect: () => void; disabled?: boolean }

export function AutomationsCreateMenu({
  label,
  canCreateTask,
  onCreateTask,
  onOpenBriefings
}: {
  label: string
  canCreateTask: boolean
  onCreateTask: () => void
  onOpenBriefings: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const choices: Choice[] = [
    {
      id: 'task',
      icon: CalendarClock,
      label: t('pelago.automatic.newTask', 'At set times'),
      hint: t('pelago.automatic.newTaskHint', 'One employee does one thing, for example every morning'),
      onSelect: onCreateTask,
      disabled: !canCreateTask
    },
    {
      id: 'rule',
      icon: Zap,
      label: t('pelago.automatic.newRule', 'When something happens'),
      hint: t(
        'pelago.automatic.newRuleHint',
        'For example when a task fails or another program sends a notice'
      ),
      onSelect: () => openEventRule(null)
    },
    {
      id: 'workflow',
      icon: Workflow,
      label: t('pelago.automatic.newWorkflow', 'In several steps'),
      hint: t(
        'pelago.automatic.newWorkflowHint',
        'Several employees take turns, with checks and your approval in between'
      ),
      onSelect: () => openWorkflow(null)
    },
    {
      id: 'briefing',
      icon: Newspaper,
      label: t('pelago.automatic.newBriefing', 'A daily or weekly briefing'),
      hint: t('pelago.automatic.newBriefingHint', 'What your employees did, on Home or in your chat app'),
      onSelect: onOpenBriefings
    }
  ]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <RailPagePrimaryButton
          icon={<Plus className="size-3.5" />}
          label={label}
          aria-label={label}
          data-contextual-tour-target="automations-create"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel>{t('pelago.automatic.newQuestion', 'When should it run?')}</DropdownMenuLabel>
        {choices.map(({ id, icon: Icon, label: name, hint, onSelect, disabled }) => (
          <DropdownMenuItem key={id} disabled={disabled} onSelect={onSelect} data-automation-choice={id}>
            <Icon className="mt-0.5 size-4 self-start" aria-hidden />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{name}</span>
              <span className="whitespace-normal text-xs text-muted-foreground">{hint}</span>
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
