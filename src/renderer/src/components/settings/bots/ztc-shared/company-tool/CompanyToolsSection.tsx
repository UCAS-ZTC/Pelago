// The upper half of "Tools and keys": the table of company tools with everything that opens from it.
import { useMemo, useState } from 'react'
import { RefreshCw, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { requestPelagoOrgStandingNavigation } from '@/components/pelago-org/pelago-org-rail-navigation'
import { usePelagoStandingPermissions } from '@/components/pelago-org/use-pelago-standing-permissions'
import { McpServerSignInDialog } from '@/components/settings/mcp-servers/McpServerSignInDialog'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import type { CompanyToolRows } from '@/lib/company-tool/use-company-tool-rows'
import { unreadToolsWords } from '@/lib/company-tool/company-tool-state-words'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../../../../shared/bot-types'
import type { PelagoCompanyToolRow } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoCredentialVaultProxyStrip } from '../PelagoCredentialVaultProxyFields'
import { PelagoCredentialVaultSecrets } from '../PelagoCredentialVaultSecrets'
import { AddCompanyToolDialog } from './AddCompanyToolDialog'
import { CompanyToolSheetDialog } from './CompanyToolSheetDialog'
import { AddCompanyToolButtons, CompanyToolTable } from './CompanyToolTable'
import { employeeForTools } from './hand-to-employee'
import { ToolServiceDialog } from './ToolServiceDialog'

export function CompanyToolsSection({
  tools,
  entries,
  bots,
  departments,
  canAdd,
  onEditEntry,
  onNewEntry,
  onChanged
}: {
  tools: CompanyToolRows
  entries: readonly PelagoCredentialVaultSummary[]
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  canAdd: boolean
  /** Both open the long form. */
  onEditEntry: (entry: PelagoCredentialVaultSummary) => void
  onNewEntry: () => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [adding, setAdding] = useState<{ server: PelagoCredentialVaultSummary | null } | null>(null)
  const [changing, setChanging] = useState<PelagoCompanyToolRow | null>(null)
  const [signingIn, setSigningIn] = useState<PelagoCompanyToolRow | null>(null)
  const [reviewing, setReviewing] = useState<string | null>(null)
  const entryById = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  const standing = usePelagoStandingPermissions({ target: ownBotHost().target, enabled: true })
  const contact = employeeForTools(bots)
  const changed = async (): Promise<void> => {
    await Promise.all([tools.reload(), standing.reload(true), onChanged()])
  }
  const openStanding = (): void => {
    requestPelagoOrgStandingNavigation()
    useAppStore.getState().openZtcDashboardPage('org')
  }

  const tell = async (): Promise<void> => {
    if (!contact) {
      return
    }
    const opened = await openBotHomeTab(contact, {
      hint: t(
        'pelago.companyTool.tellHint',
        'Paste the login or key you were given, and say: register it as a tool of the company'
      )
    }).catch(() => false)
    if (!opened) {
      toast.error(
        t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}\u2019s chat right now.', {
          name: contact.name
        })
      )
    }
  }
  const edit = (tool: PelagoCompanyToolRow): void => {
    const entry = entryById.get(tool.id)
    if (tool.kind === 'tool_server') {
      setChanging(tool)
    } else if (entry?.computer) {
      setAdding({ server: entry })
    } else if (entry) {
      onEditEntry(entry)
    }
  }

  return (
    <section className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-xs font-semibold text-foreground">
            {t('pelago.companyTool.table.title', 'Company tools')}
          </h4>
          <Button type="button" size="xs" variant="link" onClick={openStanding}>
            <ShieldCheck className="size-3" aria-hidden />
            <span>{t('pelago.companyTool.table.manageStanding', 'See permissions granted')}</span>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <AddCompanyToolButtons
            contactName={contact?.name ?? null}
            disabled={!canAdd}
            onTell={() => void tell()}
            onAdd={() => setAdding({ server: null })}
          />
        </div>
      </div>
      {tools.failed ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          <span>{t('pelago.companyTool.table.failed', 'The list of tools could not be read.')}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => void tools.reload()}>
            <RefreshCw aria-hidden />
            {t('pelago.common.retry', 'Retry')}
          </Button>
        </div>
      ) : null}
      {tools.unread.length > 0 ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs text-destructive">
          <span>{unreadToolsWords(tools.unread, t)}</span>
          <Button type="button" size="xs" variant="outline" onClick={() => void tools.reload()}>
            <RefreshCw aria-hidden />
            {t('pelago.common.retry', 'Retry')}
          </Button>
        </div>
      ) : null}
      {tools.rows ? (
        <CompanyToolTable
          rows={tools.rows}
          readAt={tools.readAt}
          entryById={entryById}
          standingPermissions={standing.permissions}
          standingLoaded={standing.loaded}
          contactName={contact?.name ?? null}
          detailsOf={(entry) => (
            <>
              {entry.proxy ? <PelagoCredentialVaultProxyStrip entry={entry} /> : null}
              <PelagoCredentialVaultSecrets key={entry.updatedAt} entry={entry} />
            </>
          )}
          onReview={setReviewing}
          onEdit={edit}
          onSignIn={setSigningIn}
          onChanged={changed}
        />
      ) : null}
      <AddCompanyToolDialog
        open={adding !== null}
        server={adding?.server ?? null}
        onClose={() => setAdding(null)}
        onSaved={changed}
        onFillInMyself={onNewEntry}
      />
      {changing ? (
        <ToolServiceDialog
          key={changing.id}
          tool={changing}
          departments={departments}
          bots={bots}
          onClose={() => setChanging(null)}
          onChanged={changed}
        />
      ) : null}
      <McpServerSignInDialog
        target={ownBotHost().target}
        hostName={t('auto.components.sidebar.hostSection.thisComputer', 'This computer')}
        server={signingIn && { id: signingIn.id, name: signingIn.name, detail: signingIn.where }}
        onClose={() => {
          setSigningIn(null)
          void changed()
        }}
      />
      <CompanyToolSheetDialog
        proposalId={reviewing}
        onClose={() => setReviewing(null)}
        onChanged={changed}
      />
    </section>
  )
}
