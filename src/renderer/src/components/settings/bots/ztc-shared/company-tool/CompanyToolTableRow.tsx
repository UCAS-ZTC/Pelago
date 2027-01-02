// One tool in the table of the company. In a narrow window the same line reads as a small card: every value then
// shows the name of its column.
import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Loader2, Pencil, Play, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { CompanyToolState } from '@/components/company-tool/CompanyToolState'
import { findToolServerStandingPermission } from '@/components/pelago-org/pelago-standing-client'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { cn } from '@/lib/class-names'
import { companyToolKindWords } from '@/lib/company-tool/company-tool-words'
import { toolUsersWords } from '@/lib/company-tool/company-tool-state-words'
import type { PelagoCompanyToolRow } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoStandingPermission } from '../../../../../../../shared/ztc-bots/pelago-standing-permission'
import { formatPelagoVaultError } from '../pelago-credential-vault-errors'
import { CompanyToolIcon } from './CompanyToolCard'
import { tryCompanyTool } from './company-tool-client'
import {
  canToggleCompanyToolNoAsk,
  deleteCompanyTool,
  setCompanyToolNoAsk,
  trustServerAgain
} from './company-tool-row-actions'

export const TOOL_COLUMNS =
  '@[46rem]/tools:grid-cols-[minmax(0,1.5fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1fr)_7rem]'

type Work = 'trying' | 'trusting' | 'deleting' | 'asking'

const EMPTY_STANDING_PERMISSIONS: readonly PelagoStandingPermission[] = []

function Cell({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div role="cell" className="flex min-w-0 gap-2 text-2xs text-foreground @[46rem]/tools:block">
      <span className="w-20 shrink-0 text-muted-foreground @[46rem]/tools:sr-only">{label}</span>
      <div className="min-w-0 flex-1 break-words">{children}</div>
    </div>
  )
}

export function CompanyToolTableRow({
  tool,
  entry,
  standingPermissions = EMPTY_STANDING_PERMISSIONS,
  standingLoaded = false,
  readAt,
  more,
  onReview,
  onEdit,
  onSignIn,
  onChanged
}: {
  tool: PelagoCompanyToolRow
  /** Its entry in the vault; a tool server has none. */
  entry: PelagoCredentialVaultSummary | null
  standingPermissions?: readonly PelagoStandingPermission[]
  standingLoaded?: boolean
  readAt: number
  /** What else stands behind "Details". */
  more?: React.ReactNode
  onReview: (proposalId: string) => void
  onEdit: () => void
  onSignIn: () => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const id = useId()
  const [work, setWork] = useState<Work | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const run = async (kind: Work, action: () => Promise<unknown>): Promise<void> => {
    setWork(kind)
    try {
      await action()
    } catch (error) {
      toast.error(
        formatPelagoVaultError(
          error,
          t,
          kind === 'deleting'
            ? t('pelago.vault.deleteFailed', 'Delete failed.')
            : kind === 'asking'
              ? t('pelago.companyTool.table.askToggleFailed', 'Could not update this setting.')
              : t('pelago.companyTool.tryFailed', 'It could not be tried just now.')
        )
      )
    }
    await onChanged()
    if (mounted.current) {
      setWork(null)
    }
  }

  const isWaiting = tool.state === 'waiting_for_owner'
  const isBusy = work !== null
  const spinner = <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
  const needsSecret = tool.problem === 'secret_refused' || tool.problem === 'secret_missing'
  const { lastUse } = tool
  const named = (key: string, fallback: string): string => t(key, fallback, { name: tool.name })
  const canToggleNoAsk = canToggleCompanyToolNoAsk(tool, entry)
  const isNoAsk =
    tool.kind === 'tool_server' && standingLoaded
      ? findToolServerStandingPermission(standingPermissions, tool.id) !== null
      : !tool.asksFirst
  const askModeText = isNoAsk
    ? t('pelago.companyTool.table.asksNot', 'No approval needed')
    : t('pelago.companyTool.table.asks', 'Changes need approval')

  return (
    <div
      role="row"
      data-company-tool-row={tool.id}
      className={cn(
        'grid grid-cols-1 gap-x-3 gap-y-1.5 rounded-lg border border-border bg-card p-3',
        '@[46rem]/tools:items-start @[46rem]/tools:rounded-none @[46rem]/tools:border-0 @[46rem]/tools:border-t @[46rem]/tools:bg-transparent @[46rem]/tools:px-2 @[46rem]/tools:py-2.5',
        TOOL_COLUMNS
      )}
    >
      <div role="cell" className="flex min-w-0 items-start gap-2">
        <span className="mt-0.5">
          <CompanyToolIcon kind={tool.kind} />
        </span>
        <div className="min-w-0">
          <p className="break-words text-xs font-semibold text-foreground">{tool.name}</p>
          <p className="text-2xs text-muted-foreground">
            {tool.plugin
              ? t('pelago.tools.fromPlugin', 'From the plugin {{name}}', { name: tool.plugin.name })
              : companyToolKindWords(tool.kind, t)}
          </p>
          <p className="line-clamp-2 break-all font-mono text-3xs text-muted-foreground" title={tool.where}>
            {tool.where}
          </p>
        </div>
      </div>
      <div role="cell" className="flex min-w-0 flex-col items-start gap-1.5">
        <CompanyToolState tool={work === 'trying' || work === 'trusting' ? { ...tool, state: 'trying' } : tool} />
        {isWaiting && tool.proposalId ? (
          <Button type="button" size="xs" onClick={() => onReview(tool.proposalId ?? '')}>
            {t('pelago.companyTool.table.review', 'Look and confirm')}
          </Button>
        ) : null}
        {tool.state === 'fails' && needsSecret ? (
          <Button type="button" size="xs" variant="outline" disabled={isBusy} onClick={onEdit}>
            {t('pelago.companyTool.table.newSecret', 'Enter it again')}
          </Button>
        ) : null}
        {tool.state === 'fails' && tool.problem === 'sign_in_needed' ? (
          <Button type="button" size="xs" variant="outline" onClick={onSignIn}>
            {t('pelago.toolNeeds.toSignIn', 'Sign in')}
          </Button>
        ) : null}
        {tool.state === 'fails' && tool.problem === 'identity_changed' && entry?.computer ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={isBusy}
            onClick={() => void run('trusting', () => trustServerAgain(entry))}
          >
            {t('pelago.companyTool.server.trust', 'I reinstalled it, trust it again')}
          </Button>
        ) : null}
      </div>
      <Cell label={t('pelago.companyTool.table.who', 'Who may use it')}>
        {toolUsersWords(tool.forWhom, t)}
        {canToggleNoAsk ? (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
            <Switch
              id={`${id}-no-ask`}
              size="compact"
              checked={isNoAsk}
              disabled={isBusy}
              aria-label={named('pelago.companyTool.table.noAskSwitch', 'Do not ask me: {{name}}')}
              onCheckedChange={(checked) =>
                void run('asking', () =>
                  setCompanyToolNoAsk({
                    tool,
                    entry,
                    standing: standingPermissions,
                    allow: checked
                  })
                )
              }
            />
            <label
              htmlFor={`${id}-no-ask`}
              className="cursor-pointer text-3xs text-muted-foreground"
            >
              {askModeText}
            </label>
          </div>
        ) : (
          <span className="block text-3xs text-muted-foreground">{askModeText}</span>
        )}
      </Cell>
      <Cell label={t('pelago.companyTool.table.addedBy', 'Registered by')}>
        {tool.registered === 'unknown'
          ? t('pelago.tools.notRecorded', 'Not recorded')
          : (tool.addedBy?.name ?? t('pelago.companyTool.table.you', 'You'))}
      </Cell>
      <Cell label={t('pelago.companyTool.table.lastUse', 'Last used')}>
        {lastUse ? (
          <>
            {`${lastUse.employee} \u00b7 ${formatUiRelativeTime(lastUse.at - readAt, locale)}`}
            <span className="block text-3xs text-muted-foreground tabular-nums">
              {t('pelago.companyTool.table.uses', '{{count}} times in 7 days', {
                count: tool.recentUses
              })}
            </span>
          </>
        ) : (
          t('pelago.companyTool.table.unused', 'Not used yet')
        )}
      </Cell>
      <div role="cell" className="flex min-w-0 flex-wrap items-center gap-0.5 @[46rem]/tools:justify-end">
        {isWaiting ? null : (
          <>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={isBusy || tool.state === 'trying'}
              aria-label={named('pelago.companyTool.table.try', 'Try once: {{name}}')}
              title={t('pelago.vault.try.button', 'Try it once')}
              onClick={() => void run('trying', () => tryCompanyTool(tool))}
            >
              {work === 'trying' ? spinner : <Play aria-hidden />}
            </Button>
            {tool.plugin ? null : (
            <>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={isBusy}
              aria-label={named('pelago.companyTool.table.change', 'Change: {{name}}')}
              title={t('pelago.companyTool.change', 'Change')}
              onClick={onEdit}
            >
              <Pencil aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={isBusy}
              aria-label={named('pelago.companyTool.table.delete', 'Delete: {{name}}')}
              title={t('pelago.vault.confirmDelete', 'Delete')}
              onClick={() => setIsDeleting(true)}
            >
              <Trash2 aria-hidden />
            </Button>
            </>
            )}
          </>
        )}
        {tool.detail || more ? (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-expanded={isOpen}
            aria-controls={`${id}-more`}
            aria-label={named('pelago.companyTool.table.details', 'Details: {{name}}')}
            title={t('pelago.companyTool.table.detailsShort', 'Details')}
            onClick={() => setIsOpen((open) => !open)}
          >
            {isOpen ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
          </Button>
        ) : null}
      </div>
      {isDeleting ? (
        <div role="cell" className="col-span-full flex flex-wrap items-center gap-1.5 text-xs">
          <span className="min-w-0 flex-1 basis-40">
            {named(
              'pelago.companyTool.table.deleteAsk',
              'Delete \u201c{{name}}\u201d? Employees cannot use it any more, and its password is deleted.'
            )}
          </span>
          <Button
            type="button"
            size="xs"
            variant="destructive"
            autoFocus
            disabled={isBusy}
            onClick={() => void run('deleting', () => deleteCompanyTool(tool))}
          >
            {work === 'deleting' ? spinner : null}
            {t('pelago.vault.confirmDelete', 'Delete')}
          </Button>
          <Button type="button" size="xs" variant="ghost" disabled={isBusy} onClick={() => setIsDeleting(false)}>
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
        </div>
      ) : null}
      {isOpen ? (
        <div role="cell" id={`${id}-more`} className="col-span-full flex min-w-0 flex-col gap-2">
          {tool.detail ? (
            <pre className="scrollbar-sleek max-h-40 overflow-auto rounded-md bg-muted/40 px-2 py-1.5 font-mono text-2xs whitespace-pre-wrap break-words text-foreground">
              {tool.detail}
            </pre>
          ) : null}
          {more}
        </div>
      ) : null}
    </div>
  )
}
