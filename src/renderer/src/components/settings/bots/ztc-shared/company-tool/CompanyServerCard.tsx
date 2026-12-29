// A saved server on the page of tools: where it is, who may use it, whether it asks, and what to do when the machine
// that answers is another one than before.
import { useEffect, useRef, useState } from 'react'
import { Loader2, Lock, Pencil, Play, Server, ShieldAlert, Trash2, Users } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { serverProblemOf } from '@/lib/company-tool/company-tool-tried-words'
import { serverAddress } from '@/lib/company-tool/company-tool-words'
import type {
  PelagoCompanyToolSaved,
  PelagoComputer
} from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { vaultAccessWords } from '../pelago-credential-vault-access-words'
import { upsertPelagoVaultEntry } from '../pelago-credential-vault-client'
import { formatPelagoVaultError } from '../pelago-credential-vault-errors'
import { tryCompanyTool } from './company-tool-client'
import { CompanyToolTried } from './CompanyToolResult'

type Work = 'trying' | 'trusting' | 'deleting'

export function CompanyServerCard({
  entry,
  computer,
  deptNameById,
  botNameById,
  onEdit,
  onDelete,
  onChanged
}: {
  entry: PelagoCredentialVaultSummary
  computer: PelagoComputer
  deptNameById: ReadonlyMap<string, string>
  botNameById: ReadonlyMap<string, string>
  onEdit: (entry: PelagoCredentialVaultSummary) => void
  onDelete: (entry: PelagoCredentialVaultSummary) => Promise<void>
  onChanged: () => void | Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [work, setWork] = useState<Work | null>(null)
  const [tried, setTried] = useState<PelagoCompanyToolSaved['tried'] | null>(null)
  const [isDeleting, setIsDeleting] = useState(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const access = vaultAccessWords(entry, { deptNameById, botNameById }, t)
  const isOtherMachine = tried !== null && !tried.ok && serverProblemOf(tried.words) === 'host_key_changed'

  const run = async (kind: Work, action: () => Promise<void>): Promise<void> => {
    setWork(kind)
    try {
      await action()
    } catch (error) {
      if (mounted.current) {
        setTried({
          ok: false,
          words: formatPelagoVaultError(
            error,
            t,
            t('pelago.companyTool.tryFailed', 'It could not be tried just now.')
          )
        })
      }
    } finally {
      if (mounted.current) {
        setWork(null)
      }
    }
  }
  const tryOnce = async (): Promise<void> => {
    const result = await tryCompanyTool({ id: entry.id, kind: 'computer' })
    if (mounted.current) {
      setTried(result)
    }
  }
  const trustAgain = async (): Promise<void> => {
    await upsertPelagoVaultEntry({
      id: entry.id,
      label: entry.label,
      category: entry.category,
      serviceName: entry.serviceName,
      // No known identity: the next machine that answers is taken for the right one.
      computer: { ...computer, hostKey: null }
    })
    await tryOnce()
    await onChanged()
  }

  const spinner = <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
  return (
    <div
      role="group"
      aria-label={entry.label}
      data-company-server={entry.id}
      className="flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5 shadow-2xs"
    >
      <div className="flex min-w-0 items-start gap-2">
        <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary/10">
          <Server className="size-3.5 text-primary" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 max-w-full truncate text-xs font-semibold text-foreground" title={entry.label}>
              {entry.label}
            </span>
            <Badge variant="secondary">{t('pelago.companyTool.kind.computer', 'Server')}</Badge>
            <Badge variant="outline" className="max-w-full">
              {access.isShared ? (
                <Users className="size-2.5 shrink-0" aria-hidden />
              ) : (
                <Lock className="size-2.5 shrink-0" aria-hidden />
              )}
              <span className="truncate">{access.text}</span>
            </Badge>
          </div>
          <p className="mt-0.5 break-all font-mono text-2xs text-muted-foreground">
            {`${computer.user}@${serverAddress(computer)}`}
          </p>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {computer.use === 'free'
              ? t('pelago.companyTool.server.free', 'Employees use it without asking you')
              : t('pelago.companyTool.server.ask', 'You are asked once before something is changed')}
          </p>
        </div>
      </div>
      {entry.howToUse ? (
        <p className="line-clamp-3 whitespace-pre-wrap break-words text-2xs text-muted-foreground">
          {entry.howToUse}
        </p>
      ) : null}
      {isOtherMachine ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-2 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-foreground"
        >
          <p className="flex items-start gap-1.5">
            <ShieldAlert className="mt-0.5 size-3.5 shrink-0 text-status-warning-text" aria-hidden />
            {t(
              'pelago.companyTool.server.changed',
              'Another machine answers at this address than before. That is normal after you reinstalled the server. If you did not, somebody may be standing in between; the password was not sent.'
            )}
          </p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={work !== null}
            onClick={() => void run('trusting', trustAgain)}
          >
            {work === 'trusting' ? spinner : null}
            {t('pelago.companyTool.server.trust', 'I reinstalled it, trust it again')}
          </Button>
        </div>
      ) : tried ? (
        <CompanyToolTried tried={tried} />
      ) : null}
      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="xs"
          variant="secondary"
          disabled={work !== null}
          onClick={() => void run('trying', tryOnce)}
        >
          {work === 'trying' ? spinner : <Play aria-hidden />}
          {work === 'trying'
            ? t('pelago.vault.try.busy', 'Trying\u2026')
            : t('pelago.vault.try.button', 'Try it once')}
        </Button>
        <Button type="button" size="xs" variant="ghost" disabled={work !== null} onClick={() => onEdit(entry)}>
          <Pencil aria-hidden />
          {t('pelago.companyTool.change', 'Change')}
        </Button>
        {isDeleting ? (
          <>
            <Button
              type="button"
              size="xs"
              variant="destructive"
              disabled={work !== null}
              onClick={() => void run('deleting', () => onDelete(entry))}
            >
              {work === 'deleting' ? spinner : null}
              {t('pelago.companyTool.server.reallyDelete', 'Really delete')}
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => setIsDeleting(false)}>
              {t('ztc.cards.cancel', 'Cancel')}
            </Button>
          </>
        ) : (
          <Button type="button" size="xs" variant="ghost" disabled={work !== null} onClick={() => setIsDeleting(true)}>
            <Trash2 aria-hidden />
            {t('pelago.vault.confirmDelete', 'Delete')}
          </Button>
        )}
      </div>
    </div>
  )
}
