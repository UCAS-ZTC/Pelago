// The rest of the Automations list: workflows, event rules, briefings and what Pelago does on its own.
import { Newspaper, Workflow, Zap, type LucideIcon } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { AutomationListTableHeader } from '../listing/AutomationListTableHeader'
import { AutomaticWorkGroup } from './AutomaticWorkGroup'
import { AutomaticWorkRowView } from './AutomaticWorkRowView'
import { AutomaticWorkUpkeep } from './AutomaticWorkUpkeep'
import type { AutomaticWorkKind, AutomaticWorkRow } from './automatic-work-rows'
import type { AutomaticWork } from './use-automatic-work'

const ICONS: Record<AutomaticWorkKind, LucideIcon> = {
  workflow: Workflow,
  rule: Zap,
  briefing: Newspaper
}

export function matchesSearch(row: Pick<AutomaticWorkRow, 'name' | 'who'>, query: string): boolean {
  const wanted = query.trim().toLocaleLowerCase()
  return !wanted || `${row.name}\n${row.who}`.toLocaleLowerCase().includes(wanted)
}

export function AutomaticWorkSections({
  work,
  query,
  now,
  showHost,
  withHeader
}: {
  work: AutomaticWork
  query: string
  now: number
  showHost: boolean
  /** The scheduled tasks above show no column names, having no rows. */
  withHeader: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const groups = [
    {
      id: 'workflows',
      label: t('pelago.automatic.groupWorkflows', 'Workflows'),
      rows: work.workflows
    },
    {
      id: 'rules',
      label: t('pelago.automatic.groupRules', 'When something happens'),
      rows: work.rules
    },
    {
      id: 'briefings',
      label: t('pelago.automatic.groupBriefings', 'Briefings'),
      rows: work.briefings
    }
  ]
    .map((group) => ({ ...group, rows: group.rows.filter((row) => matchesSearch(row, query)) }))
    .filter((group) => group.rows.length > 0)
  const searching = query.trim().length > 0
  if (searching && groups.length === 0) {
    return null
  }
  return (
    <div data-automatic-work="" className="w-full min-w-full">
      {withHeader ? <AutomationListTableHeader showHost={showHost} /> : null}
      {groups.map((group) => (
        <AutomaticWorkGroup key={group.id} id={group.id} label={group.label} count={group.rows.length}>
          {group.rows.map((row) => (
            <AutomaticWorkRowView
              key={row.id}
              rowId={row.id}
              icon={ICONS[row.kind]}
              name={row.name}
              when={row.when}
              who={row.who}
              on={row.on}
              nextAt={row.nextAt}
              last={row.last}
              problem={row.problem}
              now={now}
              showHost={showHost}
              saving={work.savingId === row.id}
              onOpen={() => work.open(row)}
              onSwitch={(on) => work.setOn(row, on)}
            />
          ))}
        </AutomaticWorkGroup>
      ))}
      {searching ? null : (
        <AutomaticWorkUpkeep settings={work.settings} now={now} showHost={showHost} />
      )}
    </div>
  )
}
