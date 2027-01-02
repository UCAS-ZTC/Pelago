// "Company tools": every tool of the company in one table, whichever way it came in, with where it stands.
import { MessageSquare, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PelagoCompanyToolRow } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoStandingPermission } from '../../../../../../../shared/ztc-bots/pelago-standing-permission'
import { CompanyToolTableRow, TOOL_COLUMNS } from './CompanyToolTableRow'

const EMPTY_STANDING_PERMISSIONS: readonly PelagoStandingPermission[] = []

/** The two ways to hand a tool over; by far most owners take the first. */
export function AddCompanyToolButtons({
  contactName,
  disabled,
  onTell,
  onAdd
}: {
  contactName: string | null
  disabled: boolean
  onTell: () => void
  onAdd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {contactName ? (
        <Button type="button" size="xs" disabled={disabled} onClick={onTell}>
          <MessageSquare aria-hidden />
          {t('pelago.companyTool.tell', 'Send to {{name}}', { name: contactName })}
        </Button>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant={contactName ? 'outline' : 'default'}
        disabled={disabled}
        onClick={onAdd}
      >
        <Plus aria-hidden />
        {t('pelago.companyTool.addMyself', 'Add it myself')}
      </Button>
    </>
  )
}

export function CompanyToolTable({
  rows,
  readAt,
  entryById,
  standingPermissions = EMPTY_STANDING_PERMISSIONS,
  standingLoaded = false,
  contactName,
  detailsOf,
  onReview,
  onEdit,
  onSignIn,
  onChanged
}: {
  rows: readonly PelagoCompanyToolRow[]
  readAt: number
  entryById: ReadonlyMap<string, PelagoCredentialVaultSummary>
  standingPermissions?: readonly PelagoStandingPermission[]
  standingLoaded?: boolean
  contactName: string | null
  detailsOf: (entry: PelagoCredentialVaultSummary) => React.ReactNode
  onReview: (proposalId: string) => void
  onEdit: (tool: PelagoCompanyToolRow) => void
  onSignIn: (tool: PelagoCompanyToolRow) => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const title = t('pelago.companyTool.table.title', 'Company tools')
  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-xl border border-border/80 bg-card px-6 py-10 text-center pelago-surface-card">
        <p className="text-sm font-semibold text-foreground">
          {t('pelago.companyTool.page.emptyTitle', 'No tools yet')}
        </p>
        <p className="max-w-[56ch] text-xs leading-relaxed text-muted-foreground">
          {contactName
            ? t(
                'pelago.companyTool.table.empty',
                'Send {{name}} the login of a server or the key of a service in the chat, and it is set up for everybody. For example: \u201cThis is our server: ssh root@203.0.113.7, password \u2026 Register it as a tool of the company.\u201d You can also add it yourself.',
                { name: contactName }
              )
            : t(
                'pelago.companyTool.table.emptyAlone',
                'Add a server or a service with its key once, and every employee you allow can work with it.'
              )}
        </p>
      </div>
    )
  }
  return (
    <div className="@container/tools min-w-0 rounded-xl border-border bg-card/40">
      <div role="table" aria-label={title} className="flex min-w-0 flex-col gap-2 @[46rem]/tools:gap-0">
        <div
          role="row"
          className={cn(
            'hidden gap-x-3 px-2 py-1.5 text-2xs font-medium text-muted-foreground @[46rem]/tools:grid',
            TOOL_COLUMNS
          )}
        >
          <span role="columnheader">{t('pelago.companyTool.table.tool', 'Tool')}</span>
          <span role="columnheader">{t('pelago.companyTool.table.state', 'State')}</span>
          <span role="columnheader">{t('pelago.companyTool.table.who', 'Who may use it')}</span>
          <span role="columnheader">{t('pelago.companyTool.table.addedBy', 'Registered by')}</span>
          <span role="columnheader">{t('pelago.companyTool.table.lastUse', 'Last used')}</span>
          <span role="columnheader" className="sr-only">
            {t('pelago.companyTool.table.actions', 'Actions')}
          </span>
        </div>
        {rows.map((tool) => {
          // A tool server has an id of its own list.
          const entry = tool.kind === 'tool_server' ? null : (entryById.get(tool.id) ?? null)
          return (
            <CompanyToolTableRow
              key={`${tool.kind}:${tool.id}`}
              tool={tool}
              entry={entry}
              standingPermissions={standingPermissions}
              standingLoaded={standingLoaded}
              readAt={readAt}
              more={entry ? detailsOf(entry) : undefined}
              onReview={onReview}
              onEdit={() => onEdit(tool)}
              onSignIn={() => onSignIn(tool)}
              onChanged={onChanged}
            />
          )
        })}
      </div>
    </div>
  )
}
